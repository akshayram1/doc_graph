import random
import re
import socket
import time
from collections.abc import Callable, Sequence
from functools import lru_cache
from uuid import NAMESPACE_URL, uuid5

import httpx
from qdrant_client import QdrantClient, models

from app.config import get_settings
from app.schemas import GraphEdge, GraphNode, GraphResponse, NodeInput, SearchHit
from app.services import registry
from app.services.embeddings import encode_documents, encode_query

SPARSE_VECTOR_NAME = "bm25"
GRAPH_FIELD = "graph_id"
OWNER_FIELD = "owner_id"
DOC_NAME = "doc_name"
DOC_FILE = "filename"
DOC_COLOR = "color"
DOC_CREATED = "doc_created_at"
# Hash of the uploaded bytes, so the same file is never extracted twice.
DOC_HASH = "file_hash"
DOC_FIELDS = (DOC_NAME, DOC_FILE, DOC_COLOR, DOC_CREATED, OWNER_FIELD)
SCROLL_PAGE = 256
UPSERT_BATCH = 512
EMBED_BATCH = 64

# Words that carry no entity name; ignored by the exact-name fallback search.
_STOPWORDS = {
    "the", "and", "for", "who", "what", "which", "does", "did", "is", "are", "was", "were",
    "with", "from", "that", "this", "his", "her", "their", "tell", "about", "give", "list",
    "show", "all", "any", "how", "when", "where", "why", "has", "have", "had", "into", "can",
    "you", "your", "was", "there", "them", "they", "she", "him", "its", "not", "but", "get",
}

_last_ensured: float = 0.0
_ENSURE_TTL: float = 60.0

_graphs_cache: dict[str | None, tuple[float, list[dict]]] = {}
_GRAPHS_CACHE_TTL: float = 20.0

_graph_fetch_cache: dict[tuple, tuple[float, GraphResponse]] = {}
_GRAPH_FETCH_TTL: float = 15.0


def invalidate_caches() -> None:
    global _graphs_cache, _graph_fetch_cache, _last_ensured
    _graphs_cache.clear()
    _graph_fetch_cache.clear()


class StoreNotConfigured(RuntimeError):
    pass


class StoreUnavailable(RuntimeError):
    """Qdrant could not be reached (DNS, connection, timeout) even after retrying."""


RETRY_ATTEMPTS = 3
RETRY_BASE_DELAY = 0.35

# A laptop that loses DNS for a second used to turn the whole workspace into a 500.
_TRANSIENT_MARKERS = (
    "getaddrinfo failed",
    "name or service not known",
    "temporary failure in name resolution",
    "nodename nor servname",
    "connection refused",
    "connection aborted",
    "connection reset",
    "server disconnected",
    "network is unreachable",
    "no route to host",
    "timed out",
    "timeout",
    "temporarily unavailable",
)


def is_transient_error(exc: BaseException) -> bool:
    """True for network/DNS blips that are worth retrying (and never worth a 500)."""
    seen: set[int] = set()
    current: BaseException | None = exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        if isinstance(
            current,
            (StoreUnavailable, socket.gaierror, ConnectionError, TimeoutError, httpx.TransportError),
        ):
            return True
        text = str(current).lower()
        if any(marker in text for marker in _TRANSIENT_MARKERS):
            return True
        current = current.__cause__ or current.__context__
    return False


def with_retries(fn, *, label: str = "qdrant", attempts: int = RETRY_ATTEMPTS):
    """Run a Qdrant call, retrying short DNS/connection failures with backoff."""
    for attempt in range(attempts):
        try:
            return fn()
        except Exception as exc:
            if not is_transient_error(exc):
                raise
            if attempt + 1 >= attempts:
                raise StoreUnavailable(f"Qdrant is unreachable ({label}): {exc}") from exc
            delay = RETRY_BASE_DELAY * (2**attempt) + random.uniform(0, 0.15)
            print(
                f"[qdrant] {label} failed ({exc}); retry {attempt + 1}/{attempts - 1} in {delay:.2f}s",
                flush=True,
            )
            time.sleep(delay)
    raise AssertionError("unreachable")


def explain_store_error(exc: Exception) -> str | None:
    """Turn Qdrant failures into something a person can act on."""
    text = str(exc)
    if "not found" in text.lower() or "404" in text:
        return (
            "Qdrant returned Not Found, so no nodes were saved. "
            "Copy the real .env onto this computer (QDRANT_URL, QDRANT_API_KEY, QDRANT_COLLECTION). "
            "The example file does not point at the collection that already has the documents."
        )
    if isinstance(exc, StoreUnavailable) or is_transient_error(exc):
        return (
            "Qdrant could not be reached from this computer (DNS or network problem). "
            "Check the internet connection and try again."
        )
    return None


@lru_cache
def get_client() -> QdrantClient:
    settings = get_settings()

    if not settings.qdrant_url:
        raise StoreNotConfigured("QDRANT_URL is not set")

    return QdrantClient(
        url=settings.qdrant_url,
        api_key=settings.qdrant_api_key or None,
        prefer_grpc=False,
    )


def node_uid(graph_id: str, key: str) -> str:
    """Node id that stays unique when several graphs are shown together."""
    return f"{graph_id}:{key}"


def point_id(graph_id: str, key: str, owner_id: str | None = None) -> str:
    seed = f"{owner_id}:{node_uid(graph_id, key)}" if owner_id else node_uid(graph_id, key)
    return str(uuid5(NAMESPACE_URL, seed))


def graph_filter(graph_ids: Sequence[str] | None, owner_id: str | None = None) -> models.Filter | None:
    conditions: list[models.FieldCondition] = []
    if owner_id is not None:
        conditions.append(models.FieldCondition(key=OWNER_FIELD, match=models.MatchValue(value=owner_id)))
    if graph_ids is not None:
        conditions.append(models.FieldCondition(key=GRAPH_FIELD, match=models.MatchAny(any=list(graph_ids))))
    if not conditions:
        return None
    return models.Filter(must=conditions)


def ensure_collection() -> str:
    """Create the collection and graph_id index if missing.

    Cached with a 60-second TTL so requests don't waste 400ms checking on every API call.
    """
    global _last_ensured
    now = time.time()
    settings = get_settings()
    collection = settings.qdrant_collection

    if now - _last_ensured < _ENSURE_TTL:
        return collection

    with_retries(lambda: _ensure_collection_now(collection), label="ensure_collection")
    _last_ensured = now
    return collection


def _ensure_collection_now(collection: str) -> None:
    client = get_client()

    if not client.collection_exists(collection_name=collection):
        client.create_collection(
            collection_name=collection,
            vectors_config={},
            sparse_vectors_config={
                SPARSE_VECTOR_NAME: models.SparseVectorParams(
                    modifier=models.Modifier.IDF,
                )
            },
        )

    schema = client.get_collection(collection_name=collection).payload_schema or {}
    if GRAPH_FIELD not in schema:
        client.create_payload_index(
            collection_name=collection,
            field_name=GRAPH_FIELD,
            field_schema=models.PayloadSchemaType.KEYWORD,
            wait=True,
        )
        # A fresh index usually means a fresh or foreign-written collection.
        _migrate_untagged(client, collection)
    if DOC_HASH not in schema:
        client.create_payload_index(
            collection_name=collection,
            field_name=DOC_HASH,
            field_schema=models.PayloadSchemaType.KEYWORD,
            wait=True,
        )
    if OWNER_FIELD not in schema:
        client.create_payload_index(
            collection_name=collection,
            field_name=OWNER_FIELD,
            field_schema=models.PayloadSchemaType.KEYWORD,
            wait=True,
        )


_adopting = False


def _adopt_untagged(client: QdrantClient, collection: str, records: list) -> None:
    """Points already in Qdrant with no document id still belong on the document list.

    Uploads from before each file became its own graph have nodes, but no graph_id,
    so the list skipped them. They are grouped into one document and named in Qdrant.
    """
    global _adopting
    if _adopting:
        return
    missing = [record for record in records if not (record.payload or {}).get(GRAPH_FIELD)]
    if not missing:
        return

    from datetime import datetime, timezone

    _adopting = True
    try:
        graph_id = registry.LEGACY_GRAPH_ID
        created_at = datetime.now(timezone.utc).isoformat()
        client.set_payload(
            collection_name=collection,
            payload={GRAPH_FIELD: graph_id},
            points=[record.id for record in missing],
            wait=True,
        )
        sample = next(
            (
                record.payload or {}
                for record in records
                if (record.payload or {}).get(GRAPH_FIELD) == graph_id and (record.payload or {}).get(DOC_NAME)
            ),
            {},
        )
        name = sample.get(DOC_NAME) or "Earlier uploads"
        filename = sample.get(DOC_FILE) or "(uploaded before documents were tracked)"
        color = sample.get(DOC_COLOR) or registry.color_for(graph_id)
        created_at = sample.get(DOC_CREATED) or created_at
        stamp_document(graph_id, name, filename, color, created_at)
    finally:
        _adopting = False

    for record in missing:
        payload = record.payload or {}
        payload[GRAPH_FIELD] = graph_id
        payload[DOC_NAME] = name
        payload[DOC_FILE] = filename
        payload[DOC_COLOR] = color
        payload[DOC_CREATED] = created_at
        record.payload = payload


def _migrate_untagged(client: QdrantClient, collection: str) -> None:
    """Used when the collection is first indexed. Listing adopts the same points."""
    untagged = models.Filter(
        must=[models.IsEmptyCondition(is_empty=models.PayloadField(key=GRAPH_FIELD))]
    )
    count = client.count(collection_name=collection, count_filter=untagged, exact=True).count
    if count == 0:
        return
    _adopt_untagged(client, collection, _scroll(client, collection, None, 100_000))


def _document_meta(client: QdrantClient, collection: str, graph_id: str, owner_id: str | None = None) -> dict:
    """Name, file, colour, and time already stored on this document's nodes."""
    existing = _scroll(client, collection, [graph_id], 1, owner_id=owner_id)
    if not existing:
        return {}
    payload = existing[0].payload or {}
    return {field: payload[field] for field in DOC_FIELDS if payload.get(field)}


def stamp_document(
    graph_id: str,
    name: str,
    filename: str,
    color: str,
    created_at: str,
    owner_id: str | None = None,
) -> None:
    """Write document metadata onto every node of a graph. This is what other machines read."""
    collection = ensure_collection()
    client = get_client()
    payload: dict[str, str] = {
        DOC_NAME: name,
        DOC_FILE: filename,
        DOC_COLOR: color,
        DOC_CREATED: created_at,
    }
    if owner_id is not None:
        payload[OWNER_FIELD] = owner_id
    with_retries(
        lambda: client.set_payload(
            collection_name=collection,
            payload=payload,
            points=graph_filter([graph_id], owner_id=owner_id),
            wait=True,
        ),
        label="stamp_document",
    )
    invalidate_caches()


def document_graphs(owner_id: str | None = None) -> list[dict]:
    """One card per document actually stored in Qdrant for this user.

    Cached for 20s to ensure instant tab switching. Invalidated on upload or delete.
    A short Qdrant outage serves the last good list instead of failing the page.
    """
    global _graphs_cache
    now = time.time()
    cached = _graphs_cache.get(owner_id)
    if cached is not None and now - cached[0] < _GRAPHS_CACHE_TTL:
        return cached[1]

    try:
        graphs = _compute_document_graphs(owner_id=owner_id)
    except Exception as exc:
        if cached is not None and is_transient_error(exc):
            print(f"[qdrant] graphs list unavailable ({exc}); serving the last good list", flush=True)
            return cached[1]
        raise

    _graphs_cache[owner_id] = (now, graphs)
    return graphs


def _compute_document_graphs(owner_id: str | None = None) -> list[dict]:
    collection = ensure_collection()
    client = get_client()
    records = _scroll(client, collection, None, 100_000, owner_id=owner_id)
    if owner_id is None:
        _adopt_untagged(client, collection, records)
    groups: dict[str, dict] = {}

    for record in records:
        payload = record.payload or {}
        graph_id = payload.get(GRAPH_FIELD) or ""
        key = payload.get("key")
        if not graph_id or not key:
            continue
        group = groups.get(graph_id)
        if group is None:
            group = {
                "id": graph_id,
                "name": "",
                "filename": "",
                "color": "",
                "created_at": "",
                "keys": set(),
                "relations": [],
            }
            groups[graph_id] = group
        group["keys"].add(key)
        group["relations"].append((key, payload.get("relations") or []))
        if not group["name"] and payload.get(DOC_NAME):
            group["name"] = payload[DOC_NAME]
        if not group["filename"] and payload.get(DOC_FILE):
            group["filename"] = payload[DOC_FILE]
        if not group["color"] and payload.get(DOC_COLOR):
            group["color"] = payload[DOC_COLOR]
        if not group["created_at"] and payload.get(DOC_CREATED):
            group["created_at"] = payload[DOC_CREATED]

    graphs = []
    for group in groups.values():
        seen: set[tuple[str, str, str]] = set()
        edges = 0
        for key, relations in group["relations"]:
            for relation in relations:
                target = relation.get("target", "")
                rel_type = relation.get("type", "related_to")
                signature = (key, target, rel_type)
                if target in group["keys"] and target != key and signature not in seen:
                    seen.add(signature)
                    edges += 1
        graphs.append(
            {
                "id": group["id"],
                "name": group["name"] or group["id"],
                "filename": group["filename"] or "",
                "color": group["color"],
                "node_count": len(group["keys"]),
                "edge_count": edges,
                "created_at": group["created_at"],
            }
        )
    graphs.sort(key=lambda graph: graph["created_at"], reverse=True)
    return graphs


def find_graph_by_hash(file_hash: str, owner_id: str | None = None) -> str | None:
    """Graph id already built from a file with these exact bytes, if any."""
    if not file_hash:
        return None
    collection = ensure_collection()
    client = get_client()
    conditions = [models.FieldCondition(key=DOC_HASH, match=models.MatchValue(value=file_hash))]
    if owner_id is not None:
        conditions.append(models.FieldCondition(key=OWNER_FIELD, match=models.MatchValue(value=owner_id)))
    flt = models.Filter(must=conditions)
    page, _ = with_retries(
        lambda: client.scroll(
            collection_name=collection,
            scroll_filter=flt,
            limit=1,
            with_payload=True,
            with_vectors=False,
        ),
        label="find_graph_by_hash",
    )
    if not page:
        return None
    graph_id = (page[0].payload or {}).get(GRAPH_FIELD)
    return str(graph_id) if graph_id else None


def upsert_nodes(
    nodes: Sequence[NodeInput],
    graph_id: str,
    timings: dict[str, float] | None = None,
    file_hash: str | None = None,
    on_progress: Callable[[int, int, str], None] | None = None,
    owner_id: str | None = None,
) -> int:
    """Embed and write nodes in batches, timing each phase.

    Embedding runs in BM25 batches and Qdrant receives ``upsert_batch_size``
    points per request. All but the last request skip ``wait``, then the last
    one waits, so the collection is consistent when this function returns.
    """
    settings = get_settings()
    timings = timings if timings is not None else {}
    started = time.perf_counter()
    collection = ensure_collection()
    client = get_client()
    timings["qdrant_ensure"] = round(time.perf_counter() - started, 3)

    meta = _document_meta(client, collection, graph_id, owner_id=owner_id)
    if owner_id is not None:
        meta[OWNER_FIELD] = owner_id
    if file_hash:
        meta = {**meta, DOC_HASH: file_hash}

    if not nodes:
        invalidate_caches()
        return 0

    embed_batch = max(1, int(settings.embed_batch_size or EMBED_BATCH))
    texts = [f"{node.label}. {node.text}" for node in nodes]
    vectors: list[models.SparseVector] = []
    embed_started = time.perf_counter()
    batches = 0
    for start in range(0, len(texts), embed_batch):
        vectors.extend(encode_documents(texts[start : start + embed_batch]))
        batches += 1
        if on_progress is not None:
            on_progress(len(vectors), len(texts), "embed")
    timings["embed"] = round(time.perf_counter() - embed_started, 3)
    timings["embed_batches"] = float(batches)
    print(
        f"[ingest] stage=embed {timings['embed']:.2f}s nodes={len(texts)} batches={batches}",
        flush=True,
    )

    write_batch = max(1, int(settings.upsert_batch_size or UPSERT_BATCH))
    written = 0
    upsert_batches = 0
    upsert_started = time.perf_counter()

    for start in range(0, len(nodes), write_batch):
        batch = nodes[start : start + write_batch]
        batch_vectors = vectors[start : start + write_batch]
        points = [
            models.PointStruct(
                id=point_id(graph_id, node.key, owner_id=owner_id),
                vector={SPARSE_VECTOR_NAME: vector},
                payload={
                    GRAPH_FIELD: graph_id,
                    "key": node.key,
                    "label": node.label,
                    "text": node.text,
                    "type": node.type,
                    "relations": [relation.model_dump() for relation in node.relations],
                    **meta,
                },
            )
            for node, vector in zip(batch, batch_vectors, strict=True)
        ]
        is_last = start + write_batch >= len(nodes)
        with_retries(
            lambda c=collection, p=points, w=is_last: client.upsert(
                collection_name=c, points=p, wait=w
            ),
            label="upsert_nodes",
        )
        written += len(points)
        upsert_batches += 1
        if on_progress is not None:
            on_progress(written, len(nodes), "upsert")

    timings["qdrant_upsert"] = round(time.perf_counter() - upsert_started, 3)
    timings["qdrant_batches"] = float(upsert_batches)
    print(
        f"[ingest] stage=qdrant_upsert {timings['qdrant_upsert']:.2f}s "
        f"points={written} batches={upsert_batches}",
        flush=True,
    )

    invalidate_caches()
    return written


def _name_matches(
    query: str,
    limit: int,
    graph_ids: Sequence[str] | None = None,
    owner_id: str | None = None,
) -> list[SearchHit]:
    """Nodes whose label/key contains every meaningful word of the query.

    BM25 misses short name queries ("Hassan Ali") because the sparse vector has
    almost no terms; this exact-name pass is what stops the assistant from
    answering "that node was not found".
    """
    tokens = [
        token
        for token in re.findall(r"[a-z0-9]+", query.lower())
        if len(token) > 2 and token not in _STOPWORDS
    ]
    if not tokens:
        return []

    collection = ensure_collection()
    client = get_client()
    records = _scroll(client, collection, graph_ids, 5000, owner_id=owner_id)
    query_norm = _norm(query)

    scored: list[tuple[float, SearchHit]] = []
    for record in records:
        payload = record.payload or {}
        label = str(payload.get("label") or "")
        key = str(payload.get("key") or "")
        if not label and not key:
            continue
        label_norm = _norm(label)
        haystack = f"{label_norm} {key.replace('-', ' ')}"
        if not all(token in haystack for token in tokens):
            continue
        if label_norm == query_norm:
            score = 1.0
        elif all(token in label_norm.split() for token in tokens):
            score = 0.9
        else:
            score = 0.7
        hit = _hit(record)
        hit.score = score
        scored.append((score, hit))

    scored.sort(key=lambda item: (-item[0], len(item[1].label)))
    return [hit for _, hit in scored[: max(1, limit)]]


def retrieve_nodes(
    query: str,
    limit: int,
    graph_ids: Sequence[str] | None = None,
    neighbours: int | None = None,
    owner_id: str | None = None,
) -> list[SearchHit]:
    """BM25 hits + exact-name hits + the nodes connected to them.

    Returns at most ``limit`` primary hits plus ``retrieval_neighbours``
    connected entities, so the answer can use relationships the question did
    not name.
    """
    settings = get_settings()
    limit = max(1, int(limit))
    if graph_ids is not None and len(graph_ids) == 0:
        return []

    merged: dict[str, SearchHit] = {}
    for hit in search_nodes(query, limit, graph_ids, owner_id=owner_id):
        merged[hit.uid] = hit
    for hit in _name_matches(query, max(4, limit // 2), graph_ids, owner_id=owner_id):
        current = merged.get(hit.uid)
        if current is None or hit.score > current.score:
            merged[hit.uid] = hit

    results = sorted(merged.values(), key=lambda hit: hit.score, reverse=True)[:limit]

    neighbour_limit = (
        settings.retrieval_neighbours if neighbours is None else max(0, int(neighbours))
    )
    if not neighbour_limit or not results:
        return results

    try:
        graph = fetch_graph(max(200, limit * 6), graph_ids, owner_id=owner_id)
    except Exception as exc:
        print(f"[retrieval] neighbour expansion skipped: {exc}", flush=True)
        return results

    by_uid = {node.uid: node for node in graph.nodes}
    adjacency: dict[str, set[str]] = {}
    for edge in graph.edges:
        if edge.cross:
            continue
        adjacency.setdefault(edge.source, set()).add(edge.target)
        adjacency.setdefault(edge.target, set()).add(edge.source)

    seen = {hit.uid for hit in results}
    extra: list[SearchHit] = []
    for hit in list(results):
        for neighbour_uid in adjacency.get(hit.uid, set()):
            if neighbour_uid in seen:
                continue
            node = by_uid.get(neighbour_uid)
            if node is None:
                continue
            seen.add(neighbour_uid)
            extra.append(
                SearchHit(
                    uid=node.uid,
                    key=node.key,
                    graph_id=node.graph_id,
                    label=node.label,
                    type=node.type,
                    text=node.text or "",
                    score=round(max(0.05, hit.score * 0.5), 4),
                )
            )
            if len(extra) >= neighbour_limit:
                break
        if len(extra) >= neighbour_limit:
            break

    results.extend(extra)
    return results


def _hit(point) -> SearchHit:
    """Convert a query point or a scroll record (which has no score) to a hit."""
    payload = point.payload or {}
    graph_id = payload.get(GRAPH_FIELD, "")
    key = payload.get("key", str(point.id))
    return SearchHit(
        uid=node_uid(graph_id, key),
        key=key,
        graph_id=graph_id,
        label=payload.get("label", ""),
        type=payload.get("type", "concept"),
        text=payload.get("text", ""),
        score=float(getattr(point, "score", 0.0) or 0.0),
    )


def search_nodes(
    query: str,
    limit: int,
    graph_ids: Sequence[str] | None = None,
    owner_id: str | None = None,
) -> list[SearchHit]:
    collection = ensure_collection()
    client = get_client()
    vector = encode_query(query)

    def run(ids: Sequence[str] | None, n: int) -> list[SearchHit]:
        response = with_retries(
            lambda: client.query_points(
                collection_name=collection,
                query=vector,
                using=SPARSE_VECTOR_NAME,
                query_filter=graph_filter(ids, owner_id=owner_id),
                limit=n,
                with_payload=True,
            ),
            label="search_nodes",
        )
        return [_hit(point) for point in response.points]

    if graph_ids is not None and len(graph_ids) == 0:
        return []

    if graph_ids is None or len(graph_ids) == 1:
        return run(graph_ids, limit)

    # Several graphs: BM25 scores from a large document would crowd out a small one,
    # so take the best hits from each graph, then rank the union.
    per_graph = max(2, -(-limit // len(graph_ids)) + 1)
    merged: list[SearchHit] = []
    for graph_id in graph_ids:
        merged.extend(run([graph_id], per_graph))
    merged.sort(key=lambda hit: hit.score, reverse=True)
    return merged[: limit + len(graph_ids)]


def _scroll(
    client: QdrantClient,
    collection: str,
    graph_ids: Sequence[str] | None,
    limit: int,
    owner_id: str | None = None,
) -> list:
    records: list = []
    offset = None
    while len(records) < limit:
        page, offset = with_retries(
            lambda: client.scroll(
                collection_name=collection,
                scroll_filter=graph_filter(graph_ids, owner_id=owner_id),
                limit=min(SCROLL_PAGE, limit - len(records)),
                offset=offset,
                with_payload=True,
                with_vectors=False,
            ),
            label="scroll",
        )
        records.extend(page)
        if offset is None:
            break
    return records


def _norm(label: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", label.lower()).strip()


def _build_graph(records: list) -> GraphResponse:
    nodes: list[GraphNode] = []
    edges: list[GraphEdge] = []
    payloads: list[dict] = []

    for record in records:
        payload = record.payload or {}
        key = payload.get("key")
        if not key:
            continue
        graph_id = payload.get(GRAPH_FIELD, "")
        nodes.append(
            GraphNode(
                uid=node_uid(graph_id, key),
                key=key,
                graph_id=graph_id,
                label=payload.get("label", key),
                type=payload.get("type", "concept"),
                text=payload.get("text", ""),
            )
        )
        payloads.append(payload)

    known = {node.uid for node in nodes}
    seen: set[tuple[str, str, str]] = set()

    for payload in payloads:
        graph_id = payload.get(GRAPH_FIELD, "")
        source = node_uid(graph_id, payload["key"])
        for relation in payload.get("relations", []):
            target = node_uid(graph_id, relation.get("target", ""))
            rel_type = relation.get("type", "related_to")
            signature = (source, target, rel_type)
            if target in known and target != source and signature not in seen:
                seen.add(signature)
                edges.append(GraphEdge(source=source, target=target, type=rel_type))

    # When several documents are open, link the entities they share.
    by_identity: dict[str, list[GraphNode]] = {}
    for node in nodes:
        by_identity.setdefault(f"key::{node.key}", []).append(node)
        label = _norm(node.label)
        if label:
            by_identity.setdefault(f"label::{label}", []).append(node)

    bridged: set[tuple[str, str]] = set()
    for group in by_identity.values():
        for i, a in enumerate(group):
            for b in group[i + 1 :]:
                if a.graph_id == b.graph_id:
                    continue
                pair = tuple(sorted((a.uid, b.uid)))
                if pair in bridged:
                    continue
                bridged.add(pair)
                edges.append(GraphEdge(source=pair[0], target=pair[1], type="same_entity", cross=True))

    return GraphResponse(nodes=nodes, edges=edges)


def fetch_graph(
    limit: int,
    graph_ids: Sequence[str] | None = None,
    owner_id: str | None = None,
) -> GraphResponse:
    global _graph_fetch_cache
    now = time.time()
    cache_key = (owner_id, limit, tuple(sorted(graph_ids)) if graph_ids is not None else None)
    cached = _graph_fetch_cache.get(cache_key)
    if cached is not None and now - cached[0] < _GRAPH_FETCH_TTL:
        return cached[1]

    if graph_ids is not None and len(graph_ids) == 0:
        return GraphResponse(nodes=[], edges=[])

    try:
        collection = ensure_collection()
        client = get_client()
        if graph_ids is None:
            res = _build_graph(_scroll(client, collection, None, limit, owner_id=owner_id))
        else:
            # The node limit applies per document so one big file doesn't hide the others.
            records: list = []
            for graph_id in graph_ids:
                records.extend(_scroll(client, collection, [graph_id], limit, owner_id=owner_id))
            res = _build_graph(records)
    except Exception as exc:
        if cached is not None and is_transient_error(exc):
            print(f"[qdrant] graph fetch unavailable ({exc}); serving the cached graph", flush=True)
            return cached[1]
        raise

    _graph_fetch_cache[cache_key] = (now, res)
    return res


def delete_graph_nodes(graph_id: str, owner_id: str | None = None) -> int:
    collection = ensure_collection()
    client = get_client()
    flt = graph_filter([graph_id], owner_id=owner_id)
    count = with_retries(
        lambda: client.count(collection_name=collection, count_filter=flt, exact=True).count,
        label="delete_count",
    )
    with_retries(
        lambda: client.delete(
            collection_name=collection,
            points_selector=models.FilterSelector(filter=flt),
            wait=True,
        ),
        label="delete_graph",
    )
    invalidate_caches()
    return count


def clear_collection(owner_id: str | None = None) -> int:
    global _last_ensured
    client = get_client()
    collection = ensure_collection()

    if owner_id is not None:
        flt = graph_filter(None, owner_id=owner_id)
        count = with_retries(
            lambda: client.count(collection_name=collection, count_filter=flt, exact=True).count,
            label="clear_user_count",
        )
        if count > 0:
            with_retries(
                lambda: client.delete(
                    collection_name=collection,
                    points_selector=models.FilterSelector(filter=flt),
                    wait=True,
                ),
                label="clear_user_nodes",
            )
        invalidate_caches()
        registry.clear_graphs(owner_id=owner_id)
        return count

    count = 0
    try:
        count = client.get_collection(collection).points_count or 0
    except Exception:
        pass

    try:
        client.delete_collection(collection)
    except Exception:
        pass

    invalidate_caches()
    _last_ensured = 0.0
    ensure_collection()
    registry.clear_graphs()
    registry.reset_workspace_cache()
    return count
