/*
 * Built-in invoice parser that runs in the browser.
 *
 * A TypeScript port of backend/rules.py, used when the app is hosted as a
 * static site (GitHub Pages) without a backend. It reads plain text with
 * regular expressions and simple heuristics, never invents values, and lists
 * anything it cannot find in `uncertain` so the reviewer checks it.
 */
import type { Extracted, LineItem } from "./api";

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const MON = "(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?";
const DATE_SRC = `(\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[/.\\-]\\d{1,2}[/.\\-]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?\\s+${MON},?\\s+\\d{4}|${MON}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})`;
const DATE_RE = new RegExp(DATE_SRC, "i");
const DATE_RE_G = new RegExp(DATE_SRC, "gi");
const DATE_FULL = new RegExp(`^${DATE_SRC}$`, "i");
const CODES = ["USD", "EUR", "GBP", "JPY", "INR", "RUB", "KES", "UGX", "TZS", "NGN", "ZAR", "CAD", "AUD", "CHF", "CNY", "AED", "SEK", "NOK", "DKK", "PLN", "BRL", "MXN"];
const CODES_RE = new RegExp(`\\b(${CODES.join("|")})\\b`, "g");
const SYMBOLS: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", "₽": "RUB" };
const MONEY = "\\(?-?(?:[$€£¥₹₽]\\s?)?\\d(?:[\\d,.]*\\d)?\\)?";
const MONEY_G = /\(?-?(?:[$€£¥₹₽]\s?)?\d(?:[\d,.]*\d)?(?:\s?[$€£¥₹₽])?\)?(?!\s*%)(?![\d%])/g;

export const DATE_ORDER: "dmy" | "mdy" = process.env.NEXT_PUBLIC_DATE_ORDER === "mdy" ? "mdy" : "dmy";

/** '$2,400.00', '2.400,00', '12,50', '(45.00)' -> number. */
export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v).trim();
  const neg = s.startsWith("-") || (s.startsWith("(") && s.endsWith(")"));
  s = s.replace(/[^\d.,]/g, "");
  if (!s) return null;
  if (s.includes(",") && s.includes(".")) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (s.includes(",")) {
    const i = s.lastIndexOf(",");
    const tail = s.slice(i + 1);
    const head = s.slice(0, i);
    s = tail.length <= 2 && !head.includes(",") ? `${head}.${tail}` : s.replace(/,/g, "");
  }
  const n = parseFloat(s);
  if (Number.isNaN(n)) return null;
  return neg ? -n : n;
}

function iso(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

export function parseDate(text: string, order: "dmy" | "mdy" = DATE_ORDER): string | null {
  if (!text) return null;
  const s = text.trim().toLowerCase().replace(/,/g, " ").replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/\s+/g, " ");
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/);
  if (m) {
    const a = +m[1], b = +m[2];
    let y = +m[3];
    if (y < 100) y += 2000;
    let d: number, mo: number;
    if (a > 12) [d, mo] = [a, b];
    else if (b > 12) [mo, d] = [a, b];
    else if (order === "mdy") [mo, d] = [a, b];
    else [d, mo] = [a, b];
    return iso(y, mo, d);
  }
  m = s.match(/^(\d{1,2}) ([a-z]+)\.? (\d{4})$/);
  if (m && MONTHS[m[2].slice(0, 3)]) return iso(+m[3], MONTHS[m[2].slice(0, 3)], +m[1]);
  m = s.match(/^([a-z]+)\.? (\d{1,2}) (\d{4})$/);
  if (m && MONTHS[m[1].slice(0, 3)]) return iso(+m[3], MONTHS[m[1].slice(0, 3)], +m[2]);
  return null;
}

function findMoney(line: string): number[] {
  const cleaned = line.replace(CODES_RE, " ");
  const out: number[] = [];
  for (const m of cleaned.matchAll(MONEY_G)) {
    if (DATE_FULL.test(m[0].replace(/[()]/g, ""))) continue;
    const n = toNumber(m[0]);
    if (n !== null) out.push(n);
  }
  return out;
}
const explicitMoney = (t: string) => new RegExp(`[$€£¥₹₽]|\\b(${CODES.join("|")})\\b|\\d[.,]\\d{2}\\b`).test(t);

const TOTAL_LABELS: [number, RegExp][] = [
  [5, /\b(total\s+due|amount\s+due|balance\s+due|amount\s+payable|total\s+payable|grand\s+total)\b/i],
  [4, /\b(invoice\s+total|total\s+amount|total\s+\(?incl)/i],
  [3, /\b(?<!sub)(?<!sub-)(?<!sub )total\b(?!\s*(tax|vat|gst|excl|before))/i],
];
const SUBTOTAL_RE = /\bsub[\s-]?total\b|\btotal\s+(excl|before\s+tax)|\bnet\s+amount\b/i;
const TAX_RE = /\b(tax|vat|gst|hst|pst|sales\s+tax)\b/i;
const TAX_EXCL = /\b(id|number|no\.?|reg|registration|pin|tin|exempt)\b/i;
const NON_ITEM = /\b(total|subtotal|sub-total|tax|vat|gst|hst|balance|amount\s+due|paid|payment|discount\s+code|date|invoice|inv\s*#|phone|tel|fax|email|e-mail|www\.|http|account|iban|swift|bank|routing|bill\s+to|ship\s+to|sold\s+to|due|terms|po\s*#|p\.o\.|order\s+(no|number|#)|page\s+\d)\b/i;
const VENDOR_LABEL = /^\s*(from|vendor|seller|supplier|company|issued\s+by|billed\s+by|payee)\s*[:\-]\s*(.+)$/i;
const BILL_TO = /^\s*(bill(?:ed)?\s+to|sold\s+to|customer|client|invoice\s+to)\s*[:\-]?\s*(.*)$/i;
const INV_NO = /\b(?:invoice|inv|bill|reference|ref)\b\.?\s*(?:no\.?|number|num|#|id)?\s*[:#.]?\s*#?\s*([A-Z0-9][A-Z0-9\-/_]{1,})/gi;
const INV_DATE = /\b(invoice\s+date|date\s+of\s+issue|issue\s+date|issued(?:\s+on)?|dated|date)\b/i;
const DUE_DATE = /\b(due\s+date|payment\s+due|due\s+by|due\s+on|pay\s+by|due)\b/i;
const HEADER = /^(tax\s+)?invoice\b|^receipt\b|^bill\b|^statement\b|^quotation\b|^page\b/i;
const ITEM_PATTERNS = [
  new RegExp(`^(?<qty>\\d+(?:\\.\\d+)?)\\s*[x×]\\s+(?<desc>.+?)\\s*@\\s*(?<unit>${MONEY})(?:\\s*(?:each|ea\\.?|/\\s*\\w+))?\\s*(?:[=:]\\s*|\\s+)?(?<amt>${MONEY})?$`, "i"),
  new RegExp(`^(?<desc>.+?)\\s*[x×]\\s*(?<qty>\\d+(?:\\.\\d+)?)\\s*@\\s*(?<unit>${MONEY})(?:\\s*(?:each|ea\\.?))?\\s*(?:[=:]\\s*|\\s+)?(?<amt>${MONEY})?$`, "i"),
  new RegExp(`^(?<qty>\\d+(?:\\.\\d+)?)\\s+(?<desc>[^\\d@].*?)\\s*@\\s*(?<unit>${MONEY})(?:\\s*(?:each|ea\\.?))?\\s*(?:[=:]\\s*|\\s+)?(?<amt>${MONEY})?$`, "i"),
  new RegExp(`^(?<desc>.*?[A-Za-z].*?)\\s{2,}(?<qty>\\d+(?:\\.\\d+)?)\\s{2,}(?<unit>${MONEY})\\s{2,}(?<amt>${MONEY})$`),
  new RegExp(`^(?<qty>\\d+(?:\\.\\d+)?)\\s{2,}(?<desc>.*?[A-Za-z].*?)\\s{2,}(?<unit>${MONEY})\\s{2,}(?<amt>${MONEY})$`),
  new RegExp(`^(?<desc>.*?[A-Za-z].*?)\\s*(?:=|:|\\.{2,}|\\s{2,}|\\s-\\s|\\t)\\s*(?<amt>${MONEY})$`),
];

function vendor(lines: string[]): string | null {
  for (const l of lines.slice(0, 40)) {
    const m = l.match(VENDOR_LABEL);
    if (m && /[A-Za-z]/.test(m[2])) return m[2].trim();
  }
  for (const l of lines.slice(0, 8)) {
    const s = l.trim().replace(/^[*#=\-_ ]+|[*#=\-_ ]+$/g, "");
    if (!s || HEADER.test(s) || s.includes(":") || DATE_RE.test(s) || s.includes("@") || BILL_TO.test(s) || !/[A-Za-z]{2,}/.test(s)) continue;
    if ((s.match(/\d/g) || []).length > s.length / 3) continue;
    return s;
  }
  return null;
}

function invoiceNumber(lines: string[]): string | null {
  for (const l of lines.slice(0, 40)) {
    for (const m of l.matchAll(INV_NO)) {
      const c = m[1].replace(/[.,;:]+$/, "");
      if (/\d/.test(c) && !DATE_FULL.test(c)) return c;
    }
  }
  return null;
}

function currency(text: string): string {
  const m = text.match(/currency\s*[:\-]?\s*([A-Z]{3})/i);
  if (m && CODES.includes(m[1].toUpperCase())) return m[1].toUpperCase();
  const codes = text.match(CODES_RE);
  if (codes) {
    const count: Record<string, number> = {};
    codes.forEach((c) => (count[c] = (count[c] || 0) + 1));
    return Object.keys(count).sort((a, b) => count[b] - count[a])[0];
  }
  let best = "USD", n = 0;
  for (const [sym, code] of Object.entries(SYMBOLS)) {
    const k = text.split(sym).length - 1;
    if (k > n) { n = k; best = code; }
  }
  return best;
}

function invoiceDate(lines: string[]): string | null {
  let inv: string | null = null, due: string | null = null, first: string | null = null;
  lines.forEach((l, i) => {
    let found = l.match(DATE_RE_G);
    if (!found) {
      if ((DUE_DATE.test(l) || INV_DATE.test(l)) && i + 1 < lines.length && l.trim().length < 30) {
        const nxt = lines[i + 1].match(DATE_RE_G);
        if (!nxt) return;
        found = nxt.slice(0, 1) as RegExpMatchArray;
      } else return;
    }
    const d = parseDate(found[0]);
    if (!d) return;
    first = first || d;
    if (DUE_DATE.test(l) && !/invoice\s+date/i.test(l)) due = due || d;
    else if (INV_DATE.test(l)) inv = inv || d;
  });
  if (!inv && first && first !== due) inv = first;
  return inv;
}

function labeled(lines: string[], kind: "total" | "subtotal" | "tax"): number | null {
  let best: [number, number, number | null] = [-1, -1, null];
  lines.forEach((l, i) => {
    let prio: number;
    if (kind === "total") {
      if (SUBTOTAL_RE.test(l)) return;
      const hit = TOTAL_LABELS.find(([, rx]) => rx.test(l));
      if (!hit) return;
      prio = hit[0];
    } else if (kind === "subtotal") {
      if (!SUBTOTAL_RE.test(l)) return;
      prio = 1;
    } else {
      if (!TAX_RE.test(l) || TAX_EXCL.test(l) || /total/i.test(l)) return;
      prio = 1;
    }
    let amounts = findMoney(l.includes(":") ? l.split(":").slice(1).join(":") : l);
    if (!amounts.length && i + 1 < lines.length && !/[A-Za-z]{3,}/.test(lines[i + 1])) amounts = findMoney(lines[i + 1]);
    if (!amounts.length) return;
    if (prio > best[0] || (prio === best[0] && i > best[1])) best = [prio, i, amounts[amounts.length - 1]];
  });
  return best[2];
}

function taxLabel(lines: string[]): string {
  for (const l of lines) {
    if (TAX_RE.test(l) && !TAX_EXCL.test(l) && !/total/i.test(l) && !HEADER.test(l.trim()) && findMoney(l).length) {
      const label = l.trim().split(/[:$€£¥₹₽\d]/)[0].replace(/^[ \-:(]+|[ \-:(]+$/g, "");
      const pct = l.match(/\d+(?:[.,]\d+)?\s*%/);
      if (label) return pct && !label.includes(pct[0]) ? `${label} ${pct[0].replace(/\s/g, "")}` : label;
    }
  }
  return "Tax";
}

type RawItem = { desc: string; qty: number; unit: number | null; amount: number };

function lineItems(lines: string[]): RawItem[] {
  const items: RawItem[] = [];
  for (const raw of lines) {
    let line = raw.replace(CODES_RE, "").trim();
    const bullet = /^[-*•]\s+/.test(line);
    line = line.replace(/^[-*•]\s+/, "").trim().replace(/\s+(each|ea\.?)$/i, "");
    if (!line || !/\d/.test(line)) continue;
    if (NON_ITEM.test(line) && !bullet) continue;
    if (/\b(sub[\s-]?total|total|tax|vat|gst|balance|amount\s+due)\b/i.test(line) || DATE_RE.test(line)) continue;
    for (let idx = 0; idx < ITEM_PATTERNS.length; idx++) {
      const m = line.match(ITEM_PATTERNS[idx]);
      if (!m || !m.groups) continue;
      const g = m.groups;
      const desc = (g.desc || "").replace(/^[ \-=:.]+|[ \-=:.]+$/g, "");
      if (!/[A-Za-z]/.test(desc)) continue;
      if (idx === ITEM_PATTERNS.length - 1 && !(bullet || explicitMoney(g.amt || ""))) continue;
      const qty = toNumber(g.qty) || 1;
      const unit = toNumber(g.unit);
      let amt = toNumber(g.amt);
      if (amt === null && unit !== null) amt = Math.round(qty * unit * 100) / 100;
      if (amt === null) continue;
      items.push({ desc, qty, unit: unit === null && qty === 1 ? amt : unit, amount: amt });
      break;
    }
  }
  return items;
}

/** Parse invoice text into Invoice Desk's shape. */
export function parseInvoiceText(rawText: string): Extracted {
  const text = (rawText || "").replace(/\r\n?/g, "\n");
  const ne = text
    .split("\n")
    .map((l) => l.replace(/\t/g, "    ").replace(/\|/g, "  ").replace(/ /g, " ").trimEnd())
    .filter((l) => l.trim());

  const v = vendor(ne);
  const no = invoiceNumber(ne);
  const date = invoiceDate(ne);
  let total = labeled(ne, "total");
  const subtotal = labeled(ne, "subtotal");
  const tax = labeled(ne, "tax");

  const lines: LineItem[] = lineItems(ne).map((it) => {
    const qty = it.qty > 0 ? it.qty : 1;
    return { desc: it.desc, qty, unit: it.unit !== null ? it.unit : Math.round((it.amount / qty) * 10000) / 10000 };
  });

  // Invoice Desk has no tax field, so tax becomes its own line when the
  // document's own numbers show it belongs in the total.
  if (tax && lines.length) {
    const sum = lines.reduce((a, l) => a + l.qty * l.unit, 0);
    const base = subtotal ?? sum;
    if (total !== null && Math.abs(base + tax - total) < 0.01 && Math.abs(sum - base) < 0.01) {
      lines.push({ desc: taxLabel(ne), qty: 1, unit: tax });
    }
  }

  const uncertain: string[] = [];
  if (!v) uncertain.push("vendor");
  if (!no) uncertain.push("invoice_no");
  if (!date) uncertain.push("date");
  if (total === null) {
    uncertain.push("total");
    if (subtotal !== null) total = Math.round((subtotal + (tax || 0)) * 100) / 100;
    else if (lines.length) total = Math.round(lines.reduce((a, l) => a + l.qty * l.unit, 0) * 100) / 100;
  }
  if (!lines.length) uncertain.push("lines");

  return {
    vendor: v || "",
    invoice_no: no || "",
    date: date || "",
    currency: currency(text),
    lines,
    total: total ?? 0,
    uncertain,
    engine: "parser",
    notice: "",
  };
}
