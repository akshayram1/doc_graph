"""Smoke-test the backend resilience fixes without touching real Qdrant/Groq."""

import socket
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from fastapi.testclient import TestClient  # noqa: E402
from qdrant_client.http.exceptions import ResponseHandlingException  # noqa: E402

from app.main import app  # noqa: E402
from app.services import registry, store  # noqa: E402

failures: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    print(("PASS " if ok else "FAIL ") + name + (f" :: {detail}" if detail and not ok else ""))
    if not ok:
        failures.append(name)


# 1. transient classification -------------------------------------------------
dns = ResponseHandlingException(socket.gaierror(11001, "getaddrinfo failed"))
check("dns error is transient", store.is_transient_error(dns))
check("connection refused is transient", store.is_transient_error(ConnectionError("Connection refused")))
check("ValueError is not transient", not store.is_transient_error(ValueError("bad value")))
hint = store.explain_store_error(store.StoreUnavailable("x"))
check("StoreUnavailable explains itself to a person", bool(hint) and "could not be reached" in hint, str(hint))


# 2. retries then give up as StoreUnavailable --------------------------------
calls = {"n": 0}


def always_dns():
    calls["n"] += 1
    raise dns


try:
    store.with_retries(always_dns, label="test")
    check("exhausted retries raise StoreUnavailable", False, "no exception")
except store.StoreUnavailable:
    check("exhausted retries raise StoreUnavailable", calls["n"] == store.RETRY_ATTEMPTS, f"attempts={calls['n']}")


# 3. retries recover from one blip -------------------------------------------
state = {"n": 0}


def flaky():
    state["n"] += 1
    if state["n"] == 1:
        raise dns
    return "ok"


check("one transient blip recovers", store.with_retries(flaky, label="test") == "ok" and state["n"] == 2)


# 4. non-transient errors are not retried ------------------------------------
state = {"n": 0}


def hard_fail():
    state["n"] += 1
    raise ValueError("bad value")


try:
    store.with_retries(hard_fail, label="test")
except ValueError:
    check("non-transient error is not retried", state["n"] == 1, f"attempts={state['n']}")


# 5. API surfaces a 503 (not a 500) when Qdrant is unreachable ---------------
original_scroll = store._scroll


def dead_scroll(*_args, **_kwargs):
    raise store.StoreUnavailable("Qdrant is unreachable (test)")


def dead_workspace():
    raise store.StoreUnavailable("Qdrant is unreachable (test)")


store._scroll = dead_scroll
store._graphs_cache = None
registry._all_chats = dead_workspace
registry._chats_cache = None

with TestClient(app, raise_server_exceptions=False) as client:
    for path in ("/api/graphs", "/api/chats"):
        response = client.get(path)
        check(
            f"{path} returns 503 with a readable message",
            response.status_code == 503 and "unreachable" in response.text,
            f"{response.status_code} {response.text[:120]}",
        )
        check(f"{path} sends Retry-After", response.headers.get("retry-after") == "5")

store._scroll = original_scroll

# 6. stale cache is served instead of an error ------------------------------
store._graphs_cache = [{"id": "g1", "name": "Doc", "color": "#fff", "created_at": "", "node_count": 1, "edge_count": 0, "filename": "x.pdf"}]
store._graphs_cache_time = 0.0
store._scroll = dead_scroll
served = store.document_graphs()
check("stale graph list is served during an outage", [g["id"] for g in served] == ["g1"], str(served))
store._scroll = original_scroll
store._graphs_cache = None

print()
print(f"{len(failures)} failure(s)" + (": " + ", ".join(failures) if failures else ""))
sys.exit(1 if failures else 0)
