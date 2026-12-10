"""Turn an uploaded PDF or CSV into knowledge-graph nodes.

Pipeline (each stage is timed and logged as ``[ingest] stage=<name>``):

    parse -> (pdfplumber fallback) -> (OCR fallback) -> chunk -> extract -> normalise

Nothing is truncated or skipped silently: every chunk is attempted, a failed
chunk is retried with exponential backoff, and the final chunk counters are
reported to the upload job.
"""

from __future__ import annotations

import asyncio
import io
import json
import os
import random
import re
import time
import unicodedata
from collections.abc import Callable
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path
from typing import Any

import httpx
import pandas as pd
from pypdf import PdfReader

from app.config import Settings, get_settings
from app.schemas import NodeInput, Relation
from app.services import ocr as ocr_service
from app.services.keypool import (
    exhausted_message,
    get_key_pool,
    is_daily_limit,
    provider_detail,
    retry_after_seconds,
)

EXTRACTION_SYSTEM_PROMPT = (
    "You are a meticulous knowledge-graph extraction engine. Read the passage and extract EVERY "
    "named entity and EVERY relationship it states or directly implies. Do not summarise and do not "
    "skip entities because they look minor: a person, department, course, skill, company, job role, "
    "placement, project, technology, place, date, number or concept that is named is an entity.\n\n"
    "Return ONLY a JSON array (no markdown fences, no commentary, no trailing commas). "
    "The first character must be '[' and the last must be ']'.\n\n"
    "Each element MUST have exactly these fields:\n"
    '  {"key": "unique-kebab-case-slug",\n'
    '   "label": "Full Name As Written",\n'
    '   "type": "student|faculty|course|skill|company|job|placement|department|project|concept",\n'
    '   "text": "1-3 factual sentences about this entity, using only facts from the passage",\n'
    '   "relations": [{"target": "other-entity-key", "type": "snake_case_relationship"}]}\n\n'
    "Rules:\n"
    "1. key: lowercase kebab-case built from the FULL name, including middle names and initials "
    "(e.g. 'hassan-ali', 'dr-hassan-ali-khan', 'cs-101', 'machine-learning'). One entity = one key.\n"
    "2. label: the complete human name/title exactly as written, never an abbreviation only.\n"
    "3. type: pick the most specific listed type. Use 'concept' for topics, technologies and "
    "anything that is not one of the other types.\n"
    "4. text: at most two short sentences (about 40 words) with the most useful facts (role, "
    "CGPA/marks, company, year, key skills). Do not repeat a fact that a relation already "
    "states. Merge all mentions of the same entity into one object.\n"
    "5. relations: list every relationship you can support from the passage, in both directions "
    "where natural (e.g. faculty->course 'teaches', course->faculty 'taught_by'). target MUST be the "
    "exact key of another entity in your array. Never invent an entity that the passage does not "
    "mention.\n"
    "6. Use consistent relationship names: teaches, taught_by, enrolled_in, has_skill, works_at, "
    "placed_at, requires, part_of, offered_by, member_of, located_in, related_to.\n"
    "7. Keep names in their original language/script in label; keys are ASCII slugs.\n"
    "8. Extract every entity the passage mentions, even if it appears only once.\n"
    "9. Return [] only if the passage truly contains no named entity.\n"
    "10. Fields of study and academic branches (Computer Science, Information Technology, "
    "Mechanical Engineering, ...) are 'department' entities even when the word 'department' is "
    "not used; add the branch whenever a student studies one.\n"
    "11. Job titles (Data Analyst, Cloud Engineer) are 'job' entities; tools, languages and "
    "frameworks (Python, Docker, TensorFlow) are 'skill' entities.\n"
    "12. The array must be complete and valid JSON. Escape quotes and newlines inside strings."
)

# A page with less text than this is treated as image-only and sent to OCR.
MIN_CHARS_PER_PAGE = 40
# Repeated mentions of one entity are merged, but its summary must stay a summary.
MAX_NODE_TEXT = 2000
MAX_LABEL_CHARS = 200
RETRY_STATUS = {408, 409, 413, 425, 429, 500, 502, 503, 504}

ALLOWED_TYPES = {
    "student",
    "faculty",
    "course",
    "skill",
    "company",
    "job",
    "placement",
    "department",
    "project",
    "concept",
}

_TYPE_ALIASES = {
    "person": "student",
    "people": "student",
    "student": "student",
    "alumni": "student",
    "faculty": "faculty",
    "professor": "faculty",
    "teacher": "faculty",
    "instructor": "faculty",
    "course": "course",
    "subject": "course",
    "class": "course",
    "curriculum": "course",
    "skill": "skill",
    "ability": "skill",
    "competency": "skill",
    "certification": "skill",
    "company": "company",
    "organization": "company",
    "organisation": "company",
    "employer": "company",
    "firm": "company",
    "job": "job",
    "role": "job",
    "position": "job",
    "designation": "job",
    "placement": "placement",
    "offer": "placement",
    "department": "department",
    "branch": "department",
    "project": "project",
    "concept": "concept",
    "topic": "concept",
    "technology": "concept",
    "tool": "concept",
    "framework": "concept",
    "location": "concept",
    "place": "concept",
    "event": "concept",
    "publication": "concept",
    "paper": "concept",
}

_HONORIFICS = re.compile(
    r"^(?:dr|mr|mrs|ms|miss|prof|professor|sir|madam|shri|smt)\.?\s+", re.IGNORECASE
)

ProgressCallback = Callable[[int, int], None]
NoteCallback = Callable[[str], None]


class _RateGate:
    """One cooldown shared by every extraction worker.

    Groq's limits are per minute for the whole key, so when one section is told to
    slow down, the others must wait too instead of burning their own retries.
    """

    def __init__(self) -> None:
        self._until = 0.0
        self._lock = asyncio.Lock()

    async def wait(self) -> None:
        while True:
            async with self._lock:
                delay = self._until - time.monotonic()
            if delay <= 0:
                return
            await asyncio.sleep(min(delay, 2.0))

    async def pause(self, seconds: float) -> None:
        async with self._lock:
            self._until = max(self._until, time.monotonic() + seconds)


_GATE = _RateGate()

# Set for the rest of an upload after a 429: the key's TPM budget cannot
# support several dense extraction calls at once, so run them one at a time.
_THROTTLED = False


class ExtractionQuotaExceeded(RuntimeError):
    """The key's daily token quota is used up; retrying now cannot help."""


class _ConcurrencyGate:
    """Semaphore whose limit can drop while work is already queued."""

    def __init__(self) -> None:
        self._active = 0
        self._condition = asyncio.Condition()

    @asynccontextmanager
    async def slot(self, limit: int):
        async with self._condition:
            while self._active >= max(1, limit):
                await self._condition.wait()
            self._active += 1
        try:
            yield
        finally:
            async with self._condition:
                self._active -= 1
                self._condition.notify_all()


_SLOTS = _ConcurrencyGate()


class IngestReport:
    """What happened while reading a file, so the API can explain a big upload."""

    def __init__(self) -> None:
        self.nodes: list[NodeInput] = []
        self.pages: int = 0
        self.characters: int = 0
        self.chunks_total: int = 0
        self.chunks_processed: int = 0
        self.failed_chunks: int = 0
        self.chunks_retried: int = 0
        self.ocr_pages: int = 0
        self.truncated: bool = False
        self.notes: list[str] = []
        self.timings: dict[str, float] = {}
        self.counters: dict[str, int] = {}


# ---------------------------------------------------------------- timings / logging


class _Stage:
    """Times one pipeline stage and logs it once it finishes."""

    def __init__(self, timings: dict[str, float], name: str, log: Callable[[str], None]) -> None:
        self._timings = timings
        self._name = name
        self._log = log

    def __enter__(self) -> "_Stage":
        self._start = time.perf_counter()
        return self

    def __exit__(self, *exc_info: Any) -> None:
        elapsed = time.perf_counter() - self._start
        self._timings[self._name] = round(self._timings.get(self._name, 0.0) + elapsed, 3)
        print(f"[ingest] stage={self._name} {elapsed:.2f}s", flush=True)


def _logger(on_note: NoteCallback | None) -> Callable[[str], None]:
    def log(message: str) -> None:
        print(f"[ingest] {message}", flush=True)
        if on_note is not None:
            on_note(message)

    return log


# ---------------------------------------------------------------- reading files


@contextmanager
def _source_stream(source: Any):
    """Open bytes, a path, or an existing binary stream for reading."""
    if isinstance(source, (bytes, bytearray)):
        yield io.BytesIO(bytes(source))
    elif isinstance(source, (str, Path)):
        with open(source, "rb") as handle:
            yield handle
    else:
        yield source


def _source_size(source: Any) -> int | None:
    if isinstance(source, (bytes, bytearray)):
        return len(source)
    if isinstance(source, (str, Path)):
        try:
            return os.path.getsize(source)
        except OSError:
            return None
    return None


def _openable(source: Any) -> Path | bytes:
    """A path or bytes that can be opened more than once (streams are read once)."""
    if isinstance(source, (str, Path)):
        return Path(source)
    if isinstance(source, (bytes, bytearray)):
        return bytes(source)
    return source.read()


def _extract_pdf_pages(source: Path | bytes) -> tuple[list[str], int, list[int]]:
    """pypdf text per page. Returns (pages, page_count, page numbers that failed)."""
    with _source_stream(source) as stream:
        try:
            reader = PdfReader(stream, strict=False)
            if getattr(reader, "is_encrypted", False):
                try:
                    reader.decrypt("")
                except Exception as exc:
                    print(f"[ingest] PDF is encrypted and could not be decrypted: {exc}", flush=True)
            page_count = len(reader.pages)
        except Exception as exc:
            raise ValueError(
                "Could not open this PDF. It may be damaged, password protected, or incomplete. "
                f"({exc})"
            ) from exc

        pages: list[str] = []
        failed: list[int] = []
        for page_idx, page in enumerate(reader.pages):
            try:
                pages.append(page.extract_text() or "")
            except Exception as exc:
                # Log it: a page that cannot be read is exactly how text goes missing.
                print(
                    f"[ingest] pypdf could not read page {page_idx + 1}: {exc}",
                    flush=True,
                )
                pages.append("")
                failed.append(page_idx + 1)

    return pages, page_count, failed


def extract_text_from_pdf(source: Any) -> str:
    text, _, _ = _extract_pdf_pages(_openable(source))
    return _clean_up_pdf_text("\n\n".join(text))


def extract_text_from_csv(source: Any) -> str:
    with _source_stream(source) as stream:
        df = pd.read_csv(stream)

    lines: list[str] = []
    columns = [str(c).strip() for c in df.columns]
    lines.append(f"Columns: {', '.join(columns)}")
    lines.append(f"Rows: {len(df)}")

    # Every row is read: dropping the tail of a file silently loses entities.
    for record_number, values in enumerate(df.itertuples(index=False, name=None), start=1):
        row_parts = [
            f"{col}: {val}"
            for col, val in zip(columns, values)
            if pd.notna(val) and str(val).strip()
        ]
        if row_parts:
            lines.append(f"Record {record_number}: {', '.join(row_parts)}")

    return "\n".join(lines)


def _pdfplumber_pages(source: Path | bytes) -> list[str]:
    """Backup extractor for pages whose text layer pypdf cannot read."""
    try:
        import pdfplumber
    except ImportError as exc:
        print(f"[ingest] pdfplumber is not installed: {exc}", flush=True)
        return []

    try:
        with _source_stream(source) as stream:
            pages: list[str] = []
            with pdfplumber.open(stream) as pdf:
                for page_idx, page in enumerate(pdf.pages):
                    try:
                        pages.append(page.extract_text() or "")
                    except Exception as exc:
                        print(
                            f"[ingest] pdfplumber could not read page {page_idx + 1}: {exc}",
                            flush=True,
                        )
                        pages.append("")
            return pages
    except Exception as exc:
        print(f"[ingest] pdfplumber could not open the PDF: {exc}", flush=True)
        return []


def _pdf_document_text(
    source: Any,
    settings: Settings,
    timings: dict[str, float],
    on_note: NoteCallback | None = None,
) -> tuple[str, int, list[str], int]:
    """Readable text for a PDF, falling back to pdfplumber and then OCR per page."""
    log = _logger(on_note)
    reference = _openable(source)

    with _Stage(timings, "pdf_pypdf", log):
        raw_pages, page_count, failed_pages = _extract_pdf_pages(reference)

    notes: list[str] = []
    if failed_pages:
        notes.append(
            f"pypdf could not read page(s) {', '.join(str(p) for p in failed_pages[:10])}"
        )

    texts = [_clean_up_pdf_text(text) for text in raw_pages]

    thin = [index for index, text in enumerate(texts) if len(text) < MIN_CHARS_PER_PAGE]
    if thin:
        with _Stage(timings, "pdf_pdfplumber", log):
            fallback = _pdfplumber_pages(reference)
        recovered = 0
        for index in thin:
            candidate = _clean_up_pdf_text(fallback[index]) if index < len(fallback) else ""
            if len(candidate) > len(texts[index]):
                texts[index] = candidate
                recovered += 1
        if recovered:
            notes.append(f"the pdfplumber fallback recovered text on {recovered} page(s)")

    ocr_pages = 0
    image_only = [index for index, text in enumerate(texts) if len(text) < MIN_CHARS_PER_PAGE]
    if image_only and settings.ocr_enabled:
        engine = ocr_service.available()
        if not engine:
            notes.append(
                "some pages have no text layer and no OCR engine is installed "
                "(pip install rapidocr-onnxruntime), so their content was not read"
            )
            log(f"{len(image_only)} page(s) have no text layer and OCR is unavailable")
        else:
            log(f"running OCR ({engine}) on {len(image_only)} image-only page(s)...")
            with _Stage(timings, "pdf_ocr", log):
                recovered_text = ocr_service.ocr_pdf_pages(
                    reference,
                    image_only,
                    settings.ocr_dpi,
                    on_page=lambda number: print(f"[ingest] OCR page {number}", flush=True),
                )
            for index, text in recovered_text.items():
                cleaned = _clean_up_pdf_text(text)
                if len(cleaned) > len(texts[index]):
                    texts[index] = cleaned
                    ocr_pages += 1
            notes.append(
                f"OCR ({engine}) read {ocr_pages} of {len(image_only)} image-only page(s)"
            )
            log(f"OCR recovered text on {ocr_pages}/{len(image_only)} pages")

    parts: list[str] = []
    for index, text in enumerate(texts):
        if text.strip():
            parts.append(f"--- Page {index + 1} ---\n{text.strip()}")

    pages_with_text = sum(1 for text in texts if len(text.strip()) >= MIN_CHARS_PER_PAGE)
    notes.insert(0, f"read {page_count} pages ({pages_with_text} with text, {ocr_pages} via OCR)")

    text = "\n\n".join(parts)
    if not text.strip():
        # Any recovered text is processed, however short; only a document with
        # nothing at all is an error. Never reject content just because it is small.
        if page_count:
            raise ValueError(
                f"No text could be read from any of the {page_count} page(s) "
                f"({pages_with_text} with a text layer). This looks like a scanned or "
                "image-only PDF, and OCR could not recover it. Install an OCR engine "
                "(pip install rapidocr-onnxruntime) and upload again, or upload the original "
                "PDF / a CSV export."
            )
        raise ValueError(
            "No readable text was found in this PDF, so no nodes could be created. "
            "If the file was compressed into images, re-upload the original PDF."
        )

    return text, page_count, notes, ocr_pages


# ---------------------------------------------------------------- chunking


def _split_sentences(paragraph: str, max_size: int) -> list[str]:
    """Split a paragraph into sentence-sized segments.

    Segments stay small on purpose: the chunk builder can only move a whole
    segment into the next chunk's overlap, so packing a paragraph into one
    max-size piece would make overlap impossible.
    """
    sentences = [
        sentence.strip()
        for sentence in re.split(r"(?<=[.!?])\s+|\n+", paragraph)
        if sentence.strip()
    ]
    pieces: list[str] = []
    for sentence in sentences:
        if len(sentence) <= max_size:
            pieces.append(sentence)
            continue
        for start in range(0, len(sentence), max_size):
            pieces.append(sentence[start : start + max_size].strip())
    return [piece for piece in pieces if piece]


def _chunk_text(
    text: str,
    max_chunk_size: int = 1400,
    overlap: int = 200,
) -> list[str]:
    """Pack sentences into overlapping chunks.

    A chunk ends on a sentence boundary and the next chunk starts with the tail
    of the previous one, so an entity cut at a boundary is still seen whole in
    one of the two chunks.
    """
    max_chunk_size = max(400, int(max_chunk_size))
    overlap = max(0, min(int(overlap), max_chunk_size // 3))
    separator = "\n"
    separator_len = len(separator)

    pieces: list[str] = []
    for paragraph in text.split("\n\n"):
        paragraph = paragraph.strip()
        if not paragraph:
            continue
        pieces.extend(_split_sentences(paragraph, max_chunk_size))

    chunks: list[str] = []
    current: list[str] = []
    current_len = 0

    for piece in pieces:
        if current and current_len + len(piece) + separator_len > max_chunk_size:
            chunks.append(separator.join(current))

            carry: list[str] = []
            carry_len = 0
            if overlap:
                for previous in reversed(current):
                    addition = len(previous) + separator_len
                    if carry_len + addition > overlap:
                        break
                    carry.insert(0, previous)
                    carry_len += addition

            if carry and carry_len + len(piece) + separator_len > max_chunk_size:
                carry = []
                carry_len = 0
            current = carry
            current_len = carry_len

        current.append(piece)
        current_len += len(piece) + separator_len

    if current:
        chunks.append(separator.join(current))

    ordered = list(dict.fromkeys(chunk for chunk in chunks if chunk.strip()))
    return ordered or ([text.strip()] if text.strip() else [])


# ---------------------------------------------------------------- normalising entities


def _ascii(text: str) -> str:
    return unicodedata.normalize("NFKD", str(text)).encode("ascii", "ignore").decode()


def _slug(value: str) -> str:
    text = _ascii(value).lower().replace("&", " and ")
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")


def _identity(label: str) -> str:
    """Merge key: case, accents, punctuation and honorifics do not matter."""
    text = _ascii(label).lower().replace("&", " and ")
    text = re.sub(r"[^a-z0-9]+", " ", text).strip()
    text = _HONORIFICS.sub("", text)
    return re.sub(r"\s+", " ", text)


def _normalise_type(value: str) -> str:
    raw = _slug(value).replace("-", "_")
    if raw in _TYPE_ALIASES:
        return _TYPE_ALIASES[raw]
    return raw if raw in ALLOWED_TYPES else "concept"


def _clean_label(value: str, fallback: str) -> str:
    label = re.sub(r"\s+", " ", str(value or "")).strip(" \t\r\n,;:.-")
    if not label:
        label = fallback.replace("-", " ").replace("_", " ").strip().title()
    return label[:MAX_LABEL_CHARS]


def _normalise_relation_type(value: str) -> str:
    rel = _slug(value).replace("-", "_")
    return rel or "related_to"


def _nodes_from_payload(raw_nodes: list) -> list[NodeInput]:
    nodes: list[NodeInput] = []
    for item in raw_nodes:
        if not isinstance(item, dict):
            continue

        label_hint = str(item.get("label") or "").strip()
        key = _slug(item.get("key") or label_hint)
        if not key:
            continue
        label = _clean_label(label_hint, key)
        node_type = _normalise_type(str(item.get("type") or "concept"))
        text = str(item.get("text") or "").strip()
        if not text:
            text = f"{label} is a {node_type} mentioned in this document."
        text = text[:MAX_NODE_TEXT]

        raw_relations = item.get("relations", [])
        relations: list[Relation] = []
        if isinstance(raw_relations, list):
            for relation in raw_relations:
                if isinstance(relation, dict) and relation.get("target"):
                    target_key = _slug(str(relation["target"]))
                    if target_key and target_key != key:
                        relations.append(
                            Relation(
                                target=target_key,
                                type=_normalise_relation_type(str(relation.get("type") or "")),
                            )
                        )

        nodes.append(
            NodeInput(key=key, label=label, type=node_type, text=text, relations=relations)
        )
    return nodes


def _label_score(label: str) -> tuple[int, int, int]:
    words = label.split()
    capitalised = sum(1 for word in words if word[:1].isupper())
    return (capitalised, len(words), len(label))


def _merge_node(
    nodes_by_key: dict[str, NodeInput],
    aliases: dict[str, str],
    node: NodeInput,
) -> None:
    """Merge an extracted entity into the canonical node for the same real entity."""
    identity = _identity(node.label) or node.key.replace("-", " ")
    canonical = aliases.get(identity)
    if canonical is None and node.key in nodes_by_key:
        canonical = node.key
    if canonical is None:
        canonical = node.key
        nodes_by_key[canonical] = node
        aliases[identity] = canonical
        aliases.setdefault(_identity(canonical.replace("-", " ")), canonical)
        return

    existing = nodes_by_key[canonical]
    aliases[identity] = canonical
    aliases.setdefault(_identity(node.key.replace("-", " ")), canonical)

    if existing.type in ("concept", "") and node.type not in ("concept", ""):
        existing.type = node.type
    if _label_score(node.label) > _label_score(existing.label):
        existing.label = node.label

    if node.text and node.text.casefold() not in existing.text.casefold():
        combined = f"{existing.text} {node.text}".strip()
        existing.text = combined[:MAX_NODE_TEXT]

    seen = {(relation.target, relation.type) for relation in existing.relations}
    for relation in node.relations:
        signature = (relation.target, relation.type)
        if signature not in seen:
            existing.relations.append(relation)
            seen.add(signature)


def _finalise_nodes(
    nodes_by_key: dict[str, NodeInput],
    aliases: dict[str, str],
    report: IngestReport,
    log: Callable[[str], None],
) -> list[NodeInput]:
    """Point every relation at its canonical node, dedupe, and add missing targets."""
    canonical_by_key: dict[str, str] = {}
    for key, node in nodes_by_key.items():
        canonical_by_key[key] = aliases.get(_identity(node.label), key)

    # Drop keys that were aliased onto another node.
    for key in list(nodes_by_key):
        target = canonical_by_key.get(key, key)
        if target != key and target in nodes_by_key:
            _merge_node(nodes_by_key, aliases, nodes_by_key.pop(key))
            canonical_by_key.pop(key, None)

    remapped_relations = 0
    seen_relations: set[tuple[str, str, str]] = set()
    for key, node in nodes_by_key.items():
        cleaned: list[Relation] = []
        for relation in node.relations:
            target = aliases.get(_identity(relation.target.replace("-", " ")), relation.target)
            if target == key:
                continue
            signature = (key, target, relation.type)
            if signature in seen_relations:
                continue
            seen_relations.add(signature)
            cleaned.append(Relation(target=target, type=relation.type))
            if target != relation.target:
                remapped_relations += 1
        node.relations = cleaned

    # A relation that points at an entity the model mentioned but never described
    # still needs a node, otherwise the edge (and the entity) is invisible to search.
    stubs = 0
    known = set(nodes_by_key)
    for node in list(nodes_by_key.values()):
        for relation in node.relations:
            if relation.target in known or len(relation.target) < 3:
                continue
            label = _clean_label(relation.target.replace("-", " "), relation.target)
            nodes_by_key[relation.target] = NodeInput(
                key=relation.target,
                label=label,
                type="concept",
                text=f"{label} is referenced in this document as a related entity.",
                relations=[],
            )
            known.add(relation.target)
            stubs += 1

    report.counters["relation_targets_remapped"] = remapped_relations
    report.counters["relation_targets_without_description"] = stubs
    if stubs:
        log(f"created {stubs} node(s) for relation targets the model did not describe")

    return list(nodes_by_key.values())


# ---------------------------------------------------------------- LLM extraction


def _salvage_array(text: str) -> str | None:
    """Close a JSON array that was cut off mid-object, keeping whole objects.

    Tracks string/escape state and brace depth, so a truncated object with
    nested ``relations`` arrays does not make every earlier object unusable.
    """
    start = text.find("[")
    if start < 0:
        return None

    depth = 0
    in_string = False
    escaped = False
    last_complete = None

    for index in range(start, len(text)):
        char = text[index]
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            in_string = True
        elif char in "[{":
            depth += 1
        elif char in "]}":
            depth -= 1
            if depth == 1 and char == "}":
                last_complete = index
            elif depth == 0:
                return text[start : index + 1]

    if last_complete is None:
        return None
    return text[start : last_complete + 1] + "]"


def _parse_json_response(raw: str) -> tuple[list[dict], bool]:
    """Return parsed nodes and whether the model produced JSON at all."""
    cleaned = raw.strip()
    if cleaned.startswith("```json"):
        cleaned = cleaned[7:]
    elif cleaned.startswith("```"):
        cleaned = cleaned[3:]
    if cleaned.endswith("```"):
        cleaned = cleaned[:-3]
    cleaned = cleaned.strip()
    if not cleaned:
        return [], False

    try:
        data = json.loads(cleaned)
        if isinstance(data, list):
            return data, True
        if isinstance(data, dict):
            for value in data.values():
                if isinstance(value, list):
                    return value, True
            return [data], True
    except json.JSONDecodeError:
        pass

    match = re.search(r"\[[\s\S]*\]", cleaned)
    if match:
        try:
            data = json.loads(match.group(0))
            if isinstance(data, list):
                return data, True
        except json.JSONDecodeError:
            pass

    if re.fullmatch(r"\[\s*\]", cleaned):
        return [], True

    # The model often hits the token cap mid-array. Keep every object that closed,
    # including objects that contain nested relation arrays.
    candidate = _salvage_array(cleaned)
    if candidate:
        try:
            data = json.loads(candidate)
            if isinstance(data, list):
                return data, True
        except json.JSONDecodeError:
            pass

    return [], False


def _clean_json_response(raw: str) -> list[dict]:
    nodes, _ = _parse_json_response(raw)
    return nodes


async def _extract_once(
    chunk: str,
    settings: Settings,
    previous_reply: str | None = None,
) -> tuple[list[NodeInput], bool, str, str]:
    """One Groq call. Returns (nodes, parsed_ok, raw_reply, finish_reason)."""
    messages: list[dict[str, str]] = [
        {"role": "system", "content": EXTRACTION_SYSTEM_PROMPT},
        {
            "role": "user",
            "content": (
                "Extract every entity and every relationship from this passage. "
                "Return the complete JSON array only.\n\n"
                f"<passage>\n{chunk}\n</passage>"
            ),
        },
    ]
    if previous_reply:
        messages.append({"role": "assistant", "content": previous_reply[:6000]})
        messages.append(
            {
                "role": "user",
                "content": (
                    "That reply was not valid JSON. Return the corrected extraction now as a "
                    "single valid JSON array, with no prose and no markdown fences."
                ),
            }
        )

    payload: dict[str, Any] = {
        "model": settings.groq_model,
        "temperature": 0,
        "top_p": 1,
        # This model spends its token budget on hidden reasoning. Low effort leaves
        # room for the JSON; the prompt still asks for every entity.
        "reasoning_effort": settings.extraction_reasoning_effort,
        "max_completion_tokens": max(1000, int(settings.extraction_max_tokens)),
        "messages": messages,
    }

    async with httpx.AsyncClient(timeout=180) as client:
        body = await _post_chat(client, settings, payload)
        choice = (body.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        raw = (message.get("content") or "").strip()
        if not raw:
            # Some models put the JSON in the hidden reasoning channel and leave content empty.
            raw = (message.get("reasoning") or message.get("reasoning_content") or "").strip()
        finish_reason = str(choice.get("finish_reason") or "")

    raw_nodes, parsed = _parse_json_response(raw)
    return _nodes_from_payload(raw_nodes), parsed, raw, finish_reason


async def extract_entities_from_chunk(
    chunk: str,
    settings: Settings | None = None,
) -> list[NodeInput]:
    """Extract one chunk, retrying until the model returns valid JSON."""
    settings = settings or get_settings()
    if not chunk.strip():
        return []

    attempts = max(1, int(settings.extraction_json_retries))
    previous_reply: str | None = None

    for attempt in range(1, attempts + 1):
        nodes, parsed, raw, finish_reason = await _extract_once(chunk, settings, previous_reply)
        if parsed:
            if finish_reason == "length":
                print(
                    "[extract] the model hit its output limit; kept every complete object",
                    flush=True,
                )
            return nodes

        print(
            f"[extract] invalid JSON on attempt {attempt}/{attempts} "
            f"({len(raw)} chars received); asking for a correction",
            flush=True,
        )
        previous_reply = raw
        if attempt < attempts:
            await asyncio.sleep(min(8.0, 1.5 * attempt))

    raise ValueError(
        f"The model did not return valid JSON for a section after {attempts} attempts."
    )


def _retry_delay(response: httpx.Response | None, attempt: int) -> float:
    detail = provider_detail(response) if response is not None else ""
    return retry_after_seconds(response, detail, attempt)


def _failure_message(failures: list[Exception]) -> str:
    if any(isinstance(exc, ExtractionQuotaExceeded) for exc in failures):
        return str(next(exc for exc in failures if isinstance(exc, ExtractionQuotaExceeded)))
    limited = any(
        isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 429
        for exc in failures
    )
    last = failures[-1] if failures else None
    if limited:
        return (
            "Groq rate-limited the graph extraction and no section finished. Add another key "
            "to GROQ_API_KEYS in .env, or upload again after the time the provider reports. "
            f"({last})"
        )
    return f"AI entity extraction failed for every section of this file. ({last})"


async def _post_chat(
    client: httpx.AsyncClient,
    settings: Settings,
    payload: dict,
    max_attempts: int | None = None,
) -> dict:
    global _THROTTLED

    url = f"{settings.groq_base_url}/chat/completions"
    pool = get_key_pool(settings)
    if not pool:
        raise RuntimeError(
            "No Groq API key is set. Add GROQ_API_KEY (and optionally GROQ_API_KEYS) to .env."
        )
    # A key switch is not a failed attempt: allow one extra try per key.
    attempts = max(1, max_attempts or settings.extraction_retries) + len(pool) - 1
    current = dict(payload)
    last_error: Exception | None = None
    response: httpx.Response | None = None

    for attempt in range(attempts):
        picked = pool.pick()
        if picked is None:
            wait = pool.next_reset_in
            if wait > 90:
                raise ExtractionQuotaExceeded(exhausted_message(pool))
            print(f"[extract] every key is cooling down; waiting {wait:.0f}s", flush=True)
            await asyncio.sleep(min(wait + 0.5, 91))
            continue

        index, api_key = picked
        headers = {"Authorization": f"Bearer {api_key}"}
        await _GATE.wait()
        try:
            response = await client.post(url, headers=headers, json=current)
        except httpx.TransportError as exc:
            last_error = exc
            response = None
            if attempt + 1 >= attempts:
                break
            delay = _retry_delay(None, attempt)
            print(f"[extract] transport error ({exc}); retrying in {delay:.1f}s", flush=True)
            await asyncio.sleep(delay)
            continue

        if response.status_code in (401, 403):
            detail = provider_detail(response)
            pool.cool_down(index, 3600, detail)
            print(
                f"[extract] key {index + 1}/{len(pool)} was rejected; using the next key",
                flush=True,
            )
            if pool.available:
                continue
            raise RuntimeError(f"Groq rejected every API key. ({detail[:200]})")
        if response.status_code == 400:
            detail = provider_detail(response)
            lowered = detail.lower()
            if "reasoning_effort" in current and "reasoning_effort" in lowered:
                current.pop("reasoning_effort")
                continue
            if current.get("max_completion_tokens", 0) > 2000 and (
                "max_completion_tokens" in lowered or "max_tokens" in lowered
            ):
                current["max_completion_tokens"] = max(
                    2000, int(current["max_completion_tokens"]) // 2
                )
                print(
                    "[extract] the model rejected the output budget; retrying with "
                    f"max_completion_tokens={current['max_completion_tokens']}",
                    flush=True,
                )
                continue
        if response.status_code == 413 and current.get("max_completion_tokens", 0) > 2000:
            # The whole request (prompt + reserved output) is over the key's TPM
            # budget. Ask for less output instead of sleeping for a minute.
            current["max_completion_tokens"] = max(
                2000, int(current["max_completion_tokens"]) // 2
            )
            print(
                "[extract] HTTP 413: request over the token limit, retrying with "
                f"max_completion_tokens={current['max_completion_tokens']}",
                flush=True,
            )
            continue
        if response.status_code in RETRY_STATUS and attempt + 1 < attempts:
            if response.status_code == 429:
                detail = provider_detail(response)
                daily = is_daily_limit(detail)
                delay = retry_after_seconds(response, detail, attempt)
                pool.cool_down(index, delay, detail)
                if pool.available:
                    print(
                        f"[extract] key {index + 1}/{len(pool)} reached its "
                        f"{'daily' if daily else 'per-minute'} limit; switching to the next key",
                        flush=True,
                    )
                    continue
                wait = pool.next_reset_in
                if wait > 90:
                    raise ExtractionQuotaExceeded(exhausted_message(pool))
                print(
                    f"[extract] all {len(pool)} key(s) are at their limit; retrying in "
                    f"{wait:.0f}s",
                    flush=True,
                )
                if len(pool) == 1:
                    _THROTTLED = True
                    await _GATE.pause(wait)
                await asyncio.sleep(min(wait + 0.5, 91))
                continue
            delay = _retry_delay(response, attempt)
            print(
                f"[extract] HTTP {response.status_code}; retry {attempt + 1}/{attempts - 1} "
                f"in {delay:.1f}s",
                flush=True,
            )
            await asyncio.sleep(delay)
            continue

        response.raise_for_status()
        return response.json()

    if last_error is not None and response is None:
        raise last_error
    if response is None:
        raise RuntimeError("The AI provider did not answer the extraction request.")
    response.raise_for_status()
    return response.json()


async def _extract_chunks(
    chunks: list[str],
    settings: Settings,
    on_progress: ProgressCallback | None,
    log: Callable[[str], None],
) -> list[tuple[int, list[NodeInput], Exception | None, int]]:
    """Extract every chunk with bounded concurrency, retrying failed chunks."""
    if not chunks:
        return []

    attempts_per_chunk = max(1, int(settings.chunk_retries))
    total = len(chunks)
    done = 0
    lock = asyncio.Lock()

    async def run(index: int, chunk: str) -> tuple[int, list[NodeInput], Exception | None, int]:
        nonlocal done
        nodes: list[NodeInput] = []
        error: Exception | None = None
        attempts_used = 0

        for attempt in range(1, attempts_per_chunk + 1):
            attempts_used = attempt
            # Concurrency is re-read every attempt, so a 429 that switches the
            # upload to one-at-a-time also applies to the retries.
            limit = 1 if _THROTTLED else max(1, settings.extraction_concurrency)
            try:
                async with _SLOTS.slot(limit):
                    nodes = await extract_entities_from_chunk(chunk, settings)
                error = None
                break
            except ExtractionQuotaExceeded as exc:
                error = exc
                break
            except Exception as exc:
                error = exc
                if attempt >= attempts_per_chunk:
                    break
                delay = min(60.0, (2**attempt) + random.uniform(0, 1.0))
                log(
                    f"section {index + 1}/{total} failed ({type(exc).__name__}: "
                    f"{str(exc)[:140]}); retry {attempt}/{attempts_per_chunk - 1} "
                    f"in {delay:.1f}s"
                )
                await asyncio.sleep(delay)

        async with lock:
            done += 1
            if on_progress is not None:
                try:
                    on_progress(done, total)
                except Exception as exc:
                    print(f"[ingest] progress callback failed: {exc}", flush=True)

        return index, nodes, error, attempts_used

    gathered = await asyncio.gather(*(run(index, chunk) for index, chunk in enumerate(chunks)))
    gathered.sort(key=lambda item: item[0])
    return gathered


# ---------------------------------------------------------------- assembling the graph


async def process_upload(
    filename: str,
    source: Any,
    on_progress: ProgressCallback | None = None,
    settings: Settings | None = None,
    on_note: NoteCallback | None = None,
) -> IngestReport:
    """Turn a PDF or CSV (bytes, path or stream) into graph nodes."""
    settings = settings or get_settings()
    log = _logger(on_note)
    global _THROTTLED
    _THROTTLED = False
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    report = IngestReport()
    started = time.perf_counter()

    if ext == "pdf":
        with _Stage(report.timings, "parse", log):
            raw_text, pages, notes, ocr_pages = await asyncio.to_thread(
                _pdf_document_text, source, settings, report.timings, on_note
            )
        report.pages = pages
        report.notes.extend(notes)
        report.ocr_pages = ocr_pages
    elif ext == "csv":
        with _Stage(report.timings, "parse", log):
            raw_text = await asyncio.to_thread(extract_text_from_csv, source)
    else:
        raise ValueError(f"Unsupported file extension: .{ext}")

    if not raw_text.strip():
        raise ValueError("No readable text was found in this file, so no nodes could be created.")

    report.characters = len(raw_text)
    with _Stage(report.timings, "chunk", log):
        chunks = _chunk_text(
            raw_text,
            settings.extraction_chunk_chars,
            settings.chunk_overlap,
        )
    report.chunks_total = len(chunks)
    log(
        f"chunked {report.characters} characters into {report.chunks_total} sections "
        f"({settings.extraction_chunk_chars} chars, {settings.chunk_overlap} overlap)"
    )
    log(
        f"{len(get_key_pool(settings))} API key(s) configured; a key that reaches its "
        "limit is skipped automatically"
    )

    max_chunks = int(settings.max_extraction_chunks or 0)
    if max_chunks > 0 and len(chunks) > max_chunks:
        report.truncated = True
        report.notes.append(
            f"only the first {max_chunks} of {report.chunks_total} sections were processed "
            "(MAX_EXTRACTION_CHUNKS)"
        )
        log(f"WARNING: truncating {report.chunks_total} sections to {max_chunks}")
        chunks = chunks[:max_chunks]

    with _Stage(report.timings, "extract", log):
        results = await _extract_chunks(chunks, settings, on_progress, log)

    all_nodes_by_key: dict[str, NodeInput] = {}
    aliases: dict[str, str] = {}
    failures: list[tuple[int, Exception]] = []

    for index, nodes, error, attempts_used in results:
        report.chunks_retried += max(0, attempts_used - 1)
        if error is not None:
            failures.append((index, error))
            report.failed_chunks += 1
            log(
                f"section {index + 1}/{len(chunks)} failed permanently after "
                f"{attempts_used} attempt(s): {error}"
            )
            continue
        report.chunks_processed += 1
        for node in nodes:
            _merge_node(all_nodes_by_key, aliases, node)

    if not all_nodes_by_key and failures:
        raise RuntimeError(_failure_message([error for _, error in failures]))
    if failures:
        report.notes.append(
            f"{report.failed_chunks} of {len(chunks)} sections failed after retries "
            f"(first error: {failures[0][1]})"
        )

    with _Stage(report.timings, "normalise", log):
        report.nodes = _finalise_nodes(all_nodes_by_key, aliases, report, log)

    report.timings["total"] = round(time.perf_counter() - started, 3)
    log(
        f"chunks: {report.chunks_total} total, {report.chunks_processed} processed, "
        f"{report.failed_chunks} failed, {report.chunks_retried} retried"
    )
    log(
        f"timings: "
        + ", ".join(f"{name} {seconds:.2f}s" for name, seconds in report.timings.items())
        + f"; nodes {len(report.nodes)}"
    )
    return report


def _clean_up_pdf_text(text: str) -> str:
    """Clean PDF text without gluing the whole document into one line."""
    if not text.strip():
        return text

    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()
