"""Document graphs and chats, stored in Qdrant.

Nodes live in the main collection. Each node carries the document name, file,
colour, and created time, so any machine with the same Qdrant credentials sees
the same document list. Chats live in a companion collection
(`<collection>__workspace`) because they are not graph nodes.
Nothing is stored in a file on the computer.
"""

import threading
import time
from datetime import datetime, timezone
from typing import Any
from uuid import NAMESPACE_URL, uuid4, uuid5

from qdrant_client import models

GRAPH_COLORS = [
    "#4f6df5",
    "#0f9d8f",
    "#e8590c",
    "#c2255c",
    "#7048e8",
    "#2b8a3e",
    "#1971c2",
    "#b8860b",
]

LEGACY_GRAPH_ID = "earlier-uploads"

_lock = threading.RLock()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def color_for(graph_id: str) -> str:
    return GRAPH_COLORS[uuid5(NAMESPACE_URL, graph_id).int % len(GRAPH_COLORS)]


def _client():
    from app.services.store import get_client

    return get_client()


def _workspace_name() -> str:
    from app.config import get_settings

    return f"{get_settings().qdrant_collection}__workspace"


_workspace_ready_at: float = 0.0
_WORKSPACE_TTL = 120.0


def reset_workspace_cache() -> None:
    global _workspace_ready_at
    _workspace_ready_at = 0.0


def _ensure_workspace() -> str:
    """Collect the chats collection once every two minutes, not on every chat call."""
    global _workspace_ready_at
    name = _workspace_name()
    if time.time() - _workspace_ready_at < _WORKSPACE_TTL:
        return name

    from app.services.store import with_retries

    def probe() -> None:
        client = _client()
        if not client.collection_exists(collection_name=name):
            client.create_collection(
                collection_name=name,
                vectors_config=models.VectorParams(size=1, distance=models.Distance.COSINE),
            )
        schema = client.get_collection(collection_name=name).payload_schema or {}
        if "kind" not in schema:
            client.create_payload_index(
                collection_name=name,
                field_name="kind",
                field_schema=models.PayloadSchemaType.KEYWORD,
                wait=True,
            )
        if "owner_id" not in schema:
            client.create_payload_index(
                collection_name=name,
                field_name="owner_id",
                field_schema=models.PayloadSchemaType.KEYWORD,
                wait=True,
            )

    with_retries(probe, label="workspace")
    _workspace_ready_at = time.time()
    return name


def _chat_point_id(chat_id: str) -> str:
    return str(uuid5(NAMESPACE_URL, f"finsk-chat:{chat_id}"))


# ---------------------------------------------------------------- graphs


def list_graphs(owner_id: str | None = None) -> list[dict[str, Any]]:
    with _lock:
        from app.services.store import document_graphs

        graphs = document_graphs(owner_id=owner_id)
        for graph in graphs:
            if not graph["color"]:
                graph["color"] = color_for(graph["id"])
        return graphs


def get_graph(graph_id: str, owner_id: str | None = None) -> dict[str, Any] | None:
    return next((graph for graph in list_graphs(owner_id=owner_id) if graph["id"] == graph_id), None)


def create_graph(
    name: str,
    filename: str,
    node_count: int,
    edge_count: int,
    graph_id: str | None = None,
    owner_id: str | None = None,
) -> dict[str, Any]:
    with _lock:
        from app.services.store import stamp_document

        gid = graph_id or uuid4().hex[:12]
        created_at = _now()
        color = color_for(gid)
        stamp_document(gid, name, filename, color, created_at, owner_id=owner_id)
        stored = get_graph(gid, owner_id=owner_id)
        if stored is not None:
            return stored
        return {
            "id": gid,
            "name": name,
            "filename": filename,
            "color": color,
            "node_count": node_count,
            "edge_count": edge_count,
            "created_at": created_at,
        }


def delete_graph(graph_id: str, owner_id: str | None = None) -> bool:
    """Drop the document from every chat. Nodes are removed by the caller."""
    with _lock:
        changed = False
        for chat in _all_chats(owner_id=owner_id):
            if graph_id not in chat.get("graph_ids", []):
                continue
            chat["graph_ids"] = [gid for gid in chat["graph_ids"] if gid != graph_id]
            chat["updated_at"] = _now()
            _upsert_chat(chat)
            changed = True
        return changed


def clear_graphs(owner_id: str | None = None) -> None:
    with _lock:
        for chat in _all_chats(owner_id=owner_id):
            if not chat.get("graph_ids"):
                continue
            chat["graph_ids"] = []
            chat["updated_at"] = _now()
            _upsert_chat(chat)


# ---------------------------------------------------------------- chats


def _summary(chat: dict[str, Any]) -> dict[str, Any]:
    messages = chat.get("messages", [])
    last = messages[-1]["content"] if messages else ""
    return {
        "id": chat["id"],
        "title": chat["title"],
        "graph_ids": chat["graph_ids"],
        "pinned": bool(chat.get("pinned", False)),
        "created_at": chat["created_at"],
        "updated_at": chat["updated_at"],
        "message_count": len(messages),
        "last_message": last[:160],
    }


def _upsert_chat(chat: dict[str, Any]) -> None:
    global _chats_cache
    from app.services.store import with_retries

    _chats_cache.clear()
    name = _ensure_workspace()
    payload = {"kind": "chat", **chat}
    with_retries(
        lambda: _client().upsert(
            collection_name=name,
            points=[
                models.PointStruct(
                    id=_chat_point_id(chat["id"]),
                    vector=[1.0],
                    payload=payload,
                )
            ],
            wait=True,
        ),
        label="upsert_chat",
    )


def _all_chats(owner_id: str | None = None) -> list[dict[str, Any]]:
    name = _ensure_workspace()
    client = _client()
    records: list = []
    offset = None
    conditions = [models.FieldCondition(key="kind", match=models.MatchValue(value="chat"))]
    if owner_id is not None:
        conditions.append(models.FieldCondition(key="owner_id", match=models.MatchValue(value=owner_id)))
    chat_filter = models.Filter(must=conditions)
    from app.services.store import with_retries

    while True:
        page, offset = with_retries(
            lambda: client.scroll(
                collection_name=name,
                scroll_filter=chat_filter,
                limit=64,
                offset=offset,
                with_payload=True,
                with_vectors=False,
            ),
            label="scroll_chats",
        )
        records.extend(page)
        if offset is None:
            break
    chats = []
    for record in records:
        payload = dict(record.payload or {})
        payload.pop("kind", None)
        if payload.get("id"):
            chats.append(payload)
    return chats


def _get_chat(chat_id: str, owner_id: str | None = None) -> dict[str, Any] | None:
    from app.services.store import with_retries

    name = _ensure_workspace()
    found = with_retries(
        lambda: _client().retrieve(
            collection_name=name,
            ids=[_chat_point_id(chat_id)],
            with_payload=True,
            with_vectors=False,
        ),
        label="get_chat",
    )
    if not found:
        return None
    payload = dict(found[0].payload or {})
    if payload.get("kind") != "chat":
        return None
    if owner_id is not None and payload.get("owner_id") != owner_id:
        return None
    payload.pop("kind", None)
    return payload


_chats_cache: dict[str | None, list[dict[str, Any]]] = {}


def list_chats(owner_id: str | None = None) -> list[dict[str, Any]]:
    """Summaries newest first; a short Qdrant outage keeps the last good sidebar list."""
    global _chats_cache
    with _lock:
        cached = _chats_cache.get(owner_id)
        try:
            chats = sorted(
                _all_chats(owner_id=owner_id),
                key=lambda chat: (bool(chat.get("pinned", False)), chat.get("updated_at", "")),
                reverse=True,
            )
        except Exception as exc:
            from app.services.store import is_transient_error

            if cached is not None and is_transient_error(exc):
                print(f"[qdrant] chat list unavailable ({exc}); serving the last good list", flush=True)
                return cached
            raise
        summaries = [_summary(chat) for chat in chats]
        _chats_cache[owner_id] = summaries
        return summaries


def get_chat(chat_id: str, owner_id: str | None = None) -> dict[str, Any] | None:
    with _lock:
        return _get_chat(chat_id, owner_id=owner_id)


def create_chat(title: str | None, graph_ids: list[str], owner_id: str | None = None) -> dict[str, Any]:
    with _lock:
        known = {graph["id"] for graph in list_graphs(owner_id=owner_id)}
        now = _now()
        chat: dict[str, Any] = {
            "id": uuid4().hex[:12],
            "title": (title or "").strip() or "New chat",
            "graph_ids": [gid for gid in graph_ids if gid in known],
            "pinned": False,
            "created_at": now,
            "updated_at": now,
            "messages": [],
        }
        if owner_id is not None:
            chat["owner_id"] = owner_id
        _upsert_chat(chat)
        return chat


def update_chat(
    chat_id: str,
    title: str | None = None,
    graph_ids: list[str] | None = None,
    pinned: bool | None = None,
    owner_id: str | None = None,
) -> dict[str, Any] | None:
    with _lock:
        chat = _get_chat(chat_id, owner_id=owner_id)
        if chat is None:
            return None
        if title is not None and title.strip():
            chat["title"] = title.strip()
        if graph_ids is not None:
            known = {graph["id"] for graph in list_graphs(owner_id=owner_id)}
            chat["graph_ids"] = [gid for gid in graph_ids if gid in known]
        if pinned is not None:
            chat["pinned"] = bool(pinned)
        if title is not None or graph_ids is not None:
            chat["updated_at"] = _now()
        _upsert_chat(chat)
        return chat


def delete_chat(chat_id: str, owner_id: str | None = None) -> bool:
    with _lock:
        if _get_chat(chat_id, owner_id=owner_id) is None:
            return False
        from app.services.store import with_retries

        name = _ensure_workspace()
        with_retries(
            lambda: _client().delete(
                collection_name=name,
                points_selector=models.PointIdsList(points=[_chat_point_id(chat_id)]),
                wait=True,
            ),
            label="delete_chat",
        )
        _chats_cache.clear()
        return True


def append_messages(
    chat_id: str,
    messages: list[dict[str, Any]],
    owner_id: str | None = None,
) -> dict[str, Any] | None:
    with _lock:
        chat = _get_chat(chat_id, owner_id=owner_id)
        if chat is None:
            return None
        for message in messages:
            chat["messages"].append({"id": uuid4().hex[:12], "created_at": _now(), **message})
        if chat["title"] == "New chat":
            first_user = next((message for message in chat["messages"] if message["role"] == "user"), None)
            if first_user:
                text = first_user["content"].strip()
                chat["title"] = text if len(text) <= 48 else text[:47].rstrip() + "…"
        chat["updated_at"] = _now()
        _upsert_chat(chat)
        return chat
