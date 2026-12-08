/**
 * Bank statement import: CSV (any bank's "download transactions" export) and
 * OFX/QFX (Quicken/QuickBooks Web Connect). Pure functions, unit-tested.
 * Amounts follow the bank's view: positive = money in, negative = money out.
 */

export interface ImportedTxn {
  postedOn: string; // YYYY-MM-DD
  amountCents: number;
  description: string;
  externalId: string;
}

export class ImportError extends Error {}

/** RFC 4180-ish CSV parser: quoted fields, escaped quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

/** "$1,234.56" → 123456; "(12.00)" and "-12" → -1200; "12.00 CR"/"DR" honored. */
export function parseAmount(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  if (/\s*DR$/i.test(s)) { sign = -1; s = s.replace(/\s*DR$/i, ""); }
  s = s.replace(/\s*CR$/i, "");
  s = s.replace(/[$,\s]/g, "");
  if (s.startsWith("-")) { sign *= -1; s = s.slice(1); } else if (s.startsWith("+")) s = s.slice(1);
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  return sign * (Number(w) * 100 + Number(f.padEnd(2, "0")));
}

/** Accepts 2026-12-08, 12/08/2026, 12/8/26, 20261208. Returns YYYY-MM-DD or null. */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  let mt: RegExpMatchArray | null;
  if ((mt = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [y, m, d] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
  else if ((mt = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/))) {
    [m, d, y] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
    if (y < 100) y += 2000;
  } else if ((mt = s.match(/^(\d{4})(\d{2})(\d{2})/))) [y, m, d] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** Small stable hash for building ids for rows that have none (CSV). */
export function hashId(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

const find = (headers: string[], ...names: RegExp[]) => headers.findIndex((h) => names.some((n) => n.test(h)));

export function importCsv(text: string): ImportedTxn[] {
  const rows = parseCsv(text);
  // Some banks put a few summary lines above the real header: find the first row with a date column.
  const headerAt = rows.findIndex((r) => r.some((c) => /date/i.test(c)));
  if (headerAt < 0) throw new ImportError("Couldn't find a header row with a Date column.");
  const headers = rows[headerAt].map((h) => h.trim().toLowerCase());
  const date = find(headers, /^(transaction |posted |post(ing)? )?date$/, /date/);
  const desc = find(headers, /^description$/, /payee|merchant|name|memo|details|description/);
  const amount = find(headers, /^amount$/, /amount/);
  const debit = find(headers, /^(debit|withdrawals?|money out|debit amount)$/);
  const credit = find(headers, /^(credit|deposits?|money in|credit amount)$/);
  if (desc < 0) throw new ImportError("Couldn't find a Description column.");
  if (amount < 0 && (debit < 0 || credit < 0)) throw new ImportError("Couldn't find an Amount column (or Debit and Credit columns).");
  const useSplit = debit >= 0 && credit >= 0 && (amount < 0 || amount === debit || amount === credit);

  const seen = new Map<string, number>();
  const out: ImportedTxn[] = [];
  for (const r of rows.slice(headerAt + 1)) {
    const postedOn = parseDate(r[date] ?? "");
    if (!postedOn) continue;
    let cents: number | null;
    if (useSplit) {
      const out$ = parseAmount(r[debit] ?? "");
      const in$ = parseAmount(r[credit] ?? "");
      cents = (in$ ? Math.abs(in$) : 0) - (out$ ? Math.abs(out$) : 0);
    } else cents = parseAmount(r[amount] ?? "");
    if (!cents) continue;
    const description = (r[desc] ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || "(no description)";
    const key = `${postedOn}|${cents}|${description.toLowerCase()}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    out.push({ postedOn, amountCents: cents, description, externalId: `csv:${hashId(`${key}|${n}`)}` });
  }
  if (!out.length) throw new ImportError("No transactions found in that file.");
  return out;
}

export function importOfx(text: string): ImportedTxn[] {
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  const tag = (b: string, name: string) => b.match(new RegExp(`<${name}>([^<\\r\\n]*)`, "i"))?.[1]?.trim() ?? "";
  const out: ImportedTxn[] = [];
  for (const b of blocks) {
    const postedOn = parseDate(tag(b, "DTPOSTED"));
    const cents = parseAmount(tag(b, "TRNAMT"));
    if (!postedOn || !cents) continue;
    const name = decodeEntities(tag(b, "NAME"));
    const memo = decodeEntities(tag(b, "MEMO"));
    const description = [name, memo && memo !== name ? memo : ""].filter(Boolean).join(" · ").slice(0, 300) || "(no description)";
    const fitid = tag(b, "FITID");
    out.push({ postedOn, amountCents: cents, description, externalId: fitid ? `ofx:${fitid.slice(0, 200)}` : `ofx:${hashId(`${postedOn}|${cents}|${description}`)}` });
  }
  if (!out.length) throw new ImportError("No transactions found in that file.");
  return out;
}

function decodeEntities(s: string) {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

export function importBankFile(name: string, text: string): ImportedTxn[] {
  if (/\.(ofx|qfx|qbo)$/i.test(name) || /<OFX>/i.test(text.slice(0, 2000))) return importOfx(text);
  return importCsv(text);
}

export interface LedgerCandidate { journalEntryId: string; entryDate: string; netCents: number; description: string }

/**
 * Books entries that could be this bank transaction: same amount on the same
 * bank account, within `days` of the bank date. Closest date first.
 */
export function matchCandidates(txn: { postedOn: string; amountCents: number }, candidates: LedgerCandidate[], days = 5): LedgerCandidate[] {
  const t = Date.parse(`${txn.postedOn}T00:00:00Z`);
  const gap = (c: LedgerCandidate) => Math.abs(Date.parse(`${c.entryDate}T00:00:00Z`) - t) / 86_400_000;
  return candidates
    .filter((c) => c.netCents === txn.amountCents && gap(c) <= days)
    .sort((a, b) => gap(a) - gap(b));
}
