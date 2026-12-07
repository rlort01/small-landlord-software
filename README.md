# Small Landlord Software

Affordable property management for **self-managing owners with 50 or fewer doors**: rent collection, leases, a tenant portal, maintenance, and real accounting per LLC, for a flat monthly price. Owners only; there is no third-party property manager mode and no trust accounting.

Product brief: see the project's brief document.

## Stack

- Next.js (App Router, TypeScript, Tailwind) on Vercel
- Supabase: Postgres, Auth, Storage, row level security
- Stripe Connect for rent payments (planned), so money goes straight to the owner's bank

## Data model

```
workspace (subscriber, plan = door band)
 └─ entities (individual / LLC / partnership; each has its own books)
     ├─ entity_partners (ownership %, for partner statements)
     ├─ gl_accounts (chart of accounts, seeded per entity, mapped to Schedule E)
     └─ properties
         └─ units ── leases ── lease_tenants ── tenants
                       └─ lease_recurring_charges
vendors (1099 tracking)
journal_entries ── journal_lines (double-entry ledger)
```

Money is integer cents everywhere. Plan door limits (10 / 25 / 50) are enforced in the database.

## Ledger rules

The database enforces these, so no app bug can break the books:

- Every entry has at least two lines and debits equal credits (checked at commit).
- Each line is a positive debit or a positive credit, never both.
- Lines can only use the entry's own entity's accounts, properties, units and leases.
- Posted entries are immutable. Corrections are reversing entries (`reverse_journal_entry`), and an entry can be reversed once.
- No posting into a closed period (`entities.books_closed_through`).
- Idempotency keys (e.g. `rent:<lease>:2026-01`) make scheduled jobs safe to re-run.

Posting rules for business events (rent, deposits, payments, payouts, expenses, move-out deposit settlement, owner transfers) live in `src/lib/ledger/posting.ts`. Rent schedules, proration and late fees live in `src/lib/leases/charges.ts`.

Reports are SQL views: `gl_account_balances`, `lease_ledger`, `lease_balances`, `rent_roll`, `schedule_e_summary`, `vendor_1099_totals`.

## Development

```bash
npm install
cp .env.example .env.local   # fill in your Supabase project URL and publishable key
npm run dev
```

Apply migrations with the Supabase CLI (`npx supabase db push`) or `npx supabase start` for a local stack.

## Tests

```bash
npm test          # unit tests (posting rules, proration, late fees, allocation)
npm run test:db   # applies all migrations to a throwaway Postgres and runs tests/db/*.test.sql
npm run typecheck
npm run lint
```

`test:db` needs a local Postgres reachable through the usual `PG*` environment variables.
