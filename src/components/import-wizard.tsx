"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Badge, Button, Card, Field, Select } from "@/components/ui";
import { runImport, type ImportOutcome } from "@/lib/actions/import";
import { parseCsv } from "@/lib/import/csv";
import {
  type ColumnMapping, type ImportField, type ImportSource, IMPORT_FIELDS, IMPORT_SOURCES,
  guessMapping, normalizeRows, summarize, TEMPLATE_CSV,
} from "@/lib/import/mapping";
import { formatCents } from "@/lib/money";

const TEMPLATE_HREF = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE_CSV)}`;

export function ImportWizard({ entities, months }: { entities: { id: string; name: string }[]; months: { value: string; label: string }[] }) {
  const [source, setSource] = useState<ImportSource>("turbotenant");
  const [fileName, setFileName] = useState("");
  const [csv, setCsv] = useState("");
  const [mapping, setMapping] = useState<ColumnMapping>([]);
  const [entityId, setEntityId] = useState(entities[0]?.id ?? "");
  const [billingMonth, setBillingMonth] = useState(months[1]?.value ?? months[0]?.value ?? "");
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [pending, startTransition] = useTransition();

  const table = useMemo(() => (csv ? parseCsv(csv) : []), [csv]);
  const headers = table[0] ?? [];
  const rows = useMemo(() => normalizeRows(table.slice(1), mapping), [table, mapping]);
  const summary = summarize(rows);
  const problems = rows.filter((r) => r.errors.length || r.warnings.length);

  async function onFile(file: File | undefined) {
    setOutcome(null);
    if (!file) return;
    if (file.size > 2_000_000) { setOutcome({ error: "That file is over 2 MB. Split it into smaller files." }); return; }
    const text = await file.text();
    setFileName(file.name);
    setCsv(text);
    setMapping(guessMapping(parseCsv(text)[0] ?? []));
  }

  function setColumn(i: number, field: string) {
    setMapping((m) => m.map((f, j) => (j === i ? ((field || null) as ImportField | null) : f === field ? null : f)));
  }

  function submit() {
    startTransition(async () => {
      setOutcome(await runImport({ csv, mapping, entityId, billingMonth }));
    });
  }

  if (outcome?.created) {
    const c = outcome.created;
    return (
      <Card title="Import finished">
        <p className="text-sm">
          Added {c.properties} properties, {c.units} units, {c.tenants} tenants and {c.leases} active leases.
        </p>
        {!!outcome.notes?.length && <Notes notes={outcome.notes} />}
        <div className="mt-4 flex flex-wrap gap-3">
          <Link className="text-sm font-medium text-brand-700 hover:underline" href="/app/properties">See your properties</Link>
          <Link className="text-sm font-medium text-brand-700 hover:underline" href="/app/leases">See your leases</Link>
          <button className="text-sm text-zinc-600 hover:underline" onClick={() => { setOutcome(null); setCsv(""); setFileName(""); }}>Import another file</button>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card title="1. Export from your current tool">
        <div className="mb-3 flex flex-wrap gap-2">
          {(Object.keys(IMPORT_SOURCES) as ImportSource[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSource(s)}
              className={`rounded-full border px-3 py-1 text-sm ${source === s ? "border-brand-700 bg-brand-50 text-brand-800" : "border-line text-zinc-600"}`}
            >
              {IMPORT_SOURCES[s].label}
            </button>
          ))}
        </div>
        <p className="text-sm text-zinc-600">{IMPORT_SOURCES[source].help}</p>
        <p className="mt-2 text-sm text-zinc-600">
          One row per unit works best. Vacant units can leave the tenant columns empty. If your tool exports properties and tenants as separate files, combine them in a spreadsheet, or start from{" "}
          <a href={TEMPLATE_HREF} download="skippm-import-template.csv" className="font-medium text-brand-700 hover:underline">our template</a>.
        </p>
      </Card>

      <Card title="2. Choose the file">
        <input type="file" accept=".csv,text/csv,.txt" onChange={(e) => onFile(e.target.files?.[0])} className="text-sm" aria-label="CSV file" />
        {fileName && <p className="mt-2 text-xs text-zinc-500">{fileName}: {Math.max(table.length - 1, 0)} rows</p>}
        {outcome?.error && !csv && <p role="alert" className="mt-2 text-sm text-red-700">{outcome.error}</p>}
      </Card>

      {csv && (
        <>
          <Card title="3. Check the columns">
            <p className="mb-3 text-sm text-zinc-600">We matched what we could. Fix any that are wrong, and leave columns you don&apos;t need as &quot;Ignore&quot;.</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {headers.map((h, i) => (
                <Field key={i} label={h || `Column ${i + 1}`} hint={table[1]?.[i] ? `e.g. ${table[1][i].slice(0, 40)}` : undefined}>
                  <Select value={mapping[i] ?? ""} onChange={(e) => setColumn(i, e.target.value)}>
                    <option value="">Ignore</option>
                    {IMPORT_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                  </Select>
                </Field>
              ))}
            </div>
          </Card>

          <Card title="4. Preview">
            <p className="text-sm">
              Ready to add <strong>{summary.properties}</strong> properties, <strong>{summary.units}</strong> units,{" "}
              <strong>{summary.tenants}</strong> tenants and <strong>{summary.leases}</strong> active leases.
              {summary.skipped > 0 && <> <Badge tone="red">{summary.skipped} rows will be skipped</Badge></>}
            </p>
            <p className="mt-1 text-xs text-zinc-500">Anything already in SkipPM (same street and ZIP, same unit, same tenant email) is reused, not duplicated.</p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-xs uppercase tracking-wide text-zinc-500">
                  <tr>{["Row", "Property", "Unit", "Tenant", "Rent", "Lease"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {rows.slice(0, 15).map((r) => (
                    <tr key={r.line} className={r.errors.length ? "bg-red-50" : ""}>
                      <td className="px-2 py-1.5 text-zinc-500">{r.line}</td>
                      <td className="px-2 py-1.5">{r.address.line1 || "?"}{r.address.city && `, ${r.address.city}`} {r.address.state}</td>
                      <td className="px-2 py-1.5">{r.unit}</td>
                      <td className="px-2 py-1.5">{r.tenant ? `${r.tenant.firstName} ${r.tenant.lastName}` : <span className="text-zinc-400">Vacant</span>}</td>
                      <td className="px-2 py-1.5">{r.lease ? formatCents(r.lease.rentCents) : r.marketRentCents ? <span className="text-zinc-400">{formatCents(r.marketRentCents)} market</span> : ""}</td>
                      <td className="px-2 py-1.5">{r.lease ? `${r.lease.startDate} to ${r.lease.endDate ?? "month-to-month"}` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 15 && <p className="mt-2 text-xs text-zinc-500">…and {rows.length - 15} more rows.</p>}
            </div>
            {problems.length > 0 && (
              <Notes notes={problems.flatMap((r) => [
                ...r.errors.map((e) => `Row ${r.line} will be skipped: ${e}`),
                ...r.warnings.map((w) => `Row ${r.line}: ${w}`),
              ])} />
            )}
          </Card>

          <Card title="5. Import">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Owned by" hint="Importing several LLCs? Split the file by owner and import each one.">
                <Select value={entityId} onChange={(e) => setEntityId(e.target.value)}>
                  {entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </Select>
              </Field>
              <Field label="First month SkipPM bills rent" hint="Earlier months were handled in your old tool. Put anything still owed in a balance column.">
                <Select value={billingMonth} onChange={(e) => setBillingMonth(e.target.value)}>
                  {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </Select>
              </Field>
            </div>
            <p className="mt-3 text-xs text-zinc-500">
              Deposits are recorded as already held. Late fees aren&apos;t imported; set them on each lease if you charge them.
            </p>
            {outcome?.error && (
              <div role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
                {outcome.error}
                {!!outcome.notes?.length && <Notes notes={outcome.notes} />}
              </div>
            )}
            <Button className="mt-4" onClick={submit} disabled={pending || !entityId || summary.units === 0}>
              {pending ? "Importing…" : `Import ${summary.units} units`}
            </Button>
          </Card>
        </>
      )}
    </div>
  );
}

function Notes({ notes }: { notes: string[] }) {
  return (
    <ul className="mt-3 max-h-60 list-disc space-y-1 overflow-y-auto pl-5 text-sm text-zinc-700">
      {notes.slice(0, 200).map((n, i) => <li key={i}>{n}</li>)}
      {notes.length > 200 && <li>…and {notes.length - 200} more.</li>}
    </ul>
  );
}
