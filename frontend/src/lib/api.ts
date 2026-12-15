import { csvLocal, deleteLocal, extractInBrowser, listLocal, saveLocal } from "./browser";

// NEXT_PUBLIC_API_URL decides where invoices are read and stored:
//   not set          -> the local backend at http://127.0.0.1:8000 (development)
//   a URL            -> that backend (e.g. on Render)
//   empty or "browser" -> no backend: everything runs in the visitor's browser
const RAW_API = process.env.NEXT_PUBLIC_API_URL;
export const BROWSER_MODE = RAW_API !== undefined && (RAW_API.trim() === "" || RAW_API.trim() === "browser");
const BASE = (RAW_API?.trim() || "http://127.0.0.1:8000").replace(/\/$/, "");

export type LineItem = { desc: string; qty: number; unit: number };
export type Invoice = {
  vendor: string;
  invoice_no: string;
  date: string;
  lines: LineItem[];
  total: number;
  currency: string;
};
export type Extracted = Invoice & { uncertain: string[]; engine?: "gemini" | "parser"; notice?: string };
export type Health = { ok: boolean; gemini: boolean; extractor: string };
export type SavedInvoice = Invoice & { id: number; status: string; created_at: number };

function clientId(): string {
  const k = "invoicedesk-client-id";
  let id = localStorage.getItem(k);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(k, id);
  }
  return id;
}
const auth = () => ({ "X-Client-Id": clientId() });

export const UNREACHABLE =
  "Can't reach the Invoice Desk server. If it was idle it may be waking up, which can take up to a minute. Please try again.";

// fetch() that turns network failures into a readable message.
async function call(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(UNREACHABLE);
  }
}

export async function getHealth(): Promise<Health> {
  if (BROWSER_MODE) return { ok: true, gemini: false, extractor: "browser" };
  return parse<Health>(await call(`${BASE}/health`));
}

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") msg = body.detail;
      else if (Array.isArray(body.detail))
        msg = body.detail
          .map((d: { loc: (string | number)[]; msg: string }) => `${d.loc.slice(1).join(".")}: ${d.msg}`)
          .join("; ");
    } catch {
      // keep the default message
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export async function extractInvoice(file: File | null, text: string): Promise<Extracted> {
  if (BROWSER_MODE) return extractInBrowser(file, text);
  const form = new FormData();
  if (file) form.append("file", file);
  if (text.trim()) form.append("text", text);
  return parse<Extracted>(await call(`${BASE}/extract`, { method: "POST", body: form, headers: auth() }));
}

export async function listInvoices(): Promise<SavedInvoice[]> {
  if (BROWSER_MODE) return listLocal();
  return parse<SavedInvoice[]>(await call(`${BASE}/invoices`, { headers: auth() }));
}

export async function saveInvoice(inv: Invoice): Promise<SavedInvoice> {
  if (BROWSER_MODE) return saveLocal(inv);
  return parse<SavedInvoice>(
    await call(`${BASE}/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth() },
      body: JSON.stringify(inv),
    }),
  );
}

export async function deleteInvoice(id: number): Promise<void> {
  if (BROWSER_MODE) return deleteLocal(id);
  await parse(await call(`${BASE}/invoices/${id}`, { method: "DELETE", headers: auth() }));
}

export async function downloadCsv(): Promise<void> {
  let blob: Blob;
  if (BROWSER_MODE) {
    blob = new Blob([csvLocal()], { type: "text/csv" });
  } else {
    const res = await call(`${BASE}/invoices/export.csv`, { headers: auth() });
    if (!res.ok) throw new Error(`Export failed (${res.status})`);
    blob = await res.blob();
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "invoices.csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
