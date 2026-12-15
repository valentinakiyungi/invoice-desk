import pytest
from fastapi.testclient import TestClient

import db
import extractor
import main
from main import app
from rules import parse_invoice_text

INV = {"vendor": "ACME", "invoice_no": "A-1", "date": "2026-09-28",
       "lines": [{"desc": "Toner", "qty": 3, "unit": 45}], "total": 135, "currency": "USD"}
A = {"X-Client-Id": "tester-aaaaaaaa"}
B = {"X-Client-Id": "tester-bbbbbbbb"}

SAMPLE = """ACME Supplies Ltd
Invoice #A-1042          Date: 28 September 2026

3 x Toner cartridge @ 45.00
1 x Delivery @ 12.50

Total due: 150.00 USD"""

VAT_INVOICE = """TAX INVOICE
Nordlicht Design GmbH
VAT No: DE123456789
Invoice No: NL-4471
Invoice Date: 03.11.2026

Description                 Qty     Unit Price     Amount
Brand identity workshop       2       1.250,00     2.500,00
Logo design package           1         900,00       900,00

Subtotal                                         3.400,00 EUR
VAT 19%                                            646,00 EUR
Total Amount Due                                 4.046,00 EUR"""


def make_pdf(lines: list[str]) -> bytes:
    """Build a tiny text PDF without extra dependencies."""
    stream = "BT /F1 11 Tf 50 780 Td 14 TL " + " ".join(
        "(" + l.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)") + ") Tj T*" for l in lines
    ) + " ET"
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream",
    ]
    out, offsets = "%PDF-1.4\n", []
    for i, obj in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{obj}\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n" + "".join(f"{o:010d} 00000 n \n" for o in offsets)
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    return out.encode("latin-1")


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB", tmp_path / "test.db")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setenv("EXTRACTOR", "auto")
    main._hits.clear()
    db.init()
    return TestClient(app)


# --- original behaviour -------------------------------------------------------
def test_health(client):
    body = client.get("/health").json()
    assert body["ok"] is True
    assert body["gemini"] is False


def test_bad_total_is_flagged(client):
    assert client.post("/validate", json={**INV, "total": 999}).json()["totals_match"] is False


def test_zero_quantity_rejected(client):
    bad = {**INV, "lines": [{"desc": "x", "qty": 0, "unit": 1}]}
    assert client.post("/validate", json=bad).status_code == 422


def test_requires_client_id(client):
    assert client.get("/invoices").status_code == 400


def test_save_list_delete_and_export(client):
    saved = client.post("/invoices", json=INV, headers=A).json()
    assert saved["status"] == "Accepted"
    assert len(client.get("/invoices", headers=A).json()) == 1
    assert "ACME" in client.get("/invoices/export.csv", headers=A).text
    assert client.delete(f"/invoices/{saved['id']}", headers=A).status_code == 200


def test_visitors_cannot_see_each_other(client):
    saved = client.post("/invoices", json=INV, headers=A).json()
    assert client.get("/invoices", headers=B).json() == []
    assert client.delete(f"/invoices/{saved['id']}", headers=B).status_code == 404


# --- built-in parser ------------------------------------------------------------
def test_parser_reads_sample():
    inv = parse_invoice_text(SAMPLE)
    assert inv["vendor"] == "ACME Supplies Ltd"
    assert inv["invoice_no"] == "A-1042"
    assert inv["date"] == "2026-09-28"
    assert inv["currency"] == "USD"
    assert inv["total"] == 150.0
    assert inv["lines"] == [{"desc": "Toner cartridge", "qty": 3.0, "unit": 45.0},
                            {"desc": "Delivery", "qty": 1.0, "unit": 12.5}]
    assert inv["uncertain"] == []


def test_parser_european_table_adds_tax_line():
    inv = parse_invoice_text(VAT_INVOICE)
    assert inv["vendor"] == "Nordlicht Design GmbH"
    assert inv["date"] == "2026-11-03"
    assert inv["currency"] == "EUR"
    assert inv["lines"][-1] == {"desc": "VAT 19%", "qty": 1.0, "unit": 646.0}
    assert abs(sum(l["qty"] * l["unit"] for l in inv["lines"]) - inv["total"]) < 0.01


def test_parser_flags_what_it_cannot_find():
    inv = parse_invoice_text("hello, this is not an invoice")
    for field in ("invoice_no", "date", "total", "lines"):
        assert field in inv["uncertain"]
    assert inv["lines"] == []


# --- /extract without Gemini ------------------------------------------------------
def test_extract_text_without_gemini(client):
    r = client.post("/extract", data={"text": SAMPLE}, headers=A)
    assert r.status_code == 200
    body = r.json()
    assert body["engine"] == "parser"
    assert body["vendor"] == "ACME Supplies Ltd"
    assert "not configured" in body["notice"]
    # The document total (150.00) does not match the lines (147.50): the reviewer must see that.
    check = client.post("/validate", json={k: body[k] for k in ("vendor", "invoice_no", "date", "lines", "total", "currency")})
    assert check.json()["totals_match"] is False


def test_extract_text_file_and_pdf_without_gemini(client):
    r = client.post("/extract", files={"file": ("inv.txt", SAMPLE.encode(), "text/plain")}, headers=A)
    assert r.json()["invoice_no"] == "A-1042"
    pdf = make_pdf(SAMPLE.splitlines())
    r = client.post("/extract", files={"file": ("inv.pdf", pdf, "application/pdf")}, headers=A)
    assert r.status_code == 200, r.text
    assert r.json()["total"] == 150.0
    assert r.json()["engine"] == "parser"


def test_image_without_gemini_explains_why(client):
    r = client.post("/extract", files={"file": ("scan.png", b"\x89PNG\r\n\x1a\nxxxx", "image/png")}, headers=A)
    assert r.status_code == 422
    assert "Paste the invoice text" in r.json()["detail"]


def test_empty_extract_does_not_use_rate_limit(client, monkeypatch):
    monkeypatch.setattr(main, "RATE_LIMIT", 1)
    assert client.post("/extract", data={"text": "   "}, headers=A).status_code == 422
    assert client.post("/extract", data={"text": SAMPLE}, headers=A).status_code == 200
    assert client.post("/extract", data={"text": SAMPLE}, headers=A).status_code == 429


# --- Gemini failure falls back to the parser -----------------------------------------
def test_gemini_failure_falls_back(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "fake-key")

    def boom(*a, **k):
        raise RuntimeError("All models failed. Last error: 429 quota exhausted")

    monkeypatch.setattr(extractor, "extract_with_gemini", boom)
    body = client.post("/extract", data={"text": SAMPLE}, headers=A).json()
    assert body["engine"] == "parser"
    assert "Gemini was unavailable" in body["notice"]


def test_gemini_result_is_used_when_available(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "fake-key")
    fake = extractor.InvoiceOut(vendor="From Gemini", invoice_no="G-1", date="2026-01-01", currency="USD",
                                lines=[{"desc": "x", "qty": 1, "unit": 5}], total=5, uncertain=[])
    monkeypatch.setattr(extractor, "extract_with_gemini", lambda *a, **k: fake)
    body = client.post("/extract", data={"text": SAMPLE}, headers=A).json()
    assert body["engine"] == "gemini"
    assert body["vendor"] == "From Gemini"


def test_gemini_only_mode_reports_errors(client, monkeypatch):
    monkeypatch.setenv("EXTRACTOR", "gemini")
    r = client.post("/extract", data={"text": SAMPLE}, headers=A)
    assert r.status_code == 502
    assert "GEMINI_API_KEY" in r.json()["detail"]
