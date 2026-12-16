"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Extracted,
  Health,
  SavedInvoice,
  deleteInvoice,
  downloadCsv,
  extractInvoice,
  getHealth,
  listInvoices,
  saveInvoice,
} from "@/lib/api";

const SAMPLE = `ACME Supplies Ltd
Invoice #A-1042          Date: 28 September 2026

3 x Toner cartridge @ 45.00
1 x Delivery @ 12.50

Total due: 150.00 USD`;

/* ---------- shared styles ---------- */
const field =
  "mt-1.5 w-full rounded-lg border border-rule bg-surface px-3 py-2 text-[15px] text-ink placeholder:text-muted/70 transition-colors focus:border-ledger focus:outline-none focus:ring-2 focus:ring-ledger/25";
const unsureField = "!border-amber !bg-amber-wash";
const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-ledger px-5 py-2.5 text-[15px] font-semibold text-white transition-colors hover:bg-ledger-deep disabled:cursor-not-allowed disabled:opacity-45 dark:text-[#06140e]";
const btnQuiet =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-rule bg-surface px-4 py-2.5 text-[15px] font-medium text-ink transition-colors hover:border-muted";
const link = "font-medium text-ledger underline decoration-ledger/35 underline-offset-4 hover:decoration-ledger";

function money(n: number, code: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: code || "USD" }).format(n);
  } catch {
    return `${n.toFixed(2)} ${code}`;
  }
}
function plain(n: number) {
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className="shrink-0" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#047857" />
      <path d="M19 12h19l9 9v27a3 3 0 0 1-3 3H19a3 3 0 0 1-3-3V15a3 3 0 0 1 3-3z" fill="#ffffff" />
      <path d="M38 12v6a3 3 0 0 0 3 3h6" fill="#a7f3d0" />
      <rect x="22" y="26" width="16" height="3.2" rx="1.6" fill="#047857" opacity=".35" />
      <rect x="22" y="32.5" width="12" height="3.2" rx="1.6" fill="#047857" opacity=".35" />
      <circle cx="44" cy="45" r="10.5" fill="#f59e0b" stroke="#047857" strokeWidth="3" />
      <path d="M39.5 45.2l3.2 3.2 6.2-6.6" fill="none" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Spinner() {
  return <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/35 border-t-white motion-reduce:animate-none" aria-hidden />;
}

type Filter = "all" | "Accepted" | "Needs review";
type Pending = { row: SavedInvoice; timer: ReturnType<typeof setTimeout> };

export default function Home() {
  const [mode, setMode] = useState<"upload" | "paste">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [dragging, setDragging] = useState(false);
  const [cur, setCur] = useState<Extracted | null>(null);
  const [saved, setSaved] = useState<SavedInvoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const [previewText, setPreviewText] = useState("");
  const [health, setHealth] = useState<Health | null>(null);
  const [server, setServer] = useState<"checking" | "up" | "down">("checking");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const reviewRef = useRef<HTMLHeadingElement>(null);
  const pending = useRef<Pending | null>(null);

  const connect = useCallback(async () => {
    setServer("checking");
    try {
      setHealth(await getHealth());
      setServer("up");
      setSaved(await listInvoices());
    } catch {
      setServer("down");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    connect();
  }, [connect]);

  // Temporary URL for previewing the chosen file, released when it changes.
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.undo ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // Paste an invoice anywhere on the page (when not typing in a field).
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      if (cur) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.closest("input, textarea, [contenteditable]"))) return;
      const pasted = e.clipboardData?.getData("text") ?? "";
      const pastedFile = e.clipboardData?.files?.[0];
      if (pastedFile) {
        e.preventDefault();
        setMode("upload");
        pickFile(pastedFile);
      } else if (pasted.trim()) {
        e.preventDefault();
        setMode("paste");
        setFile(null);
        setText(pasted);
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [cur]);

  useEffect(() => {
    if (cur) reviewRef.current?.focus();
  }, [cur === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const linesSum = cur ? cur.lines.reduce((a, l) => a + (l.qty || 0) * (l.unit || 0), 0) : 0;
  const noLines = !!cur && cur.lines.length === 0;
  const badQty = !!cur && cur.lines.some((l) => !(l.qty > 0) || !Number.isFinite(l.unit) || l.unit < 0 || !Number.isFinite(cur.total));
  const matches = !!cur && !noLines && !badQty && Math.abs(linesSum - cur.total) < 0.01;
  const diff = cur ? cur.total - linesSum : 0;
  const isUnsure = (k: string) => !!cur?.uncertain.includes(k);

  const counts = {
    all: saved.length,
    Accepted: saved.filter((s) => s.status === "Accepted").length,
    "Needs review": saved.filter((s) => s.status !== "Accepted").length,
  };
  const shown = saved.filter(
    (s) =>
      (filter === "all" || s.status === filter) &&
      (!query.trim() ||
        `${s.vendor} ${s.invoice_no} ${s.date}`.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const totalsByCurrency = Object.entries(
    shown.reduce<Record<string, number>>((acc, r) => {
      acc[r.currency] = (acc[r.currency] || 0) + r.total;
      return acc;
    }, {}),
  );

  function patch(p: Partial<Extracted>) {
    if (cur) setCur({ ...cur, ...p });
  }
  function patchLine(i: number, p: Partial<Extracted["lines"][number]>) {
    if (cur) setCur({ ...cur, lines: cur.lines.map((l, k) => (k === i ? { ...l, ...p } : l)) });
  }

  function pickFile(f: File | null) {
    setFile(f);
    setPreviewText("");
    setError(null);
    if (f) {
      setText("");
      const isText = f.type.startsWith("text/") || /\.(txt|csv|md)$/i.test(f.name);
      if (isText) f.text().then(setPreviewText).catch(() => {});
    }
  }

  function reset() {
    setCur(null);
    setFile(null);
    setText("");
    setPreviewText("");
    setError(null);
  }

  async function onExtract(override?: { text: string }) {
    setError(null);
    const useFile = override ? null : mode === "upload" ? file : null;
    const useText = override ? override.text : mode === "paste" ? text : "";
    if (!useFile && !useText.trim()) {
      setError(mode === "upload" ? "Choose or drop an invoice file first." : "Paste the invoice text first.");
      return;
    }
    setBusy(true);
    try {
      const result = await extractInvoice(useFile, useText);
      if (!useFile) setPreviewText(useText);
      setCur(result);
      if (server !== "up") connect();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The invoice could not be read.");
    } finally {
      setBusy(false);
    }
  }

  function trySample() {
    setMode("paste");
    setFile(null);
    setText(SAMPLE);
    onExtract({ text: SAMPLE });
  }

  async function onSave() {
    if (!cur) return;
    setError(null);
    setSaving(true);
    try {
      const { uncertain, engine, notice, ...inv } = cur;
      void uncertain;
      void engine;
      void notice;
      const row = await saveInvoice(inv);
      setSaved(await listInvoices());
      setFilter("all");
      setToast({ msg: row.status === "Accepted" ? `Saved ${row.vendor || "invoice"} as accepted` : `Saved ${row.vendor || "invoice"} for review` });
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The invoice could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  // Delete right away, offer Undo for a few seconds (re-saves the same data).
  async function onDelete(r: SavedInvoice) {
    try {
      await deleteInvoice(r.id);
      setSaved((s) => s.filter((x) => x.id !== r.id));
      if (pending.current) clearTimeout(pending.current.timer);
      pending.current = { row: r, timer: setTimeout(() => (pending.current = null), 6000) };
      setToast({
        msg: `Deleted ${r.vendor || "invoice"} ${r.invoice_no}`.trim(),
        undo: async () => {
          const p = pending.current;
          pending.current = null;
          setToast(null);
          if (!p) return;
          const { vendor, invoice_no, date, currency, lines, total } = p.row;
          await saveInvoice({ vendor, invoice_no, date, currency, lines, total });
          setSaved(await listInvoices());
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The invoice could not be deleted.");
    }
  }

  async function onExport() {
    try {
      await downloadCsv();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The export could not be created.");
    }
  }

  const gemini = !!health?.gemini;
  const browserOnly = health?.extractor === "browser";
  const isImage = !!file && file.type.startsWith("image/");
  const isPdf = !!file && (file.type === "application/pdf" || /\.pdf$/i.test(file.name));
  const accepts = gemini || server !== "up" ? "PDF, photo, screenshot or text file" : "PDF or text file, up to 8 MB";

  const status =
    server === "checking"
      ? { dot: "bg-muted animate-pulse motion-reduce:animate-none", text: "Connecting" }
      : server === "down"
        ? { dot: "bg-red", text: "Server offline" }
        : gemini
          ? { dot: "bg-ledger", text: "Reading with Gemini AI" }
          : browserOnly
            ? { dot: "bg-ledger", text: "Nothing leaves this device" }
            : { dot: "bg-ledger", text: "Built-in reader" };

  return (
    <div className="min-h-screen">
      {/* ---------- top bar ---------- */}
      <header className="border-b border-rule bg-surface/80 backdrop-blur supports-[backdrop-filter]:bg-surface/70">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3.5">
          <button onClick={reset} className="flex items-center gap-2.5 rounded-lg" aria-label="Invoice Desk, start over">
            <Logo size={32} />
            <span className="whitespace-nowrap text-lg font-bold tracking-tight">Invoice Desk</span>
          </button>
          <span
            className="inline-flex items-center gap-2 text-sm text-muted"
            title={
              browserOnly
                ? "Invoices are read in your browser and saved on this device."
                : gemini
                  ? "Documents are sent to Google Gemini for reading."
                  : undefined
            }
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`} aria-hidden />
            <span className="hidden sm:inline">{status.text}</span>
            <span className="sm:hidden">{browserOnly ? "Private" : status.text.split(" ")[0]}</span>
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-20 pt-8 sm:pt-12">
        {/* ---------- notices ---------- */}
        <div className="space-y-3" aria-live="polite">
          {server === "down" && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber/40 bg-amber-wash px-4 py-3 text-[15px]">
              <span>The server isn&apos;t answering. If it was idle it can take up to a minute to wake up.</span>
              <button onClick={connect} className={btnQuiet}>Try again</button>
            </div>
          )}
          {error && (
            <div role="alert" className="flex items-start justify-between gap-4 rounded-xl border border-red/30 bg-red-wash px-4 py-3 text-[15px] text-ink">
              <span>{error}</span>
              <button onClick={() => setError(null)} className="text-sm font-medium text-muted hover:text-ink">Dismiss</button>
            </div>
          )}
        </div>

        {/* ---------- add an invoice ---------- */}
        {!cur && (
          <section className="mt-4 grid grid-cols-[minmax(0,1fr)] items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-14" aria-labelledby="add-h">
            <div className="max-w-md pt-2">
              <h1 id="add-h" className="text-[2.6rem] font-extrabold leading-[1.05] tracking-[-0.025em] sm:text-[3.25rem]">
                Does this invoice add&nbsp;up?
              </h1>
              <p className="mt-5 text-lg leading-relaxed text-muted">
                Drop in an invoice. Invoice Desk reads the vendor, date and every line, adds them up, and shows you
                where the total doesn&apos;t match before you save it.
              </p>
              <ul className="mt-7 space-y-2.5 text-[15px]">
                {[
                  "Fix anything it misread, right next to the document",
                  "Saved invoices are marked accepted or needs review",
                  browserOnly ? "Runs in your browser: nothing is uploaded" : "Export everything to CSV",
                ].map((t) => (
                  <li key={t} className="flex gap-3">
                    <svg viewBox="0 0 20 20" className="mt-0.5 h-5 w-5 shrink-0 text-ledger" aria-hidden>
                      <path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    {t}
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border border-rule bg-surface p-5 sm:p-6">
              <div role="tablist" aria-label="How to add the invoice" className="mb-4 flex gap-6 border-b border-rule">
                {(["upload", "paste"] as const).map((m) => (
                  <button
                    key={m}
                    role="tab"
                    aria-selected={mode === m}
                    onClick={() => { setMode(m); setError(null); }}
                    className={`-mb-px border-b-2 pb-2.5 text-[15px] font-semibold transition-colors ${
                      mode === m ? "border-ledger text-ink" : "border-transparent text-muted hover:text-ink"
                    }`}
                  >
                    {m === "upload" ? "Upload a file" : "Paste text"}
                  </button>
                ))}
              </div>

              <input
                ref={fileRef}
                type="file"
                className="sr-only"
                tabIndex={-1}
                accept="image/*,application/pdf,.pdf,text/plain,.txt,.csv,.md"
                onChange={(e) => { pickFile(e.target.files?.[0] ?? null); e.target.value = ""; }}
              />

              {mode === "upload" ? (
                file ? (
                  <div className="flex items-center gap-4 rounded-xl border border-rule bg-paper px-4 py-4">
                    <span className="flex h-11 w-9 items-center justify-center rounded-md border border-rule bg-surface text-[10px] font-bold text-muted">
                      {(file.name.split(".").pop() || "").slice(0, 4).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{file.name}</p>
                      <p className="text-sm text-muted">{Math.max(1, Math.round(file.size / 1024))} KB</p>
                    </div>
                    <button onClick={() => pickFile(null)} className="text-sm font-medium text-muted hover:text-ink">Remove</button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files[0] ?? null); }}
                    className={`flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors ${
                      dragging ? "border-ledger bg-mint" : "border-rule bg-paper hover:border-muted"
                    }`}
                  >
                    <svg viewBox="0 0 24 24" className="h-8 w-8 text-ledger" aria-hidden>
                      <path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span className="text-[17px] font-semibold">{dragging ? "Drop it here" : "Drop an invoice, or choose a file"}</span>
                    <span className="text-sm text-muted">{accepts}</span>
                  </button>
                )
              ) : (
                <textarea
                  className={`${field} mt-0 min-h-52 font-normal leading-relaxed`}
                  placeholder={"Paste the invoice text here.\n\nTip: you can also paste anywhere on this page."}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  aria-label="Invoice text"
                />
              )}

              <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
                <button onClick={() => onExtract()} disabled={busy} className={btnPrimary}>
                  {busy && <Spinner />}
                  {busy ? "Reading the invoice" : "Read invoice"}
                </button>
                <button onClick={trySample} disabled={busy} className={`${link} text-[15px] disabled:opacity-50`}>
                  Try a sample invoice
                </button>
              </div>
              {busy && gemini && <p className="mt-3 text-sm text-muted">This can take up to 20 seconds when the model is busy.</p>}
            </div>
          </section>
        )}

        {/* ---------- review ---------- */}
        {cur && (
          <section className="mt-2 grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-labelledby="rev-h">
            <div className="order-2 min-w-0 lg:sticky lg:top-6 lg:order-1">
              <h2 className="mb-3 text-sm font-semibold text-muted">Original document</h2>
              {isImage && previewUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={previewUrl} alt="The uploaded invoice" className="max-h-[70vh] w-full rounded-xl border border-rule bg-surface object-contain" />
              )}
              {isPdf && previewUrl && (
                <iframe src={previewUrl} title="The uploaded invoice PDF" className="h-[70vh] w-full rounded-xl border border-rule bg-surface" />
              )}
              {!isImage && !isPdf && (
                <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap rounded-xl border border-rule bg-surface p-5 font-sans text-[14px] leading-relaxed">
                  {previewText || "No preview available for this file."}
                </pre>
              )}
            </div>

            <div className="order-1 min-w-0 lg:order-2">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h1 ref={reviewRef} tabIndex={-1} id="rev-h" className="text-3xl font-extrabold tracking-[-0.02em] focus:outline-none">
                    Check the details
                  </h1>
                  <p className="mt-1.5 text-[15px] text-muted">
                    {cur.notice || "Compare each field with the document and fix anything that's wrong."}
                  </p>
                </div>
                <button onClick={reset} className="shrink-0 pt-2 text-sm font-medium text-muted hover:text-ink">Start over</button>
              </div>

              {cur.uncertain.length > 0 && (
                <p className="mt-4 rounded-lg bg-amber-wash px-3.5 py-2.5 text-sm">
                  {cur.uncertain.length === 1 ? "One field is" : `${cur.uncertain.length} fields are`} marked{" "}
                  <span className="font-semibold text-amber">Check</span> because{" "}
                  {cur.engine === "parser" ? "they couldn't be found in the document" : "the model wasn't sure about them"}.
                </p>
              )}

              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                {([
                  ["vendor", "Vendor", "Company name"],
                  ["invoice_no", "Invoice number", "e.g. INV-1042"],
                  ["date", "Invoice date", "YYYY-MM-DD"],
                  ["currency", "Currency", "e.g. USD"],
                ] as const).map(([k, label, ph]) => (
                  <label key={k} className="block text-sm font-semibold">
                    <span className="flex items-center justify-between">
                      {label}
                      {isUnsure(k) && <span className="text-xs font-semibold text-amber">Check</span>}
                    </span>
                    <input
                      className={`${field} ${isUnsure(k) ? unsureField : ""}`}
                      value={cur[k]}
                      placeholder={ph}
                      maxLength={k === "currency" ? 3 : undefined}
                      onChange={(e) => patch({ [k]: k === "currency" ? e.target.value.toUpperCase() : e.target.value })}
                    />
                  </label>
                ))}
              </div>

              {/* ---------- line items ---------- */}
              <div className="mt-8">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-lg font-bold">Line items</h2>
                  {isUnsure("lines") && <span className="text-xs font-semibold text-amber">Check</span>}
                </div>
                <div className="mt-3 overflow-x-auto">
                  <div className="min-w-[480px]">
                    <div className="grid grid-cols-[1fr_4.5rem_6.5rem_6.5rem_2rem] gap-2 pb-1.5 text-[13px] font-medium text-muted">
                      <span>Description</span><span>Qty</span><span>Unit price</span><span className="text-right">Amount</span><span />
                    </div>
                    <div className="space-y-2">
                      {cur.lines.map((l, i) => (
                        <div key={i} className="grid grid-cols-[1fr_4.5rem_6.5rem_6.5rem_2rem] items-center gap-2">
                          <input className={`${field} mt-0`} value={l.desc} placeholder="What was billed" aria-label={`Description, line ${i + 1}`}
                            onChange={(e) => patchLine(i, { desc: e.target.value })} />
                          <input className={`${field} mt-0 ${l.qty > 0 ? "" : "!border-red"}`} type="number" step="any" min="0" inputMode="decimal"
                            value={Number.isFinite(l.qty) ? l.qty : ""} aria-label={`Quantity, line ${i + 1}`} aria-invalid={!(l.qty > 0)}
                            onChange={(e) => patchLine(i, { qty: e.target.value === "" ? NaN : Number(e.target.value) })} />
                          <input className={`${field} mt-0`} type="number" step="any" min="0" inputMode="decimal"
                            value={Number.isFinite(l.unit) ? l.unit : ""} aria-label={`Unit price, line ${i + 1}`}
                            onChange={(e) => patchLine(i, { unit: e.target.value === "" ? NaN : Number(e.target.value) })} />
                          <span className="text-right text-[15px] font-medium">{plain((l.qty || 0) * (l.unit || 0))}</span>
                          <button aria-label={`Remove line ${i + 1}`} title="Remove line"
                            className="flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-red-wash hover:text-red"
                            onClick={() => setCur({ ...cur, lines: cur.lines.filter((_, k) => k !== i) })}>
                            <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
                          </button>
                        </div>
                      ))}
                    </div>
                    <button className={`${link} mt-3 text-[15px]`}
                      onClick={() => setCur({ ...cur, lines: [...cur.lines, { desc: "", qty: 1, unit: 0 }] })}>
                      Add a line
                    </button>
                  </div>
                </div>
              </div>

              {/* ---------- the tally tape ---------- */}
              <div className="tape mt-8 rounded-t-xl px-5 pb-6 pt-5 sm:px-6" aria-labelledby="tally-h">
                <h2 id="tally-h" className="text-sm font-semibold text-muted">Adding it up</h2>
                <div className="mt-3 space-y-1.5 text-[15px]">
                  {cur.lines.length === 0 && <p className="text-muted">No lines yet.</p>}
                  {cur.lines.map((l, i) => (
                    <div key={i} className="tape-row">
                      <span className="truncate text-muted">
                        {l.qty || 0} × {plain(l.unit || 0)}
                        <span className="ml-2 text-ink">{l.desc || "Untitled line"}</span>
                      </span>
                      <span>{plain((l.qty || 0) * (l.unit || 0))}</span>
                    </div>
                  ))}
                </div>
                <div className="tape-rule my-3" />
                <div className="tape-row text-[15px] font-semibold">
                  <span>Lines add up to</span>
                  <span>{plain(linesSum)}</span>
                </div>
                <label className="tape-row mt-2 items-center text-[15px] font-semibold">
                  <span className="flex items-center gap-2">
                    Total on the invoice
                    {isUnsure("total") && <span className="text-xs text-amber">Check</span>}
                  </span>
                  <input
                    className={`w-32 rounded-md border border-rule bg-surface px-2.5 py-1.5 text-right text-[15px] font-semibold focus:border-ledger focus:outline-none focus:ring-2 focus:ring-ledger/25 ${isUnsure("total") ? unsureField : ""}`}
                    type="number" step="any" inputMode="decimal"
                    value={Number.isFinite(cur.total) ? cur.total : ""}
                    onChange={(e) => patch({ total: e.target.value === "" ? NaN : Number(e.target.value) })}
                  />
                </label>

                <div role="status" className="mt-5 flex items-center gap-4 border-t border-rule pt-5">
                  <span
                    key={matches ? "eq" : noLines || badQty ? "x" : "ne"}
                    className={`verdict flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-4xl font-extrabold leading-none ${
                      matches ? "bg-mint text-ledger" : noLines || badQty ? "bg-red-wash text-red" : "bg-amber-wash text-amber"
                    }`}
                    aria-hidden
                  >
                    {matches ? "=" : noLines || badQty ? "!" : "≠"}
                  </span>
                  <div className="min-w-0">
                    <p className="text-lg font-bold">
                      {noLines
                        ? "Add at least one line"
                        : badQty
                          ? "Every line needs a quantity above 0"
                          : matches
                            ? "It adds up"
                            : `Off by ${money(Math.abs(diff), cur.currency)}`}
                    </p>
                    <p className="text-sm text-muted">
                      {noLines || badQty
                        ? "Every line needs a quantity above 0 and a price, and the invoice needs a total."
                        : matches
                          ? "This invoice will be saved as accepted."
                          : `The invoice total is ${diff > 0 ? "higher" : "lower"} than its lines. Correct whichever is wrong, or save it for review.`}
                    </p>
                    {!matches && !noLines && !badQty && (
                      <button onClick={() => patch({ total: Math.round(linesSum * 100) / 100 })} className={`${link} mt-1.5 text-sm`}>
                        Set the total to {plain(linesSum)}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button onClick={onSave} disabled={noLines || badQty || saving} className={btnPrimary}>
                  {saving && <Spinner />}
                  {matches ? "Save as accepted" : "Save for review"}
                </button>
                <button onClick={reset} className={btnQuiet}>Discard</button>
              </div>
            </div>
          </section>
        )}

        {/* ---------- saved invoices ---------- */}
        <section className="mt-16 sm:mt-20" aria-labelledby="saved-h">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-0">
            <div>
              <h2 id="saved-h" className="text-2xl font-extrabold tracking-[-0.015em]">Saved invoices</h2>
              {saved.length > 0 && (
                <div role="tablist" aria-label="Filter saved invoices" className="mt-4 flex gap-6">
                  {(["all", "Accepted", "Needs review"] as const).map((f) => (
                    <button
                      key={f}
                      role="tab"
                      aria-selected={filter === f}
                      onClick={() => setFilter(f)}
                      className={`-mb-px flex items-baseline gap-1.5 border-b-2 pb-3 text-[15px] font-semibold transition-colors ${
                        filter === f ? "border-ledger text-ink" : "border-transparent text-muted hover:text-ink"
                      }`}
                    >
                      {f === "all" ? "All" : f}
                      <span className={`text-sm font-medium ${f === "Needs review" && counts[f] > 0 ? "text-amber" : "text-muted"}`}>
                        {counts[f]}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {saved.length > 0 && (
              <div className="mb-2.5 flex flex-wrap items-center gap-3">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search vendor or number"
                  aria-label="Search saved invoices"
                  className="w-full rounded-lg sm:w-56 border border-rule bg-surface px-3 py-2 text-[15px] focus:border-ledger focus:outline-none focus:ring-2 focus:ring-ledger/25"
                />
                <button onClick={onExport} className={btnQuiet}>Export CSV</button>
              </div>
            )}
          </div>

          {saved.length === 0 ? (
            <div className="mt-6 rounded-2xl border border-dashed border-rule px-6 py-12 text-center">
              <p className="text-lg font-semibold">Nothing saved yet</p>
              <p className="mt-1 text-[15px] text-muted">
                Read an invoice above and save it. It will be listed here{browserOnly ? ", on this device only" : ""}.
              </p>
            </div>
          ) : shown.length === 0 ? (
            <p className="py-10 text-center text-[15px] text-muted">No invoices match. Try another search or filter.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-[15px]">
                <thead className="text-[13px] text-muted">
                  <tr>
                    <th className="py-3 pr-4 font-medium">Vendor</th>
                    <th className="pr-4 font-medium">Invoice</th>
                    <th className="pr-4 font-medium">Date</th>
                    <th className="pr-4 text-right font-medium">Total</th>
                    <th className="pr-4 font-medium">Status</th>
                    <th className="w-10"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const ok = r.status === "Accepted";
                    return (
                      <tr key={r.id} className="group border-t border-rule">
                        <td className="py-3.5 pr-4 font-semibold">{r.vendor || <span className="text-muted">Unknown vendor</span>}</td>
                        <td className="pr-4 text-muted">{r.invoice_no || "—"}</td>
                        <td className="pr-4 text-muted">{r.date || "—"}</td>
                        <td className="pr-4 text-right font-semibold">{money(r.total, r.currency)}</td>
                        <td className="pr-4">
                          <span className={`inline-flex items-center gap-2 text-sm font-semibold ${ok ? "text-ledger" : "text-amber"}`}>
                            <span className={`h-2 w-2 rounded-full ${ok ? "bg-ledger" : "bg-amber"}`} aria-hidden />
                            {r.status}
                          </span>
                        </td>
                        <td className="text-right">
                          <button
                            onClick={() => onDelete(r)}
                            aria-label={`Delete ${r.vendor} ${r.invoice_no}`}
                            title="Delete"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted opacity-60 transition hover:bg-red-wash hover:text-red hover:opacity-100 focus:opacity-100 group-hover:opacity-100"
                          >
                            <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden>
                              <path d="M4 6h12M8 6V4.5h4V6m-6 0 .7 9.5a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L14 6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-ink/80">
                    <td className="py-3.5 pr-4 align-top font-semibold" colSpan={3}>
                      {shown.length} {shown.length === 1 ? "invoice" : "invoices"}
                    </td>
                    <td className="py-3.5 pr-4 text-right align-top font-bold">
                      {totalsByCurrency.map(([c, t]) => (
                        <div key={c}>{money(t, c)}</div>
                      ))}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-rule">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-sm text-muted">
          <span>
            {browserOnly
              ? "Invoices are read in your browser and saved on this device. Nothing is uploaded."
              : gemini
                ? "Documents are sent to Google Gemini for reading. Use sample or non-sensitive invoices."
                : "Invoices are read by the built-in reader on the server."}
          </span>
          <a href="https://github.com/valentinakiyungi/invoice-desk" className="hover:text-ink">Source on GitHub</a>
        </div>
      </footer>

      {toast && (
        <div role="status" className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-4 rounded-xl bg-ink px-5 py-3 text-[15px] font-medium text-paper shadow-[0_12px_32px_-12px_rgba(19,34,28,.55)]">
          {toast.msg}
          {toast.undo && (
            <button onClick={toast.undo} className="font-bold text-mint underline underline-offset-4">Undo</button>
          )}
        </div>
      )}
    </div>
  );
}
