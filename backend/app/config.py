import re
import secrets
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"
_EPHEMERAL_AUTH_SECRET = secrets.token_hex(32)
_WARNED_EPHEMERAL_SECRET = False


class Settings(BaseSettings):
    app_name: str = "Graph Mentor"
    environment: str = "development"
    backend_host: str = "127.0.0.1"
    backend_port: int = 8000
    frontend_origin: str = "http://localhost:3000"

    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://localhost:3000/api/auth/callback"
    auth_secret: str = ""
    auth_session_ttl_seconds: int = 604800
    auth_cookie_name: str = "gm_session"

    qdrant_url: str = ""
    qdrant_api_key: str = ""
    qdrant_collection: str = "finsk_nodes"

    groq_api_key: str = ""
    # More keys, comma-separated. They are used in order and the app moves to
    # the next one when a key reaches its per-minute or per-day limit.
    groq_api_keys: str = ""
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_model: str = "openai/gpt-oss-20b"

    # Retrieved nodes per question, before connected neighbours are added.
    retrieval_limit: int = 12
    # One-hop expansion: entities connected to the retrieved nodes.
    retrieval_neighbours: int = 8
    graph_node_limit: int = 200

    # Large documents: the upload is stored, then extracted as a background job.
    max_upload_mb: int = 200
    # Small enough that a chunk is one topic, overlapping enough that an entity
    # split across a boundary still appears whole in one of the two chunks.
    extraction_chunk_chars: int = 1400
    extraction_chunk_overlap: int = 200
    # Sections sent to the model at the same time. Lower this if Groq rate-limits.
    extraction_concurrency: int = 4
    # Extra attempts for a section that errored, after the HTTP retries.
    chunk_retries: int = 3
    # Attempts at getting valid JSON back from the model for one section.
    extraction_json_retries: int = 3
    # 0 = process every chunk (no truncation).
    max_extraction_chunks: int = 0
    extraction_retries: int = 8
    # Roomy enough that a dense page can return every entity; 413 responses
    # and model complaints halve it automatically, so this is safe to keep high.
    extraction_max_tokens: int = 8192
    extraction_reasoning_effort: str = "low"

    # Local BM25 batches, and Qdrant write batches per request.
    embed_batch_size: int = 64
    upsert_batch_size: int = 512

    # OCR fallback for PDFs whose pages are images.
    ocr_enabled: bool = True
    ocr_dpi: int = 200

    # Reuse an existing graph when the exact same file is uploaded again.
    hash_cache_enabled: bool = True

    model_config = SettingsConfigDict(
        env_file=ROOT_ENV,
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def api_keys(self) -> list[str]:
        """Every configured key: GROQ_API_KEY first, then GROQ_API_KEYS."""
        raw = ",".join(part for part in (self.groq_api_key, self.groq_api_keys) if part)
        keys: list[str] = []
        for part in re.split(r"[\s,;]+", raw):
            if part and part not in keys:
                keys.append(part)
        return keys

    @property
    def max_upload_bytes(self) -> int:
        return max(1, int(self.max_upload_mb)) * 1024 * 1024

    @property
    def chunk_overlap(self) -> int:
        overlap = max(0, int(self.extraction_chunk_overlap))
        return min(overlap, max(0, int(self.extraction_chunk_chars) // 3))

    @property
    def oauth_configured(self) -> bool:
        return bool(self.google_client_id.strip() and self.google_client_secret.strip())

    @property
    def resolved_auth_secret(self) -> str:
        global _WARNED_EPHEMERAL_SECRET
        secret = self.auth_secret.strip()
        if secret:
            return secret
        if not _WARNED_EPHEMERAL_SECRET:
            _WARNED_EPHEMERAL_SECRET = True
            print(
                "[auth] WARNING: AUTH_SECRET is not set in .env; using an ephemeral secret "
                "(sessions will reset on backend restart).",
                flush=True,
            )
        return _EPHEMERAL_AUTH_SECRET


@lru_cache
def get_settings() -> Settings:
    return Settings()
