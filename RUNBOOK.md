# SkipPM runbook

How to run, change and recover SkipPM without Claude. Written December 18, 2026.

## What it is

Property management software for self-managing owners with 50 or fewer doors, sold as a monthly
subscription by Motion Property Management Group, LLC. Owners collect rent straight into their own
bank through Stripe Connect. Not offered in CA, NY, NJ, WA, OR, MA, IL, MD, MN, CT, CO, DC or the
territories (blocked at sign-up and when adding a property).

| Piece | Where | Notes |
|---|---|---|
| Code (this repo) | GitHub `rlort01/small-landlord-software` | Next.js app; CI runs app and database tests on every pull request |
| Hosting | Vercel team **Motion PMG**, project `project-doors` | Every merge to `main` goes live |
| Live site | https://skippm.com (www.skippm.com and skippm.app redirect to it) | |
| Database, logins, file storage | Supabase project **project-doors** (id `yvqcjkpwcralmugtrttk`, us-east-1), org Motion PMG (Pro plan: daily backups, kept 7 days) | Row-level security on every table; ledger rules enforced in the database |
| Subscriptions and rent | SkipPM's own Stripe account (separate from Keyrack's) | Owners' rent goes to their own Stripe Express accounts (Connect, direct charges). Stays in test mode until `STRIPE_ALLOW_LIVE=true` |
| Email | Resend, domain skippm.com | App email from `EMAIL_FROM`; login emails through Supabase custom SMTP (smtp.resend.com); mail to @skippm.com is forwarded to `FEEDBACK_TO` |
| Bot check | Cloudflare Turnstile | Sign-up, sign-in, forgot password, /apply, /rent inquiries |
| Skip assistant | `/api/skip`, through Vercel AI Gateway (or `ANTHROPIC_API_KEY`) | Daily cap per user: `SKIP_DAILY_LIMIT` (default 40) |

## Settings and secrets

All secrets live in Vercel → project `project-doors` → Settings → Environment Variables (Production,
marked Sensitive). Never commit them or paste them in chat.

| Group | Variables |
|---|---|
| Supabase | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (public), `SUPABASE_SECRET_KEY` |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (“Your account” webhook), `STRIPE_CONNECT_WEBHOOK_SECRET` (“Connected accounts” webhook), `STRIPE_ALLOW_LIVE`, `STRIPE_CONNECT_ENABLED` |
| Email | `RESEND_API_KEY`, `EMAIL_FROM`, `FEEDBACK_TO`, `RESEND_WEBHOOK_SECRET`, `RESEND_INBOUND_KEY` |
| Bot check | `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (public), `TURNSTILE_SECRET_KEY` |
| Scheduled jobs | `CRON_SECRET` |
| Skip | `AI_GATEWAY_API_KEY` or `ANTHROPIC_API_KEY`, `SKIP_DAILY_LIMIT` |
| Optional | `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV`, `PLAID_TOKEN_KEY` (bank feeds), `GOOGLE_MAPS_API_KEY` (address suggestions), `ZILLOW_FEED_KEY` (Zillow feed, on hold) |
| Feature switches | `NEXT_PUBLIC_FEATURE_SCREENING`, `NEXT_PUBLIC_FEATURE_STATE_RULES` (`on` shows the feature) |

After changing a variable, redeploy: Vercel → Deployments → the latest production deployment → Redeploy.

Webhooks pointing at this app:
- Stripe (two destinations, both `https://skippm.com/api/webhooks/stripe`): events from your account, and events from connected accounts.
- Resend inbound mail: `https://skippm.com/api/webhooks/resend`.

Scheduled jobs (`vercel.json`, times in UTC): `/api/cron/post-charges` daily 11:00 (posts rent and
recurring charges, safe to re-run), `/api/cron/notifications` daily 12:30.

## How to change it

```
npm ci
npm run typecheck && npm run lint && npm test   # app checks
npm run test:db                                   # database tests (needs a local Postgres)
```

Make changes on a branch and open a pull request. CI must pass. Merging to `main` deploys to
production.

Database changes are new files in `supabase/migrations/` (never edit an old one). Apply them to the
live database with `npx supabase db push`, or paste the file into Supabase → SQL Editor and run it.
Apply the migration before merging code that needs it.

Rollback: Vercel → project `project-doors` → Deployments → pick the last good production deployment
→ Promote. Database migrations are not rolled back by this; write a new migration to undo one.

## User requests and bugs

Users send feedback from `/feedback` inside the app, and mail to any @skippm.com address is
forwarded to `FEEDBACK_TO`. Server errors are written to Vercel → project → Logs (search by the error
code a user sees). Once set up, an uptime monitor on https://skippm.com emails and texts Robert if the site is down.

## If Claude is not available

SkipPM keeps running: sign-ups, the app, rent collection, scheduled jobs and billing do not involve
Claude. Only the Skip assistant uses AI, and it fails with a friendly message if the AI service is
down. Then:
1. Read feedback and forwarded mail weekly and reply.
2. For bugs that block owners or tenants (sign-in, rent payment, ledger), have a Next.js developer fix
   them using the steps above. Share this runbook and the README.
3. Rent disputes and returned payments are handled by each owner in their own Stripe dashboard
   (`/app/disputes` explains how).

## Recovery

| Problem | Fix |
|---|---|
| Site down or broken after a deploy | Vercel → Deployments → promote the last good one |
| Tenant paid but the ledger didn't update | Stripe → Developers → Webhooks → the “Connected accounts” destination: check failed deliveries and resend them |
| Owner's subscription didn't update | Same, on the “Your account” destination |
| Payments fail with a live-mode error | Intended until launch: set `STRIPE_ALLOW_LIVE=true` and live keys, then redeploy |
| Login or reset emails not arriving | Supabase → Authentication → Emails → SMTP Settings; Resend → Logs; check the hourly email limit under Rate Limits |
| Nobody can sign in after turning on captcha | Supabase → Authentication → Attack Protection → turn Captcha off, then check both Turnstile keys in Vercel and redeploy before turning it on again |
| Rent charges missing for the month | Vercel → project → Cron Jobs → run `/api/cron/post-charges` again (safe to re-run) |
| Data lost or damaged | Supabase → project-doors → Database → Backups → restore a daily backup (last 7 days). This replaces the whole database, so note the time first |

## Accounts

GitHub (rlort01), Vercel (team Motion PMG), Supabase (org Motion PMG, project project-doors), Stripe
(SkipPM account), Resend, Cloudflare (Turnstile), domain registrar for skippm.com and skippm.app.
Give a second trusted person access to each.
