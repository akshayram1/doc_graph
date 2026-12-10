"""Exercise the Groq retry/backoff path with a stubbed HTTP client."""

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

import httpx  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.services import chat  # noqa: E402

failures: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    print(("PASS " if ok else "FAIL ") + name + (f" :: {detail}" if detail and not ok else ""))
    if not ok:
        failures.append(name)


settings = get_settings()
settings.groq_api_key = settings.groq_api_key or "test-key"


class FakeResponse:
    def __init__(self, status: int, body=None, headers=None, text=""):
        self.status_code = status
        self._body = body or {}
        self.headers = headers or {}
        self.text = text

    def json(self):
        return self._body


class FakeClient:
    """Returns the queued responses, then repeats the last one."""

    script: list = []
    attempts = 0

    def __init__(self, *_, **__):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_exc):
        return False

    async def post(self, *_, **__):
        FakeClient.attempts += 1
        index = min(FakeClient.attempts - 1, len(FakeClient.script) - 1)
        return FakeClient.script[index]


ok_body = {"choices": [{"message": {"content": "hello"}}], "model": "test"}
real_client = httpx.AsyncClient
httpx.AsyncClient = FakeClient
# Keep the test fast: no real sleeping.
real_sleep = asyncio.sleep
asyncio.sleep = lambda seconds: real_sleep(0)
chat.get_settings = lambda: settings

try:
    # One 429 then success.
    FakeClient.script = [FakeResponse(429, headers={"retry-after": "1"}, text="rate limited"), FakeResponse(200, ok_body)]
    FakeClient.attempts = 0
    body = asyncio.run(chat._complete({"messages": []}, attempts=3))
    check("429 retries and then succeeds", body == ok_body and FakeClient.attempts == 2, f"attempts={FakeClient.attempts}")

    # Persistently rate limited -> ChatUnavailable, not a raw 500.
    FakeClient.script = [FakeResponse(429, headers={"retry-after": "1"}, text="rate limited")]
    FakeClient.attempts = 0
    try:
        asyncio.run(chat._complete({"messages": []}, attempts=3))
        check("persistent 429 raises ChatUnavailable", False, "no exception")
    except chat.ChatUnavailable as exc:
        check(
            "persistent 429 raises ChatUnavailable",
            "rate limit" in str(exc).lower() and FakeClient.attempts == 3,
            f"{exc} attempts={FakeClient.attempts}",
        )

    # 5xx is retried too.
    FakeClient.script = [FakeResponse(500, text="boom"), FakeResponse(200, ok_body)]
    FakeClient.attempts = 0
    asyncio.run(chat._complete({"messages": []}, attempts=3))
    check("5xx retries and recovers", FakeClient.attempts == 2, f"attempts={FakeClient.attempts}")

    # 401 should fail fast with the provider's message.
    FakeClient.script = [FakeResponse(401, text="invalid api key")]
    FakeClient.attempts = 0
    try:
        asyncio.run(chat._complete({"messages": []}, attempts=3))
        check("401 fails fast", False, "no exception")
    except chat.ChatUnavailable as exc:
        check("401 fails fast with the reason", "invalid api key" in str(exc) and FakeClient.attempts == 1, f"{exc} attempts={FakeClient.attempts}")

    # Transport error -> ChatUnavailable.
    class BoomClient(FakeClient):
        async def post(self, *_, **__):
            FakeClient.attempts += 1
            raise httpx.ConnectError("no network")

    httpx.AsyncClient = BoomClient
    FakeClient.attempts = 0
    try:
        asyncio.run(chat._complete({"messages": []}, attempts=2))
        check("network error raises ChatUnavailable", False, "no exception")
    except chat.ChatUnavailable as exc:
        check("network error raises ChatUnavailable", FakeClient.attempts == 2, f"{exc} attempts={FakeClient.attempts}")
finally:
    httpx.AsyncClient = real_client
    asyncio.sleep = real_sleep
    chat.get_settings = get_settings

print()
print(f"{len(failures)} failure(s)" + (": " + ", ".join(failures) if failures else ""))
sys.exit(1 if failures else 0)
