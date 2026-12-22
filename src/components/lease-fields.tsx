import { FEATURES } from "@/lib/features";
import { Field, Input, Select } from "@/components/ui";

const amount = (cents: number | null | undefined) => (cents ? (cents / 100).toFixed(2) : "");

export interface LeaseFieldValues {
  end_date: string | null;
  after_end: string;
  rent_cents: number;
  rent_due_day: number;
  deposit_cents: number;
  late_fee_type: string;
  late_fee_amount: number;
  late_fee_cap_cents: number | null;
  late_fee_grace_days: number;
}

/** The terms on the new-lease and edit-lease forms. The start date is up to the page. */
export function LeaseFields({ lease, lockRent, lockDeposit }: { lease?: LeaseFieldValues; lockRent?: boolean; lockDeposit?: boolean }) {
  return (
    <>
      <Field label="End date" hint="Leave blank for month to month."><Input name="end_date" type="date" defaultValue={lease?.end_date ?? ""} /></Field>
      <Field label="After the end date" hint="Only matters if nobody ends or renews the lease.">
        <Select name="after_end" defaultValue={lease?.after_end ?? "month_to_month"}>
          <option value="month_to_month">Keep billing month to month</option>
          <option value="stop">Stop billing rent</option>
        </Select>
      </Field>
      {!lockRent && (
        <Field label="Monthly rent"><Input name="rent" required inputMode="decimal" placeholder="1,500" defaultValue={amount(lease?.rent_cents)} /></Field>
      )}
      <Field label="Rent due day" hint="1 to 28"><Input name="rent_due_day" type="number" min={1} max={28} defaultValue={lease?.rent_due_day ?? 1} /></Field>
      {!lockDeposit && (
        <Field label="Security deposit"><Input name="deposit" inputMode="decimal" placeholder="0" defaultValue={amount(lease?.deposit_cents)} /></Field>
      )}
      <Field label="Late fee (flat)" hint={lease?.late_fee_type === "percent"
        ? `Now ${lease.late_fee_amount / 100}% of rent. Leave blank to keep it.` : "Check your state's limits."}>
        <Input name="late_fee" inputMode="decimal" placeholder="0" defaultValue={lease?.late_fee_type === "flat" ? amount(lease.late_fee_amount) : ""} />
      </Field>
      <Field label="Most late fees can add up to" hint="Optional. New late fees stop once this much is unpaid.">
        <Input name="late_fee_cap" inputMode="decimal" placeholder="No limit" defaultValue={amount(lease?.late_fee_cap_cents)} />
      </Field>
      <Field label="Grace period (days)"><Input name="late_fee_grace_days" type="number" min={0} max={31} defaultValue={lease?.late_fee_grace_days ?? 5} /></Field>
    </>
  );
}

export function StateRulesCheck() {
  return (
    <div className="rounded-md bg-brand-50 p-3 text-sm dark:bg-zinc-900">
      <p className="text-zinc-600 dark:text-zinc-400">
        We check the deposit and late fee against the property&apos;s state rules{FEATURES.stateRules && <> (<a className="text-brand-700 hover:underline" href="/app/compliance" target="_blank">see the rules</a>)</>}.
        This is general information, not legal advice.
      </p>
      <label className="mt-2 flex items-center gap-2">
        <input type="checkbox" name="acknowledge_rules" /> I&apos;ve reviewed the state rules and want to save these terms anyway
      </label>
    </div>
  );
}
