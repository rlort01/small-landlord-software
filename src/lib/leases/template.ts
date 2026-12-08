/** Lease document templates with {{merge_fields}}. */

export const MERGE_FIELDS = [
  "date", "owner_name", "tenant_names", "property_name", "property_address", "unit_label",
  "start_date", "end_date", "rent", "rent_due_day", "deposit", "late_fee", "grace_days", "state",
] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];

/** Replaces {{field}} placeholders. Unknown fields are left visible so the owner notices them. */
export function renderTemplate(body: string, values: Partial<Record<MergeField, string>> & Record<string, string | undefined>): string {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (match, key: string) =>
    Object.hasOwn(values, key) && values[key] !== undefined ? values[key]! : match);
}

export const DEFAULT_LEASE_TEMPLATE = `RESIDENTIAL LEASE AGREEMENT

Date: {{date}}

Landlord: {{owner_name}}
Tenant(s): {{tenant_names}}
Premises: {{property_address}}, Unit {{unit_label}}

1. TERM. This lease begins on {{start_date}} and ends on {{end_date}}. If no end date is given, the tenancy is month to month.

2. RENT. Tenant will pay {{rent}} per month, due on day {{rent_due_day}} of each month, through the online portal or another method the Landlord accepts.

3. LATE CHARGES. If rent is not received within {{grace_days}} days after the due date, a late charge of {{late_fee}} applies, to the extent allowed by the law of {{state}}.

4. SECURITY DEPOSIT. Tenant will pay a security deposit of {{deposit}}. Landlord will hold and return the deposit as required by the law of {{state}}, less lawful deductions, with an itemized statement.

5. USE AND OCCUPANCY. The premises are for residential use only by the Tenant(s) and the occupants listed with this lease.

6. MAINTENANCE AND REPAIRS. Tenant will keep the premises clean and report needed repairs promptly through the portal. Landlord will make repairs required by law within a reasonable time.

7. ENTRY. Landlord may enter with the notice required by law, or at any time in an emergency.

8. UTILITIES. Tenant pays the utilities listed as tenant-paid on the property record unless the parties agree otherwise in writing.

9. PETS AND VEHICLES. Only the pets and vehicles listed with this lease are permitted unless the Landlord agrees in writing.

10. REQUIRED DISCLOSURES. Any disclosures required by federal, state or local law (for example, lead-based paint for homes built before 1978) are attached and form part of this lease.

11. ENTIRE AGREEMENT. This lease and its attachments are the entire agreement. Changes must be in writing and signed by both parties.

12. ELECTRONIC SIGNATURES. The parties agree to sign this lease electronically and that electronic signatures have the same effect as handwritten ones.

This template is general information, not legal advice. Have it reviewed by a landlord-tenant attorney in your state before use.`;
