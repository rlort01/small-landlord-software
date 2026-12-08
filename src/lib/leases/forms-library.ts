/**
 * Landlord notices and letters. Each fills in from the lease, plus a few details
 * the owner types in. Anything left as {{field}} stays visible so it gets noticed.
 * General templates only: notice periods and required wording vary by state and city.
 */

export interface FormField { name: string; label: string; type?: "text" | "date" | "money" | "textarea"; hint?: string }
export interface LibraryForm {
  key: string;
  title: string;
  summary: string;
  category: "Rent" | "Notices" | "Move-in / move-out" | "Lease changes";
  /** Whether asking the tenant to e-sign (acknowledge) makes sense. */
  signable: boolean;
  fields: FormField[];
  body: string;
}

const FOOTER = `\n\nThis form is general information, not legal advice. Notice periods, delivery methods and required wording differ by state and city. Check your local law or a landlord-tenant attorney before serving it.`;

export const FORMS: LibraryForm[] = [
  {
    key: "late_rent_notice",
    title: "Late rent notice",
    summary: "A firm, friendly notice that rent is past due, with the amount and a pay-by date. Not an eviction notice.",
    category: "Rent",
    signable: false,
    fields: [
      { name: "amount_due", label: "Amount due", type: "money", hint: "Defaults to the lease balance." },
      { name: "pay_by", label: "Pay by", type: "date" },
    ],
    body: `NOTICE OF LATE RENT

Date: {{date}}
To: {{tenant_names}}
Premises: {{property_address}}, Unit {{unit_label}}

Our records show that rent for the premises is past due. As of today, the amount due is {{amount_due}}. This includes any late charges allowed under your lease ({{late_fee}} after a {{grace_days}}-day grace period).

Please pay the full amount by {{pay_by}} through your resident portal or another method we accept. If you have already paid, thank you, and please disregard this notice. If you are having trouble paying, contact us right away so we can talk about it.

{{owner_name}}` + FOOTER,
  },
  {
    key: "notice_of_entry",
    title: "Notice of entry",
    summary: "Tells the tenant when and why you or a vendor will enter the home.",
    category: "Notices",
    signable: false,
    fields: [
      { name: "entry_date", label: "Entry date", type: "date" },
      { name: "entry_window", label: "Time window", hint: "e.g. 9 AM to 12 PM" },
      { name: "entry_reason", label: "Reason", hint: "e.g. repair the kitchen faucet" },
      { name: "entering_party", label: "Who will enter", hint: "e.g. the owner and a plumber" },
    ],
    body: `NOTICE OF INTENT TO ENTER

Date: {{date}}
To: {{tenant_names}}
Premises: {{property_address}}, Unit {{unit_label}}

Please be advised that {{entering_party}} will enter the premises on {{entry_date}} between {{entry_window}} for the following reason: {{entry_reason}}.

You do not need to be home. If this time does not work for you, please contact us as soon as possible and we will try to find another time.

{{owner_name}}` + FOOTER,
  },
  {
    key: "lease_violation",
    title: "Lease violation notice",
    summary: "Documents a broken lease term and asks the tenant to fix it by a date.",
    category: "Notices",
    signable: false,
    fields: [
      { name: "violation", label: "What happened", type: "textarea", hint: "Facts only: what, where, when." },
      { name: "lease_section", label: "Lease section", hint: "e.g. Section 9, Pets and vehicles" },
      { name: "cure_by", label: "Fix by", type: "date" },
    ],
    body: `NOTICE OF LEASE VIOLATION

Date: {{date}}
To: {{tenant_names}}
Premises: {{property_address}}, Unit {{unit_label}}

This notice is to let you know that you are not in compliance with your lease dated {{start_date}}, specifically {{lease_section}}:

{{violation}}

Please correct this by {{cure_by}}. If it is not corrected, we may take further steps allowed by your lease and the law of {{state}}. Please contact us if you have questions.

{{owner_name}}` + FOOTER,
  },
  {
    key: "rent_increase",
    title: "Rent increase notice",
    summary: "Gives written notice of new rent and the date it starts.",
    category: "Lease changes",
    signable: true,
    fields: [
      { name: "new_rent", label: "New monthly rent", type: "money" },
      { name: "effective_date", label: "Starts on", type: "date" },
    ],
    body: `NOTICE OF RENT INCREASE

Date: {{date}}
To: {{tenant_names}}
Premises: {{property_address}}, Unit {{unit_label}}

Your current monthly rent is {{rent}}. Starting {{effective_date}}, your monthly rent will be {{new_rent}}, due on day {{rent_due_day}} of each month. All other terms of your lease stay the same.

Thank you for being our resident. Please contact us with any questions.

{{owner_name}}

Some states and cities limit how much and how often rent can go up, and require 30 to 90 days' notice. Check SkipPM's State rules page and your local law before sending.` + FOOTER,
  },
  {
    key: "lease_renewal_offer",
    title: "Lease renewal offer",
    summary: "Offers a new term and rent before the lease ends. The tenant can accept by signing.",
    category: "Lease changes",
    signable: true,
    fields: [
      { name: "renewal_start", label: "New term starts", type: "date" },
      { name: "renewal_end", label: "New term ends", type: "date" },
      { name: "new_rent", label: "Rent for the new term", type: "money" },
      { name: "respond_by", label: "Respond by", type: "date" },
    ],
    body: `LEASE RENEWAL OFFER

Date: {{date}}
To: {{tenant_names}}
Premises: {{property_address}}, Unit {{unit_label}}

Your lease ends on {{end_date}}. We would like you to stay. We are offering to renew your lease for a new term from {{renewal_start}} to {{renewal_end}} at a monthly rent of {{new_rent}}. All other terms of your current lease stay the same.

To accept, sign this offer by {{respond_by}}. If we don't hear from you by then, please let us know your move-out plans.

{{owner_name}}

By signing below, the tenant(s) accept this renewal.` + FOOTER,
  },
  {
    key: "move_in_welcome",
    title: "Move-in welcome letter",
    summary: "Keys, utilities, how to pay rent and request repairs, and emergency contacts.",
    category: "Move-in / move-out",
    signable: false,
    fields: [
      { name: "key_details", label: "Keys and access", type: "textarea", hint: "e.g. 2 door keys, 1 mailbox key, garage code" },
      { name: "utilities", label: "Utilities to set up", type: "textarea", hint: "Company names and when to start service" },
      { name: "emergency_contact", label: "Emergency contact", hint: "Phone for urgent issues" },
    ],
    body: `WELCOME HOME

Date: {{date}}
To: {{tenant_names}}
Premises: {{property_address}}, Unit {{unit_label}}

Welcome! We're glad you're here. A few things to help you settle in:

Keys and access:
{{key_details}}

Utilities to put in your name before {{start_date}}:
{{utilities}}

Rent: {{rent}} is due on day {{rent_due_day}} of each month. Pay online in your resident portal; bank transfers are free.

Repairs: submit requests in the resident portal under Maintenance, with photos if you can. For emergencies (fire, flooding, gas smell, no heat in winter), call 911 if anyone is in danger, then call {{emergency_contact}}.

Please complete and return the move-in condition report within the first few days so we both have a record of the home's condition.

{{owner_name}}`,
  },
  {
    key: "move_out_instructions",
    title: "Move-out instructions",
    summary: "Cleaning checklist, key return and how the deposit is handled.",
    category: "Move-in / move-out",
    signable: false,
    fields: [
      { name: "move_out_date", label: "Move-out date", type: "date" },
      { name: "key_return", label: "Key return", hint: "Where and how to return keys" },
    ],
    body: `MOVE-OUT INSTRUCTIONS

Date: {{date}}
To: {{tenant_names}}
Premises: {{property_address}}, Unit {{unit_label}}

We have your move-out date as {{move_out_date}}. To help you get the most of your {{deposit}} security deposit back:

1. Remove all belongings and trash, including from storage areas, yard and garage.
2. Clean the kitchen (inside appliances, cabinets and counters), bathrooms, floors and windows.
3. Replace burned-out bulbs and HVAC filters.
4. Patch small nail holes if your lease allows; don't paint without asking.
5. Return all keys, remotes and fobs: {{key_return}}.
6. Give us your forwarding address in writing.

After you move out we will inspect the home and send any deposit refund and an itemized list of deductions within the time the law of {{state}} requires. Normal wear and tear is not deducted.

{{owner_name}}` + FOOTER,
  },
  {
    key: "deposit_itemization",
    title: "Security deposit itemization",
    summary: "The itemized statement of deductions and refund after move-out.",
    category: "Move-in / move-out",
    signable: false,
    fields: [
      { name: "move_out_date", label: "Move-out date", type: "date" },
      { name: "deductions", label: "Deductions", type: "textarea", hint: "One per line: item, reason, amount" },
      { name: "total_deductions", label: "Total deductions", type: "money" },
      { name: "refund_amount", label: "Refund amount", type: "money" },
      { name: "forwarding_address", label: "Mailed to", hint: "Tenant's forwarding address" },
    ],
    body: `SECURITY DEPOSIT ITEMIZATION

Date: {{date}}
To: {{tenant_names}}
Former premises: {{property_address}}, Unit {{unit_label}}
Move-out date: {{move_out_date}}

Security deposit held: {{deposit}}

Deductions:
{{deductions}}

Total deductions: {{total_deductions}}
Amount refunded: {{refund_amount}}

The refund (if any) is sent to: {{forwarding_address}}

Receipts or estimates for repairs are available on request. Normal wear and tear has not been deducted.

{{owner_name}}

Many states set a strict deadline (often 14 to 30 days) and penalties for late or incomplete itemizations. Check SkipPM's State rules page.` + FOOTER,
  },
];

export function findForm(key: string): LibraryForm | undefined {
  return FORMS.find((f) => f.key === key);
}
