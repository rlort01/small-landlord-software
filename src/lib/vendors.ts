/** IRS Form W-9 federal tax classifications. */
export const TAX_CLASSIFICATIONS = {
  individual: "Individual / sole proprietor",
  single_member_llc: "Single-member LLC",
  c_corporation: "C corporation",
  s_corporation: "S corporation",
  partnership: "Partnership",
  llc: "LLC (taxed as partnership or corp.)",
  trust_estate: "Trust / estate",
  other: "Other",
} as const;

/**
 * 1099-NEC filing threshold for payments in a calendar year: $600 through
 * 2025, $2,000 from 2026 (One Big Beautiful Bill Act; indexed for inflation
 * after 2026, so revisit this each year).
 */
export function necThresholdCents(year: number): number {
  return year >= 2026 ? 200000 : 60000;
}
