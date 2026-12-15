/*
 * "Backend" that runs entirely in the browser, used when the app is published
 * as a static site (GitHub Pages) without a server. Invoices are read by the
 * built-in parser and saved in this browser's localStorage. Nothing is uploaded.
 */
import type { Extracted, Invoice, SavedInvoice } from "./api";
import { parseInvoiceText } from "./parser";

const STORE = "invoicedesk-invoices-v1";
const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_TEXT = 50_000;

function load(): SavedInvoice[] {
  try {
    const rows = JSON.parse(localStorage.getItem(STORE) || "[]");
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function store(rows: SavedInvoice[]) {
  try {
    localStorage.setItem(STORE, JSON.stringify(rows));
  } catch {
    throw new Error("Could not save: this browser's storage is full or blocked.");
  }
}

export function totalsMatch(inv: Invoice): boolean {
  return Math.abs(inv.lines.reduce((a, l) => a + l.qty * l.unit, 0) - inv.total) < 0.01;
}

/** Text layer of a PDF, keeping table columns apart with wide gaps. */
async function pdfText(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = `${BASE_PATH}/pdf.worker.min.mjs`;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, 20); p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    type Item = { str: string; x: number; y: number; w: number; h: number };
    const items: Item[] = [];
    for (const it of content.items) {
      if (!("str" in it) || !it.str.trim()) continue;
      items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: Math.abs(it.transform[3]) || 10 });
    }
    // Group items into lines by their vertical position.
    const rows: Item[][] = [];
    for (const it of items.sort((a, b) => b.y - a.y || a.x - b.x)) {
      const row = rows.find((r) => Math.abs(r[0].y - it.y) < it.h * 0.5);
      if (row) row.push(it);
      else rows.push([it]);
    }
    pages.push(
      rows
        .map((r) => {
          r.sort((a, b) => a.x - b.x);
          let line = "";
          let end = 0;
          for (const it of r) {
            const gap = it.x - end;
            if (line) line += gap > it.h * 1.2 ? "    " : gap > it.h * 0.15 ? " " : "";
            line += it.str;
            end = it.x + it.w;
          }
          return line;
        })
        .join("\n"),
    );
  }
  return pages.join("\n\n").trim();
}

export async function extractInBrowser(file: File | null, text: string): Promise<Extracted> {
  if (text.length > MAX_TEXT) throw new Error("Pasted text is too long.");
  let plain = text;
  if (file) {
    if (file.size > MAX_BYTES) throw new Error("File is too large (limit 8 MB).");
    const name = file.name.toLowerCase();
    if (file.type.startsWith("image/")) {
      throw new Error("Photos and scans can't be read here. Paste the invoice text instead, or upload a PDF that contains text.");
    }
    if (file.type === "application/pdf" || name.endsWith(".pdf")) {
      try {
        plain = await pdfText(file);
      } catch {
        throw new Error("This PDF could not be opened. It may be damaged or password-protected.");
      }
      if (!plain) {
        throw new Error("This PDF has no text layer (it is a scan), so it can't be read here. Paste the invoice text instead.");
      }
    } else {
      plain = `${await file.text()}\n${text}`;
    }
  }
  if (!plain.trim()) throw new Error("Provide a file or some invoice text.");
  return { ...parseInvoiceText(plain), notice: "Read in your browser. Nothing was uploaded." };
}

export async function listLocal(): Promise<SavedInvoice[]> {
  return load().sort((a, b) => b.id - a.id);
}

export async function saveLocal(inv: Invoice): Promise<SavedInvoice> {
  if (!inv.lines.length || inv.lines.some((l) => !(l.qty > 0) || l.unit < 0)) {
    throw new Error("Every line needs a quantity greater than 0 and a price of 0 or more.");
  }
  const rows = load();
  const row: SavedInvoice = {
    vendor: inv.vendor,
    invoice_no: inv.invoice_no,
    date: inv.date,
    currency: inv.currency || "USD",
    lines: inv.lines.map((l) => ({ desc: l.desc, qty: l.qty, unit: l.unit })),
    total: inv.total,
    id: rows.reduce((m, r) => Math.max(m, r.id), 0) + 1,
    status: totalsMatch(inv) ? "Accepted" : "Needs review",
    created_at: Date.now() / 1000,
  };
  store([...rows, row]);
  return row;
}

export async function deleteLocal(id: number): Promise<void> {
  const rows = load();
  if (!rows.some((r) => r.id === id)) throw new Error("Invoice not found");
  store(rows.filter((r) => r.id !== id));
}

export function csvLocal(): string {
  const cell = (v: unknown) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const out = [["vendor", "invoice_no", "date", "currency", "description", "qty", "unit", "line_total", "invoice_total", "status"].join(",")];
  for (const r of load().sort((a, b) => b.id - a.id)) {
    for (const l of r.lines) {
      out.push([r.vendor, r.invoice_no, r.date, r.currency, l.desc, l.qty, l.unit, Math.round(l.qty * l.unit * 100) / 100, r.total, r.status].map(cell).join(","));
    }
  }
  return out.join("\n") + "\n";
}
