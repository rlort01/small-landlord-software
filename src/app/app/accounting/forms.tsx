import { Field, Input, Select } from "@/components/ui";

type Opt = { id: string; name: string };
type Acct = { gl_account_id: string; code: string; name: string };

export function AccountSelect({ name, label, accounts, hint }: { name: string; label: string; accounts: Acct[]; hint?: string }) {
  return (
    <Field label={label} hint={hint}>
      <Select name={name} required defaultValue={accounts[0]?.gl_account_id}>
        {accounts.map((a) => <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {a.name}</option>)}
      </Select>
    </Field>
  );
}

export function OptionalSelect({ name, label, options, none }: { name: string; label: string; options: Opt[]; none: string }) {
  return (
    <Field label={label}>
      <Select name={name} defaultValue="">
        <option value="">{none}</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </Select>
    </Field>
  );
}

export function DateField({ name, label, defaultValue }: { name: string; label: string; defaultValue: string }) {
  return <Field label={label}><Input name={name} type="date" required defaultValue={defaultValue} /></Field>;
}

export function AmountField({ name = "amount", label = "Amount" }: { name?: string; label?: string }) {
  return <Field label={label}><Input name={name} required inputMode="decimal" placeholder="0.00" /></Field>;
}
