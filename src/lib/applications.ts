/**
 * Rental applications: the applicant form, consent text, decision reasons and
 * the adverse action notice. Pure functions, shared by pages, actions and tests.
 *
 * General information only, not legal advice. Have a landlord-tenant attorney
 * review the consent and notice wording before launch in each state.
 */
import { FormError, dollars, isoDate, text } from "./forms";

export const CONSENT_VERSION = "2026-12-07.v1";

/** Shown to the applicant above the consent checkbox. The version is stored with every application. */
export function consentText(ownerName: string): string[] {
  return [
    `By signing below, you authorize ${ownerName} (the "owner") to obtain consumer reports about you, which may include credit history, criminal records and eviction records, from a consumer reporting agency such as TransUnion Rental Screening Solutions, Inc., to evaluate this rental application.`,
    "If the owner orders a report, the screening company will contact you by email to verify your identity and confirm your permission. Your full Social Security number is given only to the screening company, never to the owner or to this website.",
    "You also authorize the owner to verify the information in this application, including by contacting your current and previous landlords, employers and references.",
    "If the owner denies your application, or approves it on different terms, based in whole or in part on a consumer report, you will receive a notice naming the reporting agency. You have the right to a free copy of your report within 60 days and the right to dispute inaccurate information with the agency.",
    "You confirm that the information in this application is true and complete.",
  ];
}

export const FAIR_HOUSING_NOTE =
  "We follow federal, state and local fair housing laws. Applications are evaluated on the same criteria for every applicant.";

export type Row = Record<string, string>;

export interface ApplicationDetails {
  current_residence?: Row;
  previous_residence?: Row;
  employment?: Row;
  other_income?: Row;
  references?: Row[];
  occupants?: Row[];
  pets?: Row[];
  vehicles?: Row[];
  notes?: string;
}

export interface ApplicationPayload {
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  date_of_birth: string | null;
  ssn_last4: string | null;
  desired_move_in: string | null;
  monthly_income_cents: number | null;
  current_address: string | null;
  details: ApplicationDetails;
}

/** Row counts the form renders for repeating sections. */
export const ROWS = { references: 2, occupants: 4, pets: 3, vehicles: 2 } as const;

const PET_KINDS = ["dog", "cat", "bird", "fish", "reptile", "other"] as const;

function pick(form: FormData, prefix: string, fields: string[], max = 120): Row | undefined {
  const row: Row = {};
  for (const f of fields) {
    const v = text(form, `${prefix}${f}`, { max });
    if (v) row[f] = v;
  }
  return Object.keys(row).length ? row : undefined;
}

function rows(form: FormData, name: string, count: number, fields: string[], required: string): Row[] {
  const out: Row[] = [];
  for (let i = 0; i < count; i++) {
    const r = pick(form, `${name}_${i}_`, fields);
    if (!r) continue;
    if (!r[required]) throw new FormError(`Each ${name.replace(/s$/, "")} needs a ${required.replace(/_/g, " ")}`);
    out.push(r);
  }
  return out;
}

/** Validates the public application form. Throws FormError with a friendly message. */
export function parseApplicationForm(form: FormData): ApplicationPayload {
  const email = text(form, "email", { required: true, max: 200 })!.toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new FormError("Enter a valid email address");

  const ssnRaw = text(form, "ssn_last4", { max: 20 });
  let ssnLast4: string | null = null;
  if (ssnRaw) {
    const digits = ssnRaw.replace(/\D/g, "");
    if (digits.length !== 4) throw new FormError("Enter only the last 4 digits of your Social Security number");
    ssnLast4 = digits;
  }

  const dob = isoDate(form, "date_of_birth");
  if (dob) {
    const age = (Date.now() - Date.parse(`${dob}T00:00:00Z`)) / (365.25 * 86_400_000);
    if (age < 18 || age > 120) throw new FormError("Applicants must be at least 18. Check your date of birth.");
  }

  const pets = rows(form, "pets", ROWS.pets, ["kind", "name", "breed", "weight_lbs", "assistance_animal"], "kind");
  for (const p of pets) if (!(PET_KINDS as readonly string[]).includes(p.kind)) throw new FormError("Choose a valid pet type");

  const details: ApplicationDetails = {
    current_residence: pick(form, "cur_", ["landlord_name", "landlord_phone", "moved_in", "rent", "reason_leaving"]),
    previous_residence: pick(form, "prev_", ["address", "landlord_name", "landlord_phone", "from", "to"], 300),
    employment: pick(form, "emp_", ["employer", "job_title", "supervisor_name", "supervisor_phone", "start_date"]),
    other_income: pick(form, "oth_", ["source", "monthly_amount"]),
    references: rows(form, "references", ROWS.references, ["name", "relationship", "phone"], "name"),
    occupants: rows(form, "occupants", ROWS.occupants, ["name", "relationship", "age"], "name"),
    pets,
    vehicles: rows(form, "vehicles", ROWS.vehicles, ["make", "model", "year", "color", "plate", "plate_state"], "make"),
  };
  const notes = text(form, "notes", { max: 2000 });
  if (notes) details.notes = notes;

  return {
    first_name: text(form, "first_name", { required: true, max: 80 })!,
    last_name: text(form, "last_name", { required: true, max: 80 })!,
    email,
    phone: text(form, "phone", { max: 30 }),
    date_of_birth: dob,
    ssn_last4: ssnLast4,
    desired_move_in: isoDate(form, "desired_move_in"),
    monthly_income_cents: dollars(form, "monthly_income", { allowZero: true }),
    current_address: text(form, "current_address", { max: 300 }),
    details,
  };
}

/** Consent block: the checkbox plus a typed signature that must match the applicant's name. */
export function parseConsent(form: FormData, firstName: string, lastName: string): { name: string } {
  if (form.get("consent") !== "on") throw new FormError("Check the box to authorize the screening and verification");
  const name = text(form, "signature", { required: true, max: 160 })!;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
  if (!norm(name).includes(norm(firstName)) || !norm(name).includes(norm(lastName))) {
    throw new FormError("Type your full name as your signature");
  }
  return { name };
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------
/** Legitimate, consistently applied reasons. Never protected characteristics. */
export const DENIAL_REASONS = {
  income: "Income does not meet the rent-to-income requirement",
  credit: "Credit history",
  rental_history: "Rental history or landlord reference",
  eviction: "Eviction record",
  criminal: "Criminal history (after individual review)",
  unverifiable: "Information could not be verified",
  incomplete: "Application incomplete",
  unit_unavailable: "Unit no longer available / another applicant was approved first",
  occupancy: "Number of occupants exceeds the occupancy limit",
} as const;
export type DenialReason = keyof typeof DENIAL_REASONS;

export function isDenialReason(v: string): v is DenialReason {
  return v in DENIAL_REASONS;
}

/** Reasons that come from a consumer report trigger the FCRA notice. */
const REPORT_REASONS: DenialReason[] = ["credit", "eviction", "criminal"];

export function needsAdverseNotice(a: { status: string; used_consumer_report: boolean; conditions: string | null; denial_reasons: string[] | null }): boolean {
  if (!a.used_consumer_report) return false;
  if (a.status === "denied") return true;
  if (a.status === "approved" && a.conditions) return true;
  return (a.denial_reasons ?? []).some((r) => (REPORT_REASONS as string[]).includes(r));
}

/** The consumer reporting agency named on the notice. Confirm with TransUnion when the partner agreement is signed. */
export const TRANSUNION_CRA = {
  name: "TransUnion Rental Screening Solutions, Inc.",
  address: "Attention: Consumer Dispute Team, P.O. Box 800, Woodlyn, PA 19094",
  phone: "800-230-9376 (option 4)",
  website: "www.mysmartmove.com",
};

export interface NoticeInput {
  applicantName: string;
  ownerName: string;
  propertyLine: string;
  date: string;
  kind: "denied" | "conditional";
  reasons: string[];
  conditions?: string | null;
  creditScore?: number | null;
  keyFactors?: string | null;
  /** False when no consumer report was used: a plain decision letter without the FCRA section. */
  usedReport?: boolean;
}

/** FCRA §615(a) adverse action notice (with the credit score disclosure when a score was used). */
export function adverseActionNotice(n: NoticeInput): string {
  const lines = [
    `Date: ${n.date}`,
    `To: ${n.applicantName}`,
    `Re: Rental application for ${n.propertyLine}`,
    "",
    n.usedReport === false ? "NOTICE OF DECISION" : "NOTICE OF ADVERSE ACTION",
    "",
    n.kind === "denied"
      ? "Your rental application has been denied."
      : `Your rental application has been approved on the following conditions: ${n.conditions ?? ""}`,
  ];
  if (n.reasons.length) lines.push("", "Principal reasons:", ...n.reasons.map((r) => `  • ${r}`));
  if (n.usedReport === false) {
    lines.push("", "This decision was not based on a consumer report. Contact the owner if you have questions.", "", n.ownerName);
    return lines.join("\n");
  }
  lines.push(
    "",
    "This decision was based in whole or in part on information in a consumer report obtained from:",
    `  ${TRANSUNION_CRA.name}`,
    `  ${TRANSUNION_CRA.address}`,
    `  Phone: ${TRANSUNION_CRA.phone}   Website: ${TRANSUNION_CRA.website}`,
    "",
    "The consumer reporting agency did not make this decision and cannot tell you why it was made.",
    "",
    "Under the Fair Credit Reporting Act, you have the right to obtain a free copy of your consumer report from the agency above if you request it within 60 days of receiving this notice. You also have the right to dispute directly with the agency the accuracy or completeness of any information in the report.",
  );
  if (n.creditScore) {
    lines.push(
      "",
      "Your credit score",
      `We also used a credit score in making this decision. Your score: ${n.creditScore}. Scores range from a low of 300 to a high of 850.`,
      `Key factors that adversely affected your score: ${n.keyFactors?.trim() || "[copy the key factors listed on the report]"}`,
      `Source: ${TRANSUNION_CRA.name}. Date of score: ${n.date}.`,
    );
  }
  lines.push(
    "",
    "Some states and cities give applicants additional rights, such as a right to see the criteria used or to respond to criminal history information. Contact the owner if you have questions about this decision.",
    "",
    `${n.ownerName}`,
  );
  return lines.join("\n");
}

export const STATUS_LABEL: Record<string, string> = {
  submitted: "New",
  info_requested: "Info requested",
  approved: "Approved",
  denied: "Denied",
  withdrawn: "Withdrawn",
};
