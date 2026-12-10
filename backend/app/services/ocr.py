"""OCR for PDF pages that are images (scanned documents).

Engines are tried in order, first available wins:

1. ``rapidocr-onnxruntime`` - pure pip install, bundles its own models, works
   on Windows without Tesseract or Poppler.
2. ``pytesseract`` - needs the ``tesseract`` binary on PATH.

Pages are rasterised with ``pypdfium2`` (already installed as a dependency of
pdfplumber), so no Ghostscript/Poppler binary is required either.

The module is import-safe: if no engine is installed, ``available()`` returns
an empty string and the caller records a clear note instead of crashing.
"""

from __future__ import annotations

import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

_engine: Any = None
_engine_name: str = ""
_engine_loaded = False
_engine_lock = threading.Lock()


def _load_engine() -> str:
    """Import the first OCR engine that works. Cached after the first call."""
    global _engine, _engine_name, _engine_loaded

    with _engine_lock:
        if _engine_loaded:
            return _engine_name

        try:
            from rapidocr_onnxruntime import RapidOCR

            _engine = RapidOCR()
            _engine_name = "rapidocr"
            print("[ocr] using rapidocr-onnxruntime", flush=True)
        except Exception as exc:
            print(f"[ocr] rapidocr unavailable ({exc})", flush=True)
            try:
                import pytesseract

                pytesseract.get_tesseract_version()
                _engine = pytesseract
                _engine_name = "tesseract"
                print("[ocr] using pytesseract", flush=True)
            except Exception as inner:
                print(
                    f"[ocr] no OCR engine available ({inner}). "
                    "Install rapidocr-onnxruntime or the tesseract binary.",
                    flush=True,
                )
                _engine = None
                _engine_name = ""

        _engine_loaded = True
        return _engine_name


def available() -> str:
    """Name of the OCR engine in use, or '' when none is installed."""
    return _load_engine()


def _render_pages(source: Path | bytes, page_numbers: list[int], dpi: int) -> Iterator[tuple[int, Any]]:
    import pypdfium2

    pdf = pypdfium2.PdfDocument(str(source) if isinstance(source, Path) else source)
    try:
        scale = max(1.0, dpi / 72)
        for number in page_numbers:
            page = pdf[number]
            bitmap = page.render(scale=scale)
            image = bitmap.to_pil().convert("RGB")
            yield number, image
    finally:
        pdf.close()


def _read_image(engine: str, image: Any) -> str:
    if engine == "rapidocr":
        import numpy as np

        result, _ = _engine(np.array(image))
        if not result:
            return ""
        # Each line is [box, text, confidence].
        return "\n".join(str(line[1]).strip() for line in result if len(line) > 1).strip()

    return str(_engine.image_to_string(image)).strip()


def ocr_pdf_pages(
    source: Path | bytes,
    page_numbers: list[int],
    dpi: int = 200,
    on_page: Any = None,
) -> dict[int, str]:
    """OCR the given 0-based page numbers. Returns {page_index: text}.

    A page that fails is logged and left out; it is never silently replaced by
    an empty string without a trace in the log.
    """
    engine = _load_engine()
    if not engine or not page_numbers:
        return {}

    texts: dict[int, str] = {}
    for number, image in _render_pages(source, page_numbers, dpi):
        try:
            text = _read_image(engine, image)
        except Exception as exc:
            print(f"[ocr] page {number + 1} failed: {exc}", flush=True)
            continue
        if text:
            texts[number] = text
        if on_page is not None:
            on_page(number + 1)
    return texts
