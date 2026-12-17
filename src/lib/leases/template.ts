/**
 * Owner-written document templates with {{merge_fields}}. SkipPM ships no sample
 * documents: every template is written by the owner, alone or with Skip's help.
 */

export const MERGE_FIELDS = [
  "date", "owner_name", "tenant_names", "property_name", "property_address", "unit_label",
  "start_date", "end_date", "rent", "rent_due_day", "deposit", "late_fee", "grace_days", "state", "balance_due",
] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];

/** Replaces {{field}} placeholders. Unknown fields are left visible so the owner notices them. */
export function renderTemplate(body: string, values: Partial<Record<MergeField, string>> & Record<string, string | undefined>): string {
  return body.replace(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/g, (match, key: string) =>
    Object.hasOwn(values, key) && values[key] !== undefined ? values[key]! : match);
}

export const TEMPLATE_CATEGORIES = [
  ["lease", "Lease"],
  ["renewal", "Renewal / extension"],
  ["addendum", "Addendum"],
  ["termination", "Termination / non-renewal"],
  ["notice", "Notice"],
  ["rent", "Rent letter"],
  ["move_in_out", "Move-in / move-out"],
  ["other", "Other"],
] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number][0];

export function isTemplateCategory(v: unknown): v is TemplateCategory {
  return TEMPLATE_CATEGORIES.some(([k]) => k === v);
}

export function categoryLabel(v: string): string {
  return TEMPLATE_CATEGORIES.find(([k]) => k === v)?.[1] ?? "Other";
}

/**
 * The owner's own {{fields}} in a template: placeholders that don't fill in from
 * the lease, asked for when a document is created. In order, without repeats.
 */
export function customFields(body: string): string[] {
  const known = new Set<string>(MERGE_FIELDS);
  const out: string[] = [];
  for (const m of body.matchAll(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/g)) {
    if (!known.has(m[1]) && !out.includes(m[1])) out.push(m[1]);
  }
  return out.slice(0, 30);
}

/** "pay_by_date" -> "Pay by date" */
export function fieldLabel(name: string): string {
  const s = name.replace(/_/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
