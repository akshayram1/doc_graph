import hashlib
import tempfile
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from app.config import Settings, get_settings
from app.schemas import AuthUser, UploadJobAccepted, UploadJobStatus
from app.services import jobs
from app.services.auth import get_current_user

router = APIRouter(prefix="/api", tags=["ingest"])

READ_CHUNK = 1024 * 1024


def _note(steps: list[str], message: str) -> None:
    steps.append(message)
    print(f"[upload] {message}", flush=True)


def _fail(status: int, message: str, steps: list[str]) -> None:
    _note(steps, f"FAILED: {message}")
    raise HTTPException(status_code=status, detail={"message": message, "debug": steps})


@router.post("/upload", response_model=UploadJobAccepted)
async def upload_file(
    file: UploadFile = File(...),
    name: str | None = Form(default=None),
    settings: Settings = Depends(get_settings),
    user: AuthUser = Depends(get_current_user),
) -> UploadJobAccepted:
    """Store the file, then build its graph in the background.

    The response comes back as soon as the bytes are on disk, so a large PDF
    cannot time out the request. Poll `GET /api/upload/{job_id}` for progress.
    """
    steps: list[str] = []
    _note(steps, f"collection={settings.qdrant_collection} model={settings.groq_model}")

    if not file.filename:
        _fail(400, "No file provided", steps)

    _note(steps, f"received {file.filename}")
    suffix = Path(file.filename).suffix.lower()
    ext = suffix.lstrip(".")
    if ext not in ("csv", "pdf"):
        _fail(400, f"Unsupported file type (.{ext}). Only .csv and .pdf files are supported.", steps)

    limit = settings.max_upload_bytes
    max_mb = settings.max_upload_mb

    handle = tempfile.NamedTemporaryFile(prefix="graphmentor_upload_", suffix=suffix, delete=False)
    temp_path = Path(handle.name)
    size = 0
    digest = hashlib.sha256()
    try:
        while True:
            chunk = await file.read(READ_CHUNK)
            if not chunk:
                break
            size += len(chunk)
            if size > limit:
                _fail(400, f"File exceeds maximum allowed size ({max_mb}MB).", steps)
            digest.update(chunk)
            handle.write(chunk)
    except HTTPException:
        handle.close()
        temp_path.unlink(missing_ok=True)
        raise
    except Exception as exc:
        handle.close()
        temp_path.unlink(missing_ok=True)
        _fail(400, f"Failed to read file: {exc}", steps)
    finally:
        if not handle.closed:
            handle.close()

    file_hash = digest.hexdigest()
    _note(steps, f"stored {size} bytes (sha256 {file_hash[:12]})")
    if size == 0:
        temp_path.unlink(missing_ok=True)
        _fail(400, "Uploaded file is empty.", steps)

    display_name = (
        (name or "").strip()
        or Path(file.filename).stem.replace("_", " ").replace("-", " ").strip()
        or file.filename
    )

    try:
        job = jobs.create_job(
            file.filename,
            display_name,
            size,
            file_hash=file_hash,
            owner_id=user.id,
        )
        jobs.start_job(job, temp_path, settings)
    except Exception as exc:
        temp_path.unlink(missing_ok=True)
        _fail(500, f"Could not start the graph build: {exc}", steps)

    _note(steps, f"job {job['job_id']} started for {display_name}")
    return UploadJobAccepted(
        job_id=job["job_id"],
        filename=file.filename,
        size=size,
        max_upload_mb=max_mb,
        debug=steps,
    )


@router.get("/upload/{job_id}", response_model=UploadJobStatus)
def upload_status(
    job_id: str,
    user: AuthUser = Depends(get_current_user),
) -> UploadJobStatus:
    job = jobs.get_job(job_id, owner_id=user.id)
    if job is None:
        raise HTTPException(
            status_code=404,
            detail="This upload is no longer tracked. Upload the file again.",
        )
    return UploadJobStatus(
        job_id=job["job_id"],
        status=job["status"],
        stage=job.get("stage", ""),
        message=job["message"],
        percent=job["percent"],
        done=job["done"],
        total=job["total"],
        chunks_total=job.get("chunks_total", 0),
        chunks_processed=job.get("chunks_processed", 0),
        chunks_failed=job.get("chunks_failed", 0),
        timings=job.get("timings", {}),
        error=job["error"],
        result=job["result"],
        debug=job["debug"][-40:],
    )
