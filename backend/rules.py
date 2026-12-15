"""Built-in invoice parser for Invoice Desk.

Used when Gemini is not configured, out of quota, or unavailable. It reads
plain text (and the text layer of PDFs) with regular expressions and simple
heuristics. It never invents values: anything it cannot find is left empty
and listed in ``uncertain`` so the reviewer checks it.
"""
from __future__ import annotations

import io
import os
import re
from datetime import date
from typing import List, Optional, Tuple

DATE_ORDER = os.getenv("DATE_ORDER", "dmy").lower()  # how to read 03/04/2026


def _to_number(v) -> Optional[float]:
    """Coerce '$2,400.00', '2.400,00 €', 2400, None ... into a float."""
    if v is None or v == "":
        return None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip()
    negative = s.startswith("-") or (s.startswith("(") and s.endswith(")"))
    s = "".join(ch for ch in s if ch.isdigit() or ch in ",.")
    if not s:
        return None
    # Decide which separator is the decimal one.
    if "," in s and "." in s:
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")  # 2.400,00
        else:
            s = s.replace(",", "")  # 2,400.00
    elif "," in s:
        head, _, tail = s.rpartition(",")
        if len(tail) in (1, 2) and head.count(",") == 0:
            s = head.replace(",", "") + "." + tail  # 12,50
        else:
            s = s.replace(",", "")  # 2,400
    try:
        n = float(s)
    except ValueError:
        return None
    return -n if negative else n



MONTHS = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "sept": 9, "oct": 10, "nov": 11, "dec": 12,
}
_MONTH_RE = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?"
DATE_RE = re.compile(
    r"(\d{4}-\d{1,2}-\d{1,2}"
    r"|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}"
    rf"|\d{{1,2}}(?:st|nd|rd|th)?\s+{_MONTH_RE},?\s+\d{{4}}"
    rf"|{_MONTH_RE}\s+\d{{1,2}}(?:st|nd|rd|th)?,?\s+\d{{4}})",
    re.IGNORECASE,
)
CURRENCY_CODES = ["USD", "EUR", "GBP", "JPY", "INR", "RUB", "KES", "UGX", "TZS", "NGN", "ZAR",
                  "CAD", "AUD", "CHF", "CNY", "AED", "SEK", "NOK", "DKK", "PLN", "BRL", "MXN"]
CURRENCY_SYMBOLS = {"$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", "₽": "RUB"}
_CODES_RE = re.compile(r"\b(" + "|".join(CURRENCY_CODES) + r")\b")
MONEY_RE = re.compile(r"\(?-?(?:[$€£¥₹₽]\s?)?\d(?:[\d,.]*\d)?(?:\s?[$€£¥₹₽])?\)?(?!\s*%)(?![\d%])")


def parse_date(text: str, order: Optional[str] = None) -> Optional[date]:
    """Parse the many ways invoices write dates. Returns None if impossible."""
    if not text:
        return None
    order = (order or DATE_ORDER or "dmy").lower()
    s = text.strip().lower().replace(",", " ")
    s = re.sub(r"(\d)(st|nd|rd|th)\b", r"\1", s)
    s = re.sub(r"\s+", " ", s)
    try:
        m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", s)
        if m:
            return date(int(m[1]), int(m[2]), int(m[3]))
        m = re.fullmatch(r"(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})", s)
        if m:
            a, b, y = int(m[1]), int(m[2]), int(m[3])
            if y < 100:
                y += 2000
            if a > 12:
                d, mo = a, b
            elif b > 12:
                mo, d = a, b
            elif order == "mdy":
                mo, d = a, b
            else:
                d, mo = a, b
            return date(y, mo, d)
        m = re.fullmatch(r"(\d{1,2}) ([a-z]+)\.? (\d{4})", s)
        if m and m[2][:3] in MONTHS:
            key = "sept" if m[2].startswith("sept") else m[2][:3]
            return date(int(m[3]), MONTHS[key], int(m[1]))
        m = re.fullmatch(r"([a-z]+)\.? (\d{1,2}) (\d{4})", s)
        if m and m[1][:3] in MONTHS:
            key = "sept" if m[1].startswith("sept") else m[1][:3]
            return date(int(m[3]), MONTHS[key], int(m[2]))
    except ValueError:
        return None
    return None


def normalize_date(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    d = parse_date(str(value))
    return d.isoformat() if d else str(value).strip() or None


def find_money(line: str) -> List[float]:
    """All monetary amounts on a line (percentages and bare years ignored)."""
    cleaned = _CODES_RE.sub(" ", line)
    out = []
    for m in MONEY_RE.finditer(cleaned):
        token = m.group(0)
        # Skip things that are clearly not money (dates, phone fragments).
        if DATE_RE.fullmatch(token.strip("()")):
            continue
        n = _to_number(token)
        if n is not None:
            out.append(n)
    return out


def _has_explicit_money(token_line: str) -> bool:
    return bool(re.search(r"[$€£¥₹₽]|\b(" + "|".join(CURRENCY_CODES) + r")\b|\d[.,]\d{2}\b", token_line))


# --------------------------------------------------------------------------
# Rule-based extractor
# --------------------------------------------------------------------------
_TOTAL_LABELS: List[Tuple[int, re.Pattern]] = [
    (5, re.compile(r"\b(total\s+due|amount\s+due|balance\s+due|amount\s+payable|total\s+payable|grand\s+total)\b", re.I)),
    (4, re.compile(r"\b(invoice\s+total|total\s+amount|total\s+\(?incl)", re.I)),
    (3, re.compile(r"\b(?<!sub)(?<!sub-)(?<!sub )total\b(?!\s*(tax|vat|gst|excl|before))", re.I)),
]
_SUBTOTAL_RE = re.compile(r"\bsub[\s\-]?total\b|\btotal\s+(excl|before\s+tax)|\bnet\s+amount\b", re.I)
_TAX_RE = re.compile(r"\b(tax|vat|gst|hst|pst|sales\s+tax)\b", re.I)
_TAX_EXCLUDE_RE = re.compile(r"\b(id|number|no\.?|reg|registration|pin|tin|exempt)\b", re.I)
_NON_ITEM_RE = re.compile(
    r"\b(total|subtotal|sub-total|tax|vat|gst|hst|balance|amount\s+due|paid|payment|discount\s+code|"
    r"date|invoice|inv\s*#|phone|tel|fax|email|e-mail|www\.|http|account|iban|swift|bank|routing|"
    r"bill\s+to|ship\s+to|sold\s+to|due|terms|po\s*#|p\.o\.|order\s+(no|number|#)|page\s+\d)\b",
    re.I,
)
_VENDOR_LABEL_RE = re.compile(r"^\s*(from|vendor|seller|supplier|company|issued\s+by|billed\s+by|payee)\s*[:\-]\s*(.+)$", re.I)
_BILL_TO_RE = re.compile(r"^\s*(bill(?:ed)?\s+to|sold\s+to|customer|client|invoice\s+to)\s*[:\-]?\s*(.*)$", re.I)
_INVOICE_NO_RE = re.compile(
    r"\b(?:invoice|inv|bill|reference|ref)\b\.?\s*(?:no\.?|number|num|#|id)?\s*[:#.]?\s*#?\s*([A-Z0-9][A-Z0-9\-/_]{1,})",
    re.I,
)
_INVOICE_DATE_LABEL = re.compile(r"\b(invoice\s+date|date\s+of\s+issue|issue\s+date|issued(?:\s+on)?|dated|date)\b", re.I)
_DUE_DATE_LABEL = re.compile(r"\b(due\s+date|payment\s+due|due\s+by|due\s+on|pay\s+by|due)\b", re.I)
_NET_TERMS_RE = re.compile(r"\b(?:net\s*(\d{1,3})|within\s+(\d{1,3})\s+days|(\d{1,3})\s+days\s+net)\b", re.I)
_HEADER_WORDS = re.compile(r"^(tax\s+)?invoice\b|^receipt\b|^bill\b|^statement\b|^quotation\b|^page\b", re.I)

# Line item shapes
_MONEY = r"\(?-?(?:[$€£¥₹₽]\s?)?\d(?:[\d,.]*\d)?\)?"
_ITEM_PATTERNS = [
    # 5x Heavy Duty Crates @ $450.00 each = $2,250.00
    re.compile(rf"^(?P<qty>\d+(?:\.\d+)?)\s*[x×]\s+(?P<desc>.+?)\s*@\s*(?P<unit>{_MONEY})(?:\s*(?:each|ea\.?|/\s*\w+))?\s*(?:[=:]\s*|\s+)?(?P<amt>{_MONEY})?$", re.I),
    # Heavy Duty Crates x5 @ $450.00 = $2,250.00
    re.compile(rf"^(?P<desc>.+?)\s*[x×]\s*(?P<qty>\d+(?:\.\d+)?)\s*@\s*(?P<unit>{_MONEY})(?:\s*(?:each|ea\.?))?\s*(?:[=:]\s*|\s+)?(?P<amt>{_MONEY})?$", re.I),
    # 3 Widgets @ 10.00 = 30.00
    re.compile(rf"^(?P<qty>\d+(?:\.\d+)?)\s+(?P<desc>[^\d@].*?)\s*@\s*(?P<unit>{_MONEY})(?:\s*(?:each|ea\.?))?\s*(?:[=:]\s*|\s+)?(?P<amt>{_MONEY})?$", re.I),
    # Table: Description   Qty   Unit   Amount
    re.compile(rf"^(?P<desc>.*?[A-Za-z].*?)\s{{2,}}(?P<qty>\d+(?:\.\d+)?)\s{{2,}}(?P<unit>{_MONEY})\s{{2,}}(?P<amt>{_MONEY})$"),
    # Table: Qty   Description   Unit   Amount
    re.compile(rf"^(?P<qty>\d+(?:\.\d+)?)\s{{2,}}(?P<desc>.*?[A-Za-z].*?)\s{{2,}}(?P<unit>{_MONEY})\s{{2,}}(?P<amt>{_MONEY})$"),
    # Description = $150.00 | Description .... 150.00 | Description: 150.00 | Description   150.00
    re.compile(rf"^(?P<desc>.*?[A-Za-z].*?)\s*(?:=|:|\.{{2,}}|\s{{2,}}|\s-\s|\t)\s*(?P<amt>{_MONEY})$"),
]



class RuleExtractor:
    """Deterministic, dependency-free invoice parser."""

    def extract(self, raw_text: str) -> dict:
        """Return a dict in Invoice Desk's shape (see extractor.InvoiceOut)."""
        text = (raw_text or "").replace("\r\n", "\n").replace("\r", "\n")
        lines = [self._normalize_line(l) for l in text.split("\n")]
        nonempty = [l for l in lines if l.strip()]

        vendor = self._vendor(nonempty)
        invoice_no = self._invoice_number(nonempty)
        inv_date, _due = self._dates(nonempty)
        total = self._labeled_amount(nonempty, kind="total")
        subtotal = self._labeled_amount(nonempty, kind="subtotal")
        tax = self._labeled_amount(nonempty, kind="tax")
        items = self._line_items(nonempty)

        out_lines = []
        for it in items:
            qty = it["quantity"] if it["quantity"] and it["quantity"] > 0 else 1.0
            unit = it["unit_price"] if it["unit_price"] is not None else round(it["amount"] / qty, 4)
            out_lines.append({"desc": it["description"], "qty": qty, "unit": unit})

        # Invoice Desk has no tax field, so tax becomes its own line when the
        # document's own numbers show it belongs in the total.
        if tax and out_lines:
            items_sum = sum(l["qty"] * l["unit"] for l in out_lines)
            base = subtotal if subtotal is not None else items_sum
            if total is not None and abs(base + tax - total) < 0.01 and abs(items_sum - base) < 0.01:
                out_lines.append({"desc": self._tax_label(nonempty), "qty": 1.0, "unit": tax})

        uncertain = []
        if not vendor:
            uncertain.append("vendor")
        if not invoice_no:
            uncertain.append("invoice_no")
        if not inv_date:
            uncertain.append("date")
        if total is None:
            uncertain.append("total")
            if subtotal is not None:
                total = round(subtotal + (tax or 0.0), 2)
            elif out_lines:
                total = round(sum(l["qty"] * l["unit"] for l in out_lines), 2)
        if not out_lines:
            uncertain.append("lines")

        return {
            "vendor": vendor or "",
            "invoice_no": invoice_no or "",
            "date": inv_date.isoformat() if inv_date else "",
            "currency": self._currency(text),
            "lines": out_lines,
            "total": float(total or 0.0),
            "uncertain": uncertain,
        }

    @staticmethod
    def _tax_label(lines: List[str]) -> str:
        for l in lines:
            if (_TAX_RE.search(l) and not _TAX_EXCLUDE_RE.search(l) and not re.search(r"total", l, re.I)
                    and not _HEADER_WORDS.match(l.strip()) and find_money(l)):
                label = re.split(r"[:$€£¥₹₽\d]", l.strip(), maxsplit=1)[0].strip(" -:(")
                pct = re.search(r"\d+(?:[.,]\d+)?\s*%", l)
                if label:
                    return f"{label} {pct.group(0).replace(' ', '')}" if pct and pct.group(0) not in label else label
        return "Tax"

    # -- helpers ----------------------------------------------------------
    @staticmethod
    def _normalize_line(line: str) -> str:
        line = line.replace("\t", "    ").replace("|", "  ").replace(" ", " ")
        return line.rstrip()

    @staticmethod
    def _vendor(lines: List[str]) -> Optional[str]:
        for l in lines[:40]:
            m = _VENDOR_LABEL_RE.match(l)
            if m and re.search(r"[A-Za-z]", m.group(2)):
                return m.group(2).strip()
        for l in lines[:8]:
            s = l.strip().strip("*#=-_ ")
            if not s or _HEADER_WORDS.match(s):
                continue
            if ":" in s or DATE_RE.search(s) or "@" in s:
                continue
            if _BILL_TO_RE.match(s) or not re.search(r"[A-Za-z]{2,}", s):
                continue
            digits = sum(c.isdigit() for c in s)
            if digits > len(s) / 3:
                continue
            return s
        return None

    @staticmethod
    def _invoice_number(lines: List[str]) -> Optional[str]:
        for l in lines[:40]:
            for m in _INVOICE_NO_RE.finditer(l):
                cand = m.group(1).strip(".,;:")
                if not re.search(r"\d", cand):
                    continue
                if DATE_RE.fullmatch(cand):
                    continue
                return cand
        return None

    @staticmethod
    def _bill_to(lines: List[str]) -> Optional[str]:
        for i, l in enumerate(lines):
            m = _BILL_TO_RE.match(l)
            if not m:
                continue
            value = m.group(2).strip(" :-")
            if value:
                return value
            for nxt in lines[i + 1 : i + 4]:
                if nxt.strip():
                    return nxt.strip()
        return None

    @staticmethod
    def _currency(text: str) -> str:
        m = re.search(r"currency\s*[:\-]?\s*([A-Z]{3})", text, re.I)
        if m and m.group(1).upper() in CURRENCY_CODES:
            return m.group(1).upper()
        codes = _CODES_RE.findall(text)
        if codes:
            return max(set(codes), key=codes.count)
        counts = {code: text.count(sym) for sym, code in CURRENCY_SYMBOLS.items()}
        best = max(counts, key=counts.get)
        return best if counts[best] else "USD"

    @staticmethod
    def _dates(lines: List[str]) -> Tuple[Optional[date], Optional[date]]:
        inv_date = due_date = None
        first_any = None
        for i, l in enumerate(lines):
            found = DATE_RE.findall(l)
            if not found:
                # label on this line, date on the next
                if (_DUE_DATE_LABEL.search(l) or _INVOICE_DATE_LABEL.search(l)) and i + 1 < len(lines):
                    nxt = DATE_RE.findall(lines[i + 1])
                    if nxt and len(l.strip()) < 30:
                        found = nxt[:1]
                    else:
                        continue
                else:
                    continue
            d = parse_date(found[0])
            if d is None:
                continue
            first_any = first_any or d
            if _DUE_DATE_LABEL.search(l) and not re.search(r"invoice\s+date", l, re.I):
                due_date = due_date or d
            elif _INVOICE_DATE_LABEL.search(l):
                inv_date = inv_date or d
        if inv_date is None and first_any is not None and first_any != due_date:
            inv_date = first_any
        return inv_date, due_date

    @staticmethod
    def _labeled_amount(lines: List[str], kind: str) -> Optional[float]:
        best: Tuple[int, int, Optional[float]] = (-1, -1, None)
        for i, l in enumerate(lines):
            if kind == "total":
                if _SUBTOTAL_RE.search(l):
                    continue
                prio = next((p for p, rx in _TOTAL_LABELS if rx.search(l)), None)
                if prio is None:
                    continue
            elif kind == "subtotal":
                if not _SUBTOTAL_RE.search(l):
                    continue
                prio = 1
            else:  # tax
                if not _TAX_RE.search(l) or _TAX_EXCLUDE_RE.search(l) or re.search(r"total", l, re.I):
                    continue
                prio = 1
            amounts = find_money(l.split(":", 1)[-1] if ":" in l else l)
            if not amounts and i + 1 < len(lines):
                amounts = find_money(lines[i + 1]) if not re.search(r"[A-Za-z]{3,}", lines[i + 1]) else []
            if not amounts:
                continue
            value = amounts[-1]
            if (prio, i) > best[:2]:
                best = (prio, i, value)
        return best[2]

    @staticmethod
    def _line_items(lines: List[str]) -> List[dict]:
        items: List[dict] = []
        for raw in lines:
            line = _CODES_RE.sub("", raw).strip()
            bullet = bool(re.match(r"^[-*•]\s+", line))
            line = re.sub(r"^[-*•]\s+", "", line).strip()
            line = re.sub(r"\s+(each|ea\.?)$", "", line, flags=re.I)
            if not line or not re.search(r"\d", line):
                continue
            if _NON_ITEM_RE.search(line) and not bullet:
                continue
            if re.search(r"\b(sub[\s-]?total|total|tax|vat|gst|balance|amount\s+due)\b", line, re.I):
                continue
            if DATE_RE.search(line):
                continue
            for idx, rx in enumerate(_ITEM_PATTERNS):
                m = rx.match(line)
                if not m:
                    continue
                g = m.groupdict()
                desc = (g.get("desc") or "").strip(" -=:.")
                if not re.search(r"[A-Za-z]", desc):
                    continue
                if idx == len(_ITEM_PATTERNS) - 1 and not (bullet or _has_explicit_money(g["amt"])):
                    # A bare "Something 12" line is too ambiguous to be an item.
                    continue
                qty = _to_number(g.get("qty")) or 1.0
                unit = _to_number(g.get("unit"))
                amt = _to_number(g.get("amt"))
                if amt is None and unit is not None:
                    amt = round(qty * unit, 2)
                if amt is None:
                    continue
                if unit is None and qty == 1:
                    unit = amt
                items.append({"description": desc, "quantity": qty, "unit_price": unit, "amount": amt})
                break
        return items




def parse_invoice_text(text: str) -> dict:
    return RuleExtractor().extract(text)


def pdf_text(content: bytes) -> str:
    """Text layer of a PDF ('' for scanned PDFs that contain only images)."""
    try:
        from pypdf import PdfReader
    except ImportError:  # pragma: no cover
        return ""
    try:
        reader = PdfReader(io.BytesIO(content))
        return "\n".join((page.extract_text() or "") for page in reader.pages).strip()
    except Exception:  # noqa: BLE001 - damaged or encrypted PDFs
        return ""
