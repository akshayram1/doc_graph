"""A pool of API keys for one provider.

When a key reaches its per-minute or per-day limit, the pool moves to the next
key instead of slowing the whole upload down.  Key values are never logged:
messages only say ``key 2/3``.
"""

from __future__ import annotations

import random
import re
import time
from dataclasses import dataclass

import httpx

from app.config import Settings


@dataclass
class _Key:
    value: str
    cooldown_until: float = 0.0
    reason: str = ""


def _human_wait(seconds: float) -> str:
    total = int(max(1, round(seconds)))
    if total >= 60:
        return f"{total // 60}m{total % 60:02d}s"
    return f"{total}s"


class KeyPool:
    """Round-robin keys, each with its own cooldown clock."""

    def __init__(self, keys: list[str]) -> None:
        self._keys = [_Key(value=key) for key in keys]
        self._next = 0

    def __len__(self) -> int:
        return len(self._keys)

    def __bool__(self) -> bool:
        return bool(self._keys)

    @property
    def available(self) -> int:
        """How many keys can be used right now."""
        now = time.monotonic()
        return sum(1 for key in self._keys if key.cooldown_until <= now)

    @property
    def next_reset_in(self) -> float:
        """Seconds until the first cooling key becomes usable again."""
        if not self._keys:
            return 0.0
        now = time.monotonic()
        return max(0.0, min(key.cooldown_until - now for key in self._keys))

    @property
    def cooling(self) -> list[str]:
        now = time.monotonic()
        return [
            f"key {index + 1}/{len(self._keys)}: {_human_wait(key.cooldown_until - now)}"
            for index, key in enumerate(self._keys)
            if key.cooldown_until > now
        ]

    def pick(self) -> tuple[int, str] | None:
        """The next usable key, or None when every key is cooling down.

        There is no await inside this method, so one event loop cannot hand the
        same key to two workers by accident.
        """
        now = time.monotonic()
        total = len(self._keys)
        for offset in range(total):
            index = (self._next + offset) % total
            key = self._keys[index]
            if key.cooldown_until <= now:
                self._next = (index + 1) % total
                return index, key.value
        return None

    def cool_down(self, index: int, seconds: float, reason: str = "") -> None:
        """Stop using one key for a while (at least one second)."""
        if not 0 <= index < len(self._keys):
            return
        key = self._keys[index]
        key.cooldown_until = max(key.cooldown_until, time.monotonic() + max(1.0, seconds))
        key.reason = reason[:200]


def provider_detail(response: httpx.Response) -> str:
    """The provider's own explanation for a failed request."""
    try:
        payload = response.json()
    except Exception:
        return response.text.strip()[:400]
    error = payload.get("error") if isinstance(payload, dict) else None
    if isinstance(error, dict):
        return str(error.get("message") or error)[:600]
    if error:
        return str(error)[:600]
    return response.text.strip()[:400]


def is_daily_limit(detail: str) -> bool:
    lowered = detail.lower()
    return any(
        marker in lowered
        for marker in ("per day", "tokens per day", "tpd", "daily limit", "daily quota")
    )


_TRY_AGAIN = re.compile(r"try again in\s+(?:(\d+)\s*m)?\s*([\d.]+)\s*s", re.IGNORECASE)


def retry_after_seconds(
    response: httpx.Response | None,
    detail: str = "",
    attempt: int = 0,
) -> float:
    """How long the provider asked us to wait, in seconds."""
    if response is not None:
        header = response.headers.get("retry-after")
        if header:
            try:
                return max(1.0, float(header))
            except ValueError:
                pass
    match = _TRY_AGAIN.search(detail)
    if match:
        minutes = float(match.group(1) or 0)
        return max(1.0, minutes * 60 + float(match.group(2)))
    return min(60.0, (2**attempt) + random.uniform(0, 1.5))


def exhausted_message(pool: KeyPool) -> str:
    waits = "; ".join(pool.cooling) or "no key is available"
    return (
        f"All {len(pool)} Groq API key(s) are at their limit right now ({waits}). "
        "Add more keys to GROQ_API_KEYS in .env (comma-separated), or upload again "
        "after that time."
    )


_POOL: KeyPool | None = None
_POOL_KEYS: tuple[str, ...] = ()


def get_key_pool(settings: Settings) -> KeyPool:
    """One pool per process, rebuilt only when the configured keys change."""
    global _POOL, _POOL_KEYS
    keys = tuple(settings.api_keys)
    if _POOL is None or keys != _POOL_KEYS:
        _POOL = KeyPool(list(keys))
        _POOL_KEYS = keys
    return _POOL
