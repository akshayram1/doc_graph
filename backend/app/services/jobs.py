"""Upload jobs.

A big PDF takes minutes to turn into a knowledge graph, and the Next.js proxy
drops any single request after three minutes. So the upload only stores the
file and returns a job id; extraction runs as a background task and the browser
polls for progress.

Each stage is timed and written to the job log, and a file whose bytes were
already ingested reuses the existing graph instead of running extraction again.
"""

from __future__ import annotations

import asyncio
import time
from pathlib import Path
from typing import Any
from uuid import uuid4

from app.config import Settings
from app.schemas import GraphInfo, UploadResponse
from app.services import ingest as ingest_service
from app.services import registry
from app.services.store import (
    delete_graph_nodes,
    explain_store_error,
    fetch_graph,
    find_graph_by_hash,
    upsert_nodes,
)

JOB_RETENTION_SECONDS = 3600
MAX_JOBS = 50
MAX_DEBUG_LINES = 80

_jobs: dict[str, dict[str, Any]] = {}
_tasks: set[asyncio.Task] = set()
# One in-flight job per (owner, file hash), so a double-click does not extract twice.
_active_hashes: dict[tuple[str | None, str], str] = {}


def _note(job: dict[str, Any], message: str) -> None:
    job["message"] = message
    job["debug"].append(message)
    if len(job["debug"]) > MAX_DEBUG_LINES:
        del job["debug"][:-MAX_DEBUG_LINES]
    print(f"[upload {job['job_id']}] {message}", flush=True)


def _register_graph(graph_id: str, ingested: int, extracted: int, job: dict[str, Any]) -> dict:
    owner_id = job.get("owner_id")
    edges = len(fetch_graph(extracted + 10, [graph_id], owner_id=owner_id).edges)
    return registry.create_graph(
        name=job["name"],
        filename=job["filename"],
        node_count=ingested,
        edge_count=edges,
        graph_id=graph_id,
        owner_id=owner_id,
    )


def _prune() -> None:
    now = time.time()
    for job_id, job in list(_jobs.items()):
        finished = job.get("finished_at")
        if finished and now - finished > JOB_RETENTION_SECONDS:
            _jobs.pop(job_id, None)
    if len(_jobs) > MAX_JOBS:
        oldest = sorted(_jobs.items(), key=lambda item: item[1]["created_at"])
        for job_id, _ in oldest[: len(_jobs) - MAX_JOBS]:
            _jobs.pop(job_id, None)


def create_job(
    filename: str,
    display_name: str,
    size: int,
    file_hash: str = "",
    owner_id: str | None = None,
) -> dict[str, Any]:
    _prune()
    job: dict[str, Any] = {
        "job_id": uuid4().hex[:12],
        "owner_id": owner_id,
        "status": "queued",
        "stage": "queued",
        "message": "Queued...",
        "percent": 0,
        "done": 0,
        "total": 0,
        "error": None,
        "result": None,
        "debug": [f"received {filename} ({size} bytes, sha256 {file_hash[:12] or 'n/a'})"],
        "timings": {},
        "chunks_total": 0,
        "chunks_processed": 0,
        "chunks_failed": 0,
        "filename": filename,
        "name": display_name,
        "size": size,
        "file_hash": file_hash,
        "created_at": time.time(),
        "finished_at": None,
    }
    _jobs[job["job_id"]] = job
    return job


def get_job(job_id: str, owner_id: str | None = None) -> dict[str, Any] | None:
    _prune()
    job = _jobs.get(job_id)
    if job is None:
        return None
    if owner_id is not None and job.get("owner_id") != owner_id:
        return None
    return job


def start_job(job: dict[str, Any], path: Path, settings: Settings) -> None:
    task = asyncio.create_task(_run(job, path, settings))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def _save_with_retries(job: dict[str, Any], action, attempts: int = 3):
    """Qdrant writes can fail on a DNS blip; retry before giving up."""
    for attempt in range(attempts):
        try:
            return await asyncio.to_thread(action)
        except Exception as exc:
            if attempt + 1 >= attempts:
                raise
            wait = 4.0 * (attempt + 1)
            _note(job, f"save attempt {attempt + 1} failed ({exc}); retrying in {wait:.0f}s")
            await asyncio.sleep(wait)


def _timing_line(timings: dict[str, float]) -> str:
    ordered = ["parse", "pdf_pypdf", "pdf_pdfplumber", "pdf_ocr", "chunk", "extract", "normalise", "embed", "qdrant_upsert", "graph_build"]
    names = [name for name in ordered if name in timings]
    names += [name for name in timings if name not in names and name != "total"]
    parts = [f"{name} {timings[name]:.1f}s" for name in names]
    if "total" in timings:
        parts.append(f"total {timings['total']:.1f}s")
    return "timings: " + ", ".join(parts)


def _store_original(graph_id: str, filename: str, path: Path) -> None:
    # Lazy import: routes.documents imports the services package at module load.
    from app.routes.documents import store_uploaded_file

    store_uploaded_file(graph_id, filename, path)


async def _wait_for_duplicate(job: dict[str, Any]) -> None:
    file_hash = job.get("file_hash") or ""
    if not file_hash:
        return
    owner_id = job.get("owner_id")
    previous = _active_hashes.get((owner_id, file_hash))
    if not previous or previous == job["job_id"]:
        return

    _note(job, "the same file is already being processed; waiting for that upload to finish")
    for _ in range(150):
        other = _jobs.get(previous)
        if other is None or other.get("finished_at"):
            return
        await asyncio.sleep(2)


async def _run(job: dict[str, Any], path: Path, settings: Settings) -> None:
    graph_id: str | None = None
    owner_id = job.get("owner_id")
    file_hash = job.get("file_hash") or ""
    timings: dict[str, float] = job["timings"]
    started = time.perf_counter()

    try:
        await _wait_for_duplicate(job)
        if file_hash:
            _active_hashes[(owner_id, file_hash)] = job["job_id"]

        # ---- cache by file hash: identical bytes never run extraction twice
        if file_hash and settings.hash_cache_enabled:
            job["stage"] = "cache"
            _note(job, "checking whether this exact file was already uploaded...")
            lookup_started = time.perf_counter()
            cached_id = await asyncio.to_thread(find_graph_by_hash, file_hash, owner_id)
            timings["hash_lookup"] = round(time.perf_counter() - lookup_started, 3)

            if cached_id:
                cached_graph = await asyncio.to_thread(registry.get_graph, cached_id, owner_id)
                if cached_graph:
                    _note(
                        job,
                        f'these exact bytes are already in "{cached_graph["name"]}"; '
                        "reusing that graph",
                    )
                    try:
                        await asyncio.to_thread(
                            _store_original, cached_id, job["filename"], path
                        )
                    except Exception as exc:
                        _note(job, f"could not keep a local copy of the file: {exc}")

                    timings["total"] = round(time.perf_counter() - started, 3)
                    job["status"] = "done"
                    job["stage"] = "cached"
                    job["percent"] = 100
                    job["result"] = UploadResponse(
                        graph=GraphInfo(**cached_graph),
                        extracted_nodes=0,
                        ingested_nodes=int(cached_graph["node_count"]),
                        collection=settings.qdrant_collection,
                        debug=job["debug"][-40:],
                        timings=dict(timings),
                        cached=True,
                    )
                    _note(job, "done (cached - nothing was processed again)")
                    return

        # ---- reading + entity extraction (background, progress in the UI)
        job["status"] = "extracting"
        job["stage"] = "parse"
        _note(job, "Reading the document and extracting every entity...")

        def progress(done: int, total: int) -> None:
            job["done"] = done
            job["total"] = total
            job["stage"] = "extract"
            job["percent"] = 5 + int(done * 70 / total) if total else 5
            _note(job, f"extracting entities: section {done}/{total} | {job['percent']}%")

        report = await ingest_service.process_upload(
            job["filename"],
            path,
            on_progress=progress,
            settings=settings,
            on_note=lambda message: _note(job, message),
        )
        timings.update(report.timings)
        job["chunks_total"] = report.chunks_total
        job["chunks_processed"] = report.chunks_processed
        job["chunks_failed"] = report.failed_chunks

        for note in report.notes:
            _note(job, note)
        _note(
            job,
            f"chunks: {report.chunks_total} total | {report.chunks_processed} processed | "
            f"{report.failed_chunks} failed | {len(report.nodes)} unique nodes",
        )
        _note(job, _timing_line(report.timings))

        if not report.nodes:
            raise ValueError(
                "No entities or relationships could be extracted from this file. "
                "Try a PDF with selectable text, or a CSV."
            )

        # A partial graph must not be cached under the file hash: a re-upload
        # has to retry the sections that failed.
        cacheable = report.failed_chunks == 0 and not report.truncated
        if not cacheable:
            _note(
                job,
                "partial extraction: this upload will not be cached, so uploading the same "
                "file again re-reads the missing sections",
            )

        # ---- embedding + Qdrant writes (batched, timed)
        graph_id = uuid4().hex[:12]
        job["status"] = "saving"
        job["stage"] = "embed"
        _note(job, "Embedding nodes (BM25) and writing them to Qdrant...")

        store_timings: dict[str, float] = {}

        def save_progress(done: int, total: int, label: str) -> None:
            if label == "embed":
                job["stage"] = "embed"
                job["percent"] = 78 + int(done * 15 / total) if total else 78
                _note(job, f"embedding nodes {done}/{total} | {job['percent']}%")
            else:
                job["stage"] = "qdrant"
                job["percent"] = 93 + int(done * 6 / total) if total else 93
                _note(job, f"writing nodes to Qdrant {done}/{total} | {job['percent']}%")

        ingested = await _save_with_retries(
            job,
            lambda: upsert_nodes(
                report.nodes,
                graph_id,
                timings=store_timings,
                file_hash=(file_hash or None) if cacheable else None,
                on_progress=save_progress,
                owner_id=owner_id,
            ),
        )
        timings.update(store_timings)
        _note(job, _timing_line(store_timings))

        job["stage"] = "graph"
        _note(job, "Counting links and naming the document...")
        graph_started = time.perf_counter()
        try:
            graph = await _save_with_retries(
                job, lambda: _register_graph(graph_id, ingested, len(report.nodes), job)
            )
        except Exception as exc:
            graph = await asyncio.to_thread(registry.get_graph, graph_id, owner_id)
            if graph is None:
                raise
            _note(job, f"nodes are in Qdrant, naming step failed: {exc}")
        timings["graph_build"] = round(time.perf_counter() - graph_started, 3)

        try:
            await asyncio.to_thread(_store_original, graph_id, job["filename"], path)
        except Exception as exc:
            _note(job, f"could not keep a local copy of the file: {exc}")

        timings["total"] = round(time.perf_counter() - started, 3)
        _note(job, _timing_line(timings))
        _note(
            job,
            f"bottleneck check: extraction {timings.get('extract', 0.0):.1f}s vs "
            f"embed {timings.get('embed', 0.0):.1f}s + Qdrant "
            f"{timings.get('qdrant_upsert', 0.0):.1f}s",
        )

        job["result"] = UploadResponse(
            graph=GraphInfo(**graph),
            extracted_nodes=len(report.nodes),
            ingested_nodes=ingested,
            collection=settings.qdrant_collection,
            debug=job["debug"][-40:],
            timings=dict(timings),
            cached=False,
        )
        job["percent"] = 100
        job["status"] = "done"
        job["stage"] = "done"
        if report.failed_chunks or report.truncated:
            _note(
                job,
                f"done with warnings: {graph['node_count']} nodes, {graph['edge_count']} links; "
                f"{report.failed_chunks} of {report.chunks_total} section(s) could not be "
                "extracted - upload the same file again to retry them",
            )
        else:
            _note(job, f"done: {graph['node_count']} nodes, {graph['edge_count']} links")
    except Exception as exc:
        job["status"] = "error"
        job["stage"] = "error"
        job["error"] = explain_store_error(exc) or str(exc) or exc.__class__.__name__
        _note(job, f"FAILED: {job['error']}")
        if graph_id:
            # Never leave half-written nodes behind as an unnamed document.
            try:
                removed = await asyncio.to_thread(delete_graph_nodes, graph_id, owner_id)
                _note(job, f"rolled back {removed} partially saved nodes")
            except Exception as cleanup_exc:
                _note(job, f"could not roll back partial nodes: {cleanup_exc}")
    finally:
        job["finished_at"] = time.time()
        if file_hash and _active_hashes.get((owner_id, file_hash)) == job["job_id"]:
            _active_hashes.pop((owner_id, file_hash), None)
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass
