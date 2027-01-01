# SkipPM: developer guide

For a developer taking over. Written January 1, 2027. The [README](../README.md) explains the data model and ledger rules, and the
[RUNBOOK](../RUNBOOK.md) covers settings, launch and recovery. This page is the order to read and do things in.

## First hour

```
npm ci
cp .env.example .env.local      # use a test Supabase project and Stripe test keys
npm run typecheck && npm run lint && npm test
npm run test:db                 # needs Postgres on your computer
npm run dev
```

On January 1, 2027 a clean copy passed the type check, lint, all 146 tests, the database tests and the build. CI runs the same checks
on every pull request.

Then read, in this order: README "Ledger rules", `src/lib/ledger/posting.ts`, `src/lib/leases/charges.ts`, and
`supabase/migrations/`.

## Where a change goes

| To change | Look in |
|---|---|
| Product name | `src/lib/config.ts` |
| Plans and prices | `src/lib/billing.ts` |
| How rent, fees or deposits are recorded | `src/lib/ledger/posting.ts`, `src/lib/leases/charges.ts` |
| A screen | `src/app/` |
| A scheduled job | `src/app/api/cron/`, times in `vercel.json` |
| Payments | `src/app/api/webhooks/stripe` |
| Access rules | A new file in `supabase/migrations/`, with a test in `tests/db/` |

## Rules to keep

- Money is whole cents, and posted entries are never edited. Correct them with a reversing entry.
- "Today" is US Eastern time: use `todayIso` in the app and `private.business_today()` in SQL.
- Every table needs row-level security.
- Before applying database changes to the live project, compare `supabase migration list` with the files. Read the runbook's database
  section first.
- This repository is public. Never commit keys, customer details or internal plans.

## Without AI

The assistant, drafted text and feedback sorting stop. Rent, accounting, sign-in and scheduled jobs do not use AI.
