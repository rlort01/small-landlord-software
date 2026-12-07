import { Field, Input, Select } from "@/components/ui";
import { TAX_CLASSIFICATIONS } from "@/lib/vendors";

export interface VendorValues {
  name?: string | null; trade?: string | null; contact_name?: string | null; email?: string | null; phone?: string | null;
  address_line1?: string | null; address_line2?: string | null; city?: string | null; state?: string | null; postal_code?: string | null;
  legal_name?: string | null; tax_classification?: string | null; tin_last4?: string | null;
  is_1099_eligible?: boolean | null; w9_received_at?: string | null; notes?: string | null;
}

/** Shared vendor form fields: contact, address and W-9 details. */
export function VendorFields({ v = {}, full = true }: { v?: VendorValues; full?: boolean }) {
  return (
    <>
      <Field label="Name"><Input name="name" required maxLength={120} defaultValue={v.name ?? ""} placeholder="Ace Plumbing" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Trade"><Input name="trade" maxLength={80} defaultValue={v.trade ?? ""} placeholder="Plumbing" list="trades" /></Field>
        <Field label="Contact person"><Input name="contact_name" maxLength={120} defaultValue={v.contact_name ?? ""} /></Field>
        <Field label="Phone"><Input name="phone" type="tel" maxLength={30} defaultValue={v.phone ?? ""} /></Field>
        <Field label="Email"><Input name="email" type="email" maxLength={200} defaultValue={v.email ?? ""} /></Field>
      </div>
      <datalist id="trades">
        {["Plumbing", "Electrical", "HVAC", "Handyman", "Roofing", "Landscaping", "Cleaning", "Pest control", "Appliance repair", "Painting", "Locksmith", "Flooring", "General contractor"].map((t) => <option key={t} value={t} />)}
      </datalist>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="is_1099_eligible" defaultChecked={v.is_1099_eligible ?? true} /> Needs a 1099 (not a corporation)
      </label>
      {full && (
        <>
          <Field label="Address"><Input name="address_line1" maxLength={200} defaultValue={v.address_line1 ?? ""} /></Field>
          <Input name="address_line2" maxLength={200} defaultValue={v.address_line2 ?? ""} aria-label="Address line 2" placeholder="Suite, unit (optional)" />
          <div className="grid grid-cols-3 gap-3">
            <Field label="City"><Input name="city" maxLength={100} defaultValue={v.city ?? ""} /></Field>
            <Field label="State"><Input name="state" maxLength={2} defaultValue={v.state ?? ""} /></Field>
            <Field label="ZIP"><Input name="postal_code" maxLength={10} defaultValue={v.postal_code ?? ""} /></Field>
          </div>
          <fieldset className="space-y-3 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
            <legend className="px-1 text-sm font-medium">W-9 and 1099</legend>
            <Field label="Legal name (from W-9)"><Input name="legal_name" maxLength={200} defaultValue={v.legal_name ?? ""} /></Field>
            <Field label="Tax classification">
              <Select name="tax_classification" defaultValue={v.tax_classification ?? ""}>
                <option value="">Not provided</option>
                {Object.entries(TAX_CLASSIFICATIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="TIN last 4" hint="Keep the full number on the W-9 itself."><Input name="tin_last4" inputMode="numeric" maxLength={4} pattern="\d{4}" defaultValue={v.tin_last4 ?? ""} /></Field>
              <Field label="W-9 received"><Input name="w9_received_at" type="date" defaultValue={v.w9_received_at ?? ""} /></Field>
            </div>
          </fieldset>
          <Field label="Notes"><textarea name="notes" maxLength={2000} defaultValue={v.notes ?? ""} rows={3} className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900" /></Field>
        </>
      )}
    </>
  );
}
