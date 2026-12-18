import csv
import io
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse

from app.schemas import AuthUser
from app.services import registry
from app.services.auth import get_current_user
from app.services.store import fetch_graph

router = APIRouter(prefix="/api/documents", tags=["documents"])

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
BACKEND_ROOT = Path(__file__).resolve().parent.parent.parent
UPLOAD_DIR = BACKEND_ROOT / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
SAMPLE_DATA_DIR = PROJECT_ROOT / "sample-data"


def resolve_document_file(graph_id: str, filename: str) -> Path | None:
    """Finds the local document file on disk if available."""
    # 1. Exact match with graph_id prefix in uploads
    exact_match = UPLOAD_DIR / f"{graph_id}_{filename}"
    if exact_match.is_file():
        return exact_match

    # 2. Any file in uploads starting with graph_id
    for f in UPLOAD_DIR.glob(f"{graph_id}_*"):
        if f.is_file():
            return f

    # 3. Direct filename match in uploads
    direct_upload = UPLOAD_DIR / filename
    if direct_upload.is_file():
        return direct_upload

    # 4. In sample-data directory
    sample_file = SAMPLE_DATA_DIR / filename
    if sample_file.is_file():
        return sample_file

    # 5. Fuzzy match in sample-data or uploads
    for folder in (SAMPLE_DATA_DIR, UPLOAD_DIR):
        if folder.is_dir():
            for f in folder.iterdir():
                if f.is_file() and f.name.lower() == filename.lower():
                    return f

    return None


def store_uploaded_file(graph_id: str, filename: str, source: Path) -> Path:
    """Keep the original upload so the preview can render it later."""
    target = UPLOAD_DIR / f"{graph_id}_{Path(filename).name}"
    if target.is_file() and source.is_file() and target.stat().st_size == source.stat().st_size:
        return target
    target.write_bytes(source.read_bytes())
    return target


def delete_document_files(graph_id: str) -> None:
    """Deletes uploaded files associated with a graph_id from backend/uploads/."""
    for f in UPLOAD_DIR.glob(f"{graph_id}_*"):
        try:
            if f.is_file():
                f.unlink(missing_ok=True)
        except Exception:
            pass


def clear_all_uploaded_files() -> None:
    """Deletes all files in backend/uploads/ when the whole database is cleared."""
    if UPLOAD_DIR.is_dir():
        for f in UPLOAD_DIR.iterdir():
            try:
                if f.is_file():
                    f.unlink(missing_ok=True)
            except Exception:
                pass


@router.get("/{graph_id}/preview")
def get_document_preview(
    graph_id: str,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Returns rich metadata, extracted graph nodes, and file availability for previewing."""
    graph = registry.get_graph(graph_id, owner_id=user.id)
    if graph is None:
        raise HTTPException(status_code=404, detail="Document not found")

    filename = graph.get("filename") or ""
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    local_file = resolve_document_file(graph_id, filename)

    # Fetch graph nodes and edges from storage
    graph_data = fetch_graph(limit=400, graph_ids=[graph_id], owner_id=user.id)

    # Compute type breakdown
    type_counts: dict[str, int] = {}
    for node in graph_data.nodes:
        t = node.type or "concept"
        type_counts[t] = type_counts.get(t, 0) + 1

    return {
        "id": graph["id"],
        "name": graph["name"],
        "filename": filename,
        "color": graph["color"],
        "node_count": graph["node_count"],
        "edge_count": graph["edge_count"],
        "created_at": graph["created_at"],
        "has_file": local_file is not None,
        "file_type": ext if ext in ("pdf", "csv") else None,
        "file_size": local_file.stat().st_size if local_file else None,
        "file_url": f"/api/documents/{graph_id}/file" if local_file else None,
        "type_counts": type_counts,
        "nodes": [
            {
                "uid": n.uid,
                "key": n.key,
                "label": n.label,
                "type": n.type,
                "text": n.text or "",
            }
            for n in graph_data.nodes
        ],
        "edges_count": len(graph_data.edges),
    }


@router.get("/{graph_id}/file")
def get_document_file(
    graph_id: str,
    user: AuthUser = Depends(get_current_user),
):
    """Serves the raw document file (PDF or CSV) for in-browser rendering."""
    graph = registry.get_graph(graph_id, owner_id=user.id)
    if graph is None:
        raise HTTPException(status_code=404, detail="Document not found")

    filename = graph.get("filename") or "document"
    local_file = resolve_document_file(graph_id, filename)
    if not local_file or not local_file.is_file():
        raise HTTPException(status_code=404, detail="Original document file is not stored on this server.")

    ext = local_file.suffix.lower()
    media_type = "application/pdf" if ext == ".pdf" else "text/csv" if ext == ".csv" else "application/octet-stream"

    return FileResponse(
        path=local_file,
        media_type=media_type,
        filename=filename,
        content_disposition_type="inline",
    )


@router.get("/{graph_id}/csv-data")
def get_csv_data(
    graph_id: str,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Parses and returns structured CSV data for interactive table preview."""
    graph = registry.get_graph(graph_id, owner_id=user.id)
    if graph is None:
        raise HTTPException(status_code=404, detail="Document not found")

    filename = graph.get("filename") or ""
    local_file = resolve_document_file(graph_id, filename)
    if not local_file or not local_file.is_file():
        raise HTTPException(status_code=404, detail="CSV file not found")

    try:
        text = local_file.read_text(encoding="utf-8", errors="replace")
        reader = csv.reader(io.StringIO(text))
        rows = list(reader)
        if not rows:
            return {"columns": [], "rows": [], "total_rows": 0}

        headers = [h.strip() for h in rows[0]]
        data_rows = rows[1:251]  # Preview up to 250 rows for smooth UI rendering

        return {
            "columns": headers,
            "rows": data_rows,
            "total_rows": len(rows) - 1,
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to parse CSV: {exc}")


@router.post("/{graph_id}/attach-file")
async def attach_document_file(
    graph_id: str,
    file: UploadFile = File(...),
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Attaches a local original file (PDF/CSV) to an existing graph so the user can preview the visual document."""
    graph = registry.get_graph(graph_id, owner_id=user.id)
    if graph is None:
        raise HTTPException(status_code=404, detail="Document not found")

    contents = await file.read()
    if not contents:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    target_path = UPLOAD_DIR / f"{graph_id}_{file.filename}"
    target_path.write_bytes(contents)

    return {
        "status": "ok",
        "graph_id": graph_id,
        "filename": file.filename,
        "file_url": f"/api/documents/{graph_id}/file",
        "file_size": len(contents),
    }
