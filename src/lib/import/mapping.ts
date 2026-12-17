/**
 * Turns a CSV exported from TurboTenant, RentRedi, Avail or a spreadsheet into
 * rows of properties, units, tenants and leases. Column names differ between
 * tools, so each field has a list of header aliases, and the owner can fix any
 * guess in the import screen before anything is saved.
 */
import { US_STATES, STATE_CODES } from "../address/states";
import { EXCLUDED_STATES, notServedMessage } from "../launch-states";

export const IMPORT_FIELDS = [
  { key: "property_name", label: "Property name", aliases: ["property name", "property", "property nickname", "nickname", "building", "rental name", "rental"] },
  { key: "full_address", label: "Full address (one column)", aliases: ["full address", "property address", "rental address", "address full", "location"] },
  { key: "address_line1", label: "Street address", aliases: ["street", "street address", "address", "address 1", "address line 1", "address1", "street 1"] },
  { key: "city", label: "City", aliases: ["city", "town"] },
  { key: "state", label: "State", aliases: ["state", "st", "province", "region"] },
  { key: "postal_code", label: "ZIP", aliases: ["zip", "zip code", "zipcode", "postal code", "postal", "postcode"] },
  { key: "unit", label: "Unit", aliases: ["unit", "unit name", "unit number", "unit #", "unit no", "apt", "apartment", "suite", "address 2", "address line 2", "address2"] },
  { key: "bedrooms", label: "Bedrooms", aliases: ["bedrooms", "beds", "bed", "br"] },
  { key: "bathrooms", label: "Bathrooms", aliases: ["bathrooms", "baths", "bath", "ba"] },
  { key: "square_feet", label: "Square feet", aliases: ["square feet", "sq ft", "sqft", "square footage", "size"] },
  { key: "tenant_name", label: "Tenant full name", aliases: ["tenant", "tenant name", "renter", "renter name", "resident", "resident name", "name", "full name", "tenants"] },
  { key: "first_name", label: "Tenant first name", aliases: ["first name", "tenant first name", "renter first name", "first"] },
  { key: "last_name", label: "Tenant last name", aliases: ["last name", "tenant last name", "renter last name", "last", "surname"] },
  { key: "email", label: "Tenant email", aliases: ["email", "tenant email", "renter email", "email address", "e-mail"] },
  { key: "phone", label: "Tenant phone", aliases: ["phone", "tenant phone", "renter phone", "phone number", "mobile", "cell", "mobile phone"] },
  { key: "rent", label: "Monthly rent", aliases: ["rent", "monthly rent", "rent amount", "lease rent", "rent price", "amount", "current rent"] },
  { key: "market_rent", label: "Market rent (vacant units)", aliases: ["market rent", "target rent", "asking rent", "listing price", "list price"] },
  { key: "lease_start", label: "Lease start", aliases: ["lease start", "lease start date", "start date", "start", "move in", "move-in", "move in date", "move-in date", "lease from"] },
  { key: "lease_end", label: "Lease end", aliases: ["lease end", "lease end date", "end date", "end", "move out", "move-out", "lease to", "expiration", "lease expiration"] },
  { key: "deposit", label: "Security deposit", aliases: ["deposit", "security deposit", "deposit amount", "deposit held"] },
  { key: "rent_due_day", label: "Rent due day", aliases: ["due day", "rent due day", "rent due", "due date", "day due"] },
  { key: "balance", label: "Balance owed today", aliases: ["balance", "balance due", "current balance", "amount owed", "past due", "outstanding", "outstanding balance", "open balance"] },
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];
/** Field key per CSV column index; null means ignore that column. */
export type ColumnMapping = (ImportField | null)[];

export const IMPORT_SOURCES = {
  turbotenant: { label: "TurboTenant", help: "In TurboTenant, open Properties (and Renters/Leases), choose Export, and download the CSV." },
  rentredi: { label: "RentRedi", help: "In RentRedi, open Properties or Tenants and use Export to CSV. A report export works too." },
  avail: { label: "Avail", help: "In Avail, open your Properties or Leases list and download it as CSV, or copy it into a spreadsheet." },
  spreadsheet: { label: "Spreadsheet", help: "Save your spreadsheet as CSV. Use our template if you're starting fresh." },
} as const;
export type ImportSource = keyof typeof IMPORT_SOURCES;

const norm = (s: string) => s.toLowerCase().replace(/[_\-.:()#]+/g, " ").replace(/\s+/g, " ").trim();

/** Best guess of the field for each header. Exact alias matches win; each field is used once. */
export function guessMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = headers.map(() => null);
  const used = new Set<ImportField>();
  const tryPass = (match: (h: string, alias: string) => boolean) => {
    headers.forEach((raw, i) => {
      if (mapping[i]) return;
      const h = norm(raw);
      for (const f of IMPORT_FIELDS) {
        if (used.has(f.key)) continue;
        if (f.aliases.some((a) => match(h, norm(a)))) { mapping[i] = f.key; used.add(f.key); return; }
      }
    });
  };
  tryPass((h, a) => h === a);
  tryPass((h, a) => a.length > 3 && (h.startsWith(a + " ") || h.endsWith(" " + a)));
  return mapping;
}

export interface ImportRow {
  line: number;
  propertyName: string;
  address: { line1: string; city: string; state: string; postalCode: string };
  unit: string;
  bedrooms: number | null;
  bathrooms: number | null;
  squareFeet: number | null;
  marketRentCents: number | null;
  tenant: { firstName: string; lastName: string; email: string | null; phone: string | null } | null;
  lease: { startDate: string; endDate: string | null; rentCents: number; depositCents: number; dueDay: number; balanceCents: number } | null;
  errors: string[];
  warnings: string[];
}

const STATE_BY_NAME = new Map(US_STATES.map(([code, name]) => [name.toLowerCase(), code]));

export function toStateCode(v: string): string | null {
  const s = v.trim();
  if (STATE_CODES.has(s.toUpperCase())) return s.toUpperCase();
  return STATE_BY_NAME.get(s.toLowerCase().replace(/\./g, "")) ?? null;
}

/** "$1,250.00", "1250", "(50.00)" and "-50" all parse; returns cents or null. */
export function toCents(v: string): number | null {
  const s = v.trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || s.includes("-");
  const digits = s.replace(/[^0-9.]/g, "");
  if (!digits || !/^\d*\.?\d*$/.test(digits)) return null;
  const cents = Math.round(Number(digits) * 100);
  if (!Number.isFinite(cents)) return null;
  return negative ? -cents : cents;
}

/** Accepts 2027-01-31, 1/31/2027, 01/31/27 and 31-Jan-2027 style dates. Returns YYYY-MM-DD or null. */
export function toIsoDate(v: string): string | null {
  const s = v.trim();
  if (!s) return null;
  let y: number, m: number, d: number;
  let match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else if ((match = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/))) {
    [m, d, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (y < 100) y += 2000;
  } else {
    if (!/[a-z]{3}/i.test(s)) return null;
    const t = Date.parse(s.includes(":") ? s : `${s} 12:00 UTC`);
    if (Number.isNaN(t)) return null;
    const dt = new Date(t);
    [y, m, d] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()];
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** "123 Main St, Apt 2, Springfield, IL 62701" → parts. Unit is returned when present. */
export function splitAddress(v: string): { line1: string; unit: string; city: string; state: string; postalCode: string } | null {
  const m = v.trim().match(/^(.+?),\s*(?:(.+?),\s*)?([^,]+?),\s*([A-Za-z .]+?)\s+(\d{5})(?:-\d{4})?$/);
  if (!m) return null;
  const state = toStateCode(m[4]);
  if (!state) return null;
  return { line1: m[1].trim(), unit: (m[2] ?? "").replace(/^(apt|unit|suite|ste|#)\.?\s*/i, "").trim(), city: m[3].trim(), state, postalCode: m[5] };
}

function splitName(full: string): [string, string] {
  const s = full.trim().replace(/\s+/g, " ");
  if (s.includes(",")) {
    const [last, first] = s.split(",", 2).map((p) => p.trim());
    return [first, last];
  }
  const parts = s.split(" ");
  return parts.length === 1 ? [parts[0], ""] : [parts.slice(0, -1).join(" "), parts[parts.length - 1]];
}

function toNumber(v: string, max: number): number | null {
  const n = Number(v.replace(/[^0-9.]/g, ""));
  return v.trim() && Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

function toDueDay(v: string): number | null {
  const s = v.trim();
  if (!s) return null;
  const iso = /[/-]/.test(s) ? toIsoDate(s) : null;
  const n = iso ? Number(iso.slice(8, 10)) : Number(s.replace(/(st|nd|rd|th)$/i, ""));
  return Number.isInteger(n) && n >= 1 && n <= 31 ? Math.min(n, 28) : null;
}

/** Normalizes data rows (header row excluded) with the given mapping. */
export function normalizeRows(rows: string[][], mapping: ColumnMapping, firstLine = 2): ImportRow[] {
  return rows.map((cells, idx) => {
    const get = (f: ImportField) => {
      const i = mapping.indexOf(f);
      return i >= 0 ? (cells[i] ?? "").trim() : "";
    };
    const errors: string[] = [];
    const warnings: string[] = [];

    let line1 = get("address_line1");
    let city = get("city");
    let stateRaw = get("state");
    let postal = get("postal_code");
    let unit = get("unit");
    const full = get("full_address");
    if (full && (!line1 || !city || !stateRaw || !postal)) {
      const parts = splitAddress(full);
      if (parts) {
        line1 ||= parts.line1; city ||= parts.city; stateRaw ||= parts.state; postal ||= parts.postalCode;
        unit ||= parts.unit;
      }
    }
    // Some exports put the unit on the street line: "12 Oak St Unit 3".
    if (!unit) {
      const m = line1.match(/^(.*?)(?:,?\s+(?:apt|unit|suite|ste|#)\.?\s*#?\s*([\w-]+))$/i);
      if (m) { line1 = m[1].trim(); unit = m[2]; }
    }
    const state = stateRaw ? toStateCode(stateRaw) : null;
    if (!line1) errors.push("Missing street address");
    if (!city) errors.push("Missing city");
    if (!state) errors.push(stateRaw ? `Unknown state "${stateRaw}"` : "Missing state");
    else if (EXCLUDED_STATES.has(state)) errors.push(notServedMessage(state));
    const zip = postal.match(/^\d{5}/)?.[0] ?? (/^\d{4}$/.test(postal) ? `0${postal}` : "");
    if (!zip) errors.push(postal ? `ZIP "${postal}" isn't 5 digits` : "Missing ZIP");

    let first = get("first_name");
    let last = get("last_name");
    const fullName = get("tenant_name");
    if (fullName && (!first || !last)) {
      const [f, l] = splitName(fullName.split(/\s*[;&/]\s*|\s+and\s+/i)[0]);
      first ||= f; last ||= l;
      if (/[;&/]|\sand\s/i.test(fullName)) warnings.push("Only the first tenant listed was imported; add co-tenants on the lease");
    }
    const email = get("email").toLowerCase() || null;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) warnings.push(`Email "${email}" looks wrong and was skipped`);
    const tenant = first || last
      ? { firstName: first || "(unknown)", lastName: last || "(unknown)", email: email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null, phone: get("phone") || null }
      : null;

    let lease: ImportRow["lease"] = null;
    const rentCents = toCents(get("rent"));
    const startRaw = get("lease_start");
    if (tenant) {
      const startDate = toIsoDate(startRaw);
      const endRaw = get("lease_end");
      const endDate = toIsoDate(endRaw);
      if (!rentCents || rentCents <= 0) errors.push("Tenant has no monthly rent");
      if (!startDate) errors.push(startRaw ? `Can't read lease start "${startRaw}"` : "Tenant has no lease start date");
      if (endRaw && !endDate && !/month|mtm|n\/a/i.test(endRaw)) warnings.push(`Can't read lease end "${endRaw}"; imported as month-to-month`);
      if (startDate && endDate && endDate < startDate) errors.push("Lease ends before it starts");
      const dueRaw = get("rent_due_day");
      const dueDay = toDueDay(dueRaw);
      if (dueRaw && dueDay === null) warnings.push(`Can't read rent due day "${dueRaw}"; using the 1st`);
      if (dueDay !== null && Number(dueRaw.replace(/\D/g, "")) > 28) warnings.push("Rent due after the 28th is set to the 28th");
      const depositCents = toCents(get("deposit")) ?? 0;
      if (depositCents < 0) errors.push("Deposit can't be negative");
      if (rentCents && rentCents > 0 && startDate && !(startDate && endDate && endDate < startDate) && depositCents >= 0) {
        lease = { startDate, endDate, rentCents, depositCents, dueDay: dueDay ?? 1, balanceCents: toCents(get("balance")) ?? 0 };
      }
    }

    const marketRentCents = toCents(get("market_rent")) ?? (!tenant ? rentCents : null);
    return {
      line: firstLine + idx,
      propertyName: get("property_name") || line1,
      address: { line1, city, state: state ?? "", postalCode: zip },
      unit: unit || "Main",
      bedrooms: toNumber(get("bedrooms"), 50),
      bathrooms: toNumber(get("bathrooms"), 50),
      squareFeet: (() => { const n = toNumber(get("square_feet"), 1_000_000); return n && n > 0 ? Math.round(n) : null; })(),
      marketRentCents: marketRentCents && marketRentCents > 0 ? marketRentCents : null,
      tenant,
      lease,
      errors,
      warnings,
    };
  });
}

/** Key that identifies a property across rows, ignoring case and punctuation. */
export const propertyKey = (r: Pick<ImportRow, "address">) =>
  `${norm(r.address.line1)}|${r.address.postalCode}`;

export interface ImportSummary { properties: number; units: number; tenants: number; leases: number; skipped: number }

/** What an import would create, counting each property and unit once. */
export function summarize(rows: ImportRow[]): ImportSummary {
  const ok = rows.filter((r) => !r.errors.length);
  const props = new Set(ok.map(propertyKey));
  const units = new Set(ok.map((r) => `${propertyKey(r)}|${norm(r.unit)}`));
  return {
    properties: props.size,
    units: units.size,
    tenants: ok.filter((r) => r.tenant).length,
    leases: ok.filter((r) => r.lease).length,
    skipped: rows.length - ok.length,
  };
}

export const TEMPLATE_HEADERS = [
  "Property name", "Street address", "Unit", "City", "State", "ZIP", "Bedrooms", "Bathrooms", "Square feet",
  "Tenant first name", "Tenant last name", "Tenant email", "Tenant phone",
  "Monthly rent", "Lease start", "Lease end", "Security deposit", "Rent due day", "Balance owed today", "Market rent",
];

export const TEMPLATE_CSV = [
  TEMPLATE_HEADERS.join(","),
  `Oak Duplex,12 Oak St,A,Columbus,OH,43201,2,1,900,Jordan,Lee,jordan@example.com,614-555-0100,"1,250.00",2025-08-01,2026-07-31,"1,250.00",1,0,`,
  `Oak Duplex,12 Oak St,B,Columbus,OH,43201,2,1,900,,,,,,,,,,,"1,300.00"`,
  `Elm House,48 Elm Ave,,Dayton,OH,45402,3,2,1400,Sam,Rivera,sam@example.com,,"1,600",3/1/2024,,"1,600",5,150,`,
].join("\n") + "\n";
