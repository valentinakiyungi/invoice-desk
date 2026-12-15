"""Invoice extraction: Google Gemini first, built-in parser as a fallback.

* ``EXTRACTOR=auto`` (default): use Gemini when ``GEMINI_API_KEY`` is set and
  the model answers. If the key is missing, the quota is used up, or every
  model fails, text and PDF invoices are read by the built-in parser instead.
* ``EXTRACTOR=gemini``: Gemini only (errors are reported, no fallback).
* ``EXTRACTOR=rules``: built-in parser only (no data leaves the server).
"""
import os
import time

from pydantic import BaseModel, ValidationError

from rules import parse_invoice_text, pdf_text

MODELS = [os.getenv("GEMINI_MODEL", "gemini-3.8-flash")] + [
    m.strip()
    for m in os.getenv("GEMINI_FALLBACKS", "gemini-3.5-flash,gemini-3.1-flash-lite").split(",")
    if m.strip()
]
RETRIES = 3
BUSY = {429, 500, 502, 503, 504}

PROMPT = (
    "You extract data from an invoice. Return the invoice fields. Use dates in "
    "YYYY-MM-DD format, a 3-letter currency code (USD if not stated), and give "
    "unit as the price of ONE unit. Use only values visible in the document. "
    "Never invent or correct numbers: copy the document's own total even if it "
    "looks wrong. Use empty string or 0 for anything missing and list those "
    "field names in 'uncertain'."
)


class LineItemOut(BaseModel):
    desc: str
    qty: float
    unit: float


class InvoiceOut(BaseModel):
    """Schema the model must fill. Keep it free of extra fields."""

    vendor: str
    invoice_no: str
    date: str
    currency: str
    lines: list[LineItemOut]
    total: float
    uncertain: list[str]


class ExtractResult(InvoiceOut):
    """What /extract returns: the invoice plus how it was read."""

    engine: str = "gemini"  # "gemini" or "parser"
    notice: str = ""


class NeedsGemini(ValueError):
    """Raised for documents only Gemini can read (photos, scans)."""


def mode() -> str:
    m = os.getenv("EXTRACTOR", "auto").strip().lower()
    return m if m in {"auto", "gemini", "rules"} else "auto"


def gemini_configured() -> bool:
    return bool(os.getenv("GEMINI_API_KEY", "").strip()) and mode() != "rules"


def _is_pdf(filename: str, content_type: str) -> bool:
    return content_type == "application/pdf" or (filename or "").lower().endswith(".pdf")


def _plain_text(filename: str, content: bytes | None, content_type: str, text: str) -> str:
    """All the text the built-in parser can work with."""
    parts = []
    if content:
        if content_type.startswith("image/"):
            raise NeedsGemini(
                "Photos and scans can only be read by Gemini, which is not available right now. "
                "Paste the invoice text instead, or upload a PDF that contains text."
            )
        if _is_pdf(filename, content_type):
            extracted = pdf_text(content)
            if not extracted:
                raise NeedsGemini(
                    "This PDF has no text layer (it is a scan), so only Gemini can read it, and Gemini "
                    "is not available right now. Paste the invoice text instead."
                )
            parts.append(extracted)
        else:
            parts.append(content.decode("utf-8", errors="ignore"))
    if text.strip():
        parts.append(text)
    return "\n".join(parts).strip()


def _contents(filename: str, content: bytes | None, content_type: str, text: str):
    from google.genai import types

    parts: list = [PROMPT]
    if content:
        if content_type.startswith("image/"):
            parts.append(types.Part.from_bytes(data=content, mime_type=content_type))
        elif _is_pdf(filename, content_type):
            parts.append(types.Part.from_bytes(data=content, mime_type="application/pdf"))
        else:
            text = (content.decode("utf-8", errors="ignore") + "\n" + text).strip()
    if text.strip():
        parts.append("Invoice text:\n\n" + text)
    return parts


def extract_with_gemini(filename: str, content: bytes | None, content_type: str, text: str) -> InvoiceOut:
    from google import genai
    from google.genai import errors, types

    client = genai.Client()  # reads GEMINI_API_KEY from the environment
    contents = _contents(filename, content, content_type or "", text)
    last = "no response"

    for model in MODELS:
        for attempt in range(RETRIES):
            try:
                response = client.models.generate_content(
                    model=model,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        response_schema=InvoiceOut,
                        temperature=0,
                    ),
                )
                return InvoiceOut.model_validate_json(response.text)
            except errors.APIError as e:
                last = f"{model}: {e.code} {e.message}"
                if e.code in BUSY:
                    time.sleep(2 ** (attempt + 1))  # 2s, 4s, 8s
                    continue
                break  # 404 or auth error: try the next model
            except (ValidationError, ValueError, TypeError) as e:
                last = f"{model}: could not parse answer: {e}"

    raise RuntimeError(f"All models failed. Last error: {last}")


def extract_with_parser(filename: str, content: bytes | None, content_type: str, text: str,
                        notice: str = "") -> ExtractResult:
    plain = _plain_text(filename, content, content_type or "", text)
    if not plain:
        raise ValueError("The document contains no readable text.")
    return ExtractResult(**parse_invoice_text(plain), engine="parser", notice=notice)


def extract_invoice(filename: str, content: bytes | None, content_type: str, text: str) -> ExtractResult:
    content_type = content_type or ""
    if not content and not text.strip():
        raise ValueError("Provide a file or some invoice text.")

    if not gemini_configured():
        if mode() == "gemini":
            raise RuntimeError("EXTRACTOR=gemini but GEMINI_API_KEY is not set.")
        return extract_with_parser(filename, content, content_type, text,
                                   notice="Read by the built-in parser (Gemini is not configured).")

    try:
        result = extract_with_gemini(filename, content, content_type, text)
        return ExtractResult(**result.model_dump(), engine="gemini")
    except Exception as e:  # noqa: BLE001 - any Gemini failure can fall back
        if mode() == "gemini":
            raise RuntimeError(str(e)) from e
        try:
            return extract_with_parser(
                filename, content, content_type, text,
                notice="Gemini was unavailable, so the built-in parser read this invoice. Check every field.",
            )
        except NeedsGemini as ng:
            raise RuntimeError(f"Gemini is unavailable ({e}). {ng}") from e
