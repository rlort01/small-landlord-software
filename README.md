# SkipPM

New developer? Start with [docs/DEVELOPER-GUIDE.md](docs/DEVELOPER-GUIDE.md).

Your properties. Your rent. Your way.

The product name lives in `src/lib/config.ts` (`PRODUCT_NAME`, or set `NEXT_PUBLIC_PRODUCT_NAME`) so it can be changed in one place.

Affordable property management for **self-managing owners with 50 or fewer doors**: rent collection, leases, a tenant portal, maintenance, and real accounting per LLC, for a flat monthly price. Owners only; there is no third-party property manager mode and no trust accounting.

## Stack

- Next.js (App Router, TypeScript, Tailwind) on Vercel
- Supabase: Postgres, Auth, Storage, row level security
- Stripe: owner subscriptions, and Stripe Connect for rent, so money goes straight to the owner's bank
- Resend for email, Cloudflare Turnstile for bot checks, Plaid for bank feeds (optional), Claude for the Skip assistant and feedback triage

## Data model

```
workspace (subscriber, plan = door band)
 └─ entities (individual / LLC / partnership; each has its own books)
     ├─ entity_partners (ownership %, for partner statements)
     ├─ gl_accounts (chart of accounts, seeded per entity, mapped to Schedule E)
     └─ properties
         └─ units ── leases ── lease_tenants ── tenants
                       └─ lease_recurring_charges (table only: nothing posts these yet)
vendors (1099 tracking)
journal_entries ── journal_lines (double-entry ledger)
```

Money is integer cents everywhere. Plan door limits (Solo 3, Starter 10, Growth 25, Portfolio 50) are enforced in the database; prices are in `src/lib/billing.ts`.

"Today" is always the date in US Eastern time, in the app (`todayIso` in `src/lib/format.ts`) and in the database (`private.business_today()`). Don't use `current_date` or `new Date().toISOString().slice(0, 10)`: both are UTC and date evening activity tomorrow.

## Ledger rules

The database enforces these, so no app bug can break the books:

- Every entry has at least two lines and debits equal credits (checked at commit).
- Each line is a positive debit or a positive credit, never both.
- Lines can only use the entry's own entity's accounts, properties, units and leases.
- Posted entries are immutable. Corrections are reversing entries (`reverse_journal_entry`), and an entry can be reversed once.
- No posting into a closed period (`entities.books_closed_through`).
- Idempotency keys (e.g. `rent:<lease>:2026-01`) make scheduled jobs safe to re-run.

Posting rules for business events (rent, deposits, payments, payouts, expenses, move-out deposit settlement, owner transfers) live in `src/lib/ledger/posting.ts`. Rent schedules, proration and late fees live in `src/lib/leases/charges.ts`.

- A payment made in advance, or a credit brought in by the import, is a credit on the tenant's receivable, so the next rent charge uses it up.
- An ended lease is billed through its move-out date and no further.
- A late fee isn't charged while a bank payment that covers the balance is still clearing.
- Vendor 1099 totals count bills when they're paid, not when they're entered.

Reports are SQL views: `gl_account_balances`, `lease_ledger`, `lease_balances`, `rent_roll`, `schedule_e_summary`, `vendor_1099_totals`.

## App

Public
- `/`: landing page. `/guide`, `/terms`, `/privacy`.
- `/login`, `/forgot-password`, `/reset-password` (Supabase Auth); `/auth/confirm` handles email links.
- `/rent/[slug]`: a published listing. `/apply/[token]`, `/apply/status/[id]`: rental applications.
- `/invite/[token]`: accept a team invite.

Owners and their team (`/app`; roles are owner, admin, bookkeeper and viewer, and only owners manage billing and team)
- `/onboarding`: creates the workspace and the first owning entity.
- `/app`: dashboard and rent roll. `/app/import`: bring properties, tenants and leases in from a spreadsheet.
- `/app/properties`, `/app/units/[id]`, `/app/tenants`, `/app/entities` (owners/LLCs and Stripe payouts), `/app/team`.
- `/app/leases/new`, `/app/leases/[id]`: lease, tenant ledger, payments, move-out, deposit and documents.
- `/app/templates`, `/app/forms`: the owner's own templates and documents, with e-signatures.
- `/app/listings`, `/app/applications`: advertising, inquiries, showings and applications.
- `/app/maintenance`, `/app/inspections`, `/app/vendors`, `/app/messages`, `/app/notifications`.
- `/app/accounting`: expenses, bills, bank feeds and reconciliation, transactions, P&L and Schedule E. `/app/loans`, `/app/disputes`.
- `/app/billing`: the owner's SkipPM subscription.
- `/app/screening`, `/app/compliance`: hidden until their feature switches are on.

Tenants (`/portal`): balance, payments and receipts, maintenance, documents to sign, messages, notifications.

Everyone signed in: `/feedback`. SkipPM staff (listed in `app_staff`): `/admin/feedback`.

`src/proxy.ts` refreshes the session and redirects signed-out visitors; pages and actions check the user again and RLS enforces access in the database.

## Development

```bash
npm install
cp .env.example .env.local   # fill in your Supabase project URL and publishable key
npm run dev
```

For a local stack, `npx supabase start` applies every migration. For the live database see [RUNBOOK.md](RUNBOOK.md): don't use `db push` there.

## Tests

```bash
npm test          # unit tests (posting rules, proration, late fees, allocation)
npm run test:db   # applies all migrations to a throwaway Postgres and runs tests/db/*.test.sql
npm run typecheck
npm run lint
```

`test:db` needs a local Postgres reachable through the usual `PG*` environment variables.

Operations, recovery and running without Claude: see [RUNBOOK.md](RUNBOOK.md).
