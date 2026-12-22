# SkipPM runbook

How to run, change and recover SkipPM without Claude. Written December 18, 2026; last checked against the code and the live project December 22, 2026.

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
| Text messages (off until all three are set) | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_MESSAGING_SERVICE_SID` |
| Skip | `AI_GATEWAY_API_KEY` or `ANTHROPIC_API_KEY`, `SKIP_DAILY_LIMIT` |
| Optional | `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV`, `PLAID_TOKEN_KEY` (bank feeds), `GOOGLE_MAPS_API_KEY` (address suggestions), `ZILLOW_FEED_KEY` (Zillow feed, on hold) |
| Feature switches | `NEXT_PUBLIC_FEATURE_SCREENING`, `NEXT_PUBLIC_FEATURE_STATE_RULES` (`on` shows the feature) |

After changing a variable, redeploy: Vercel → Deployments → the latest production deployment → Redeploy.

Webhooks pointing at this app:
- Stripe (two destinations, both `https://skippm.com/api/webhooks/stripe`): events from your account, and events from connected accounts.
  - Your account: `checkout.session.completed`, `checkout.session.expired`, `customer.subscription.updated`, `customer.subscription.deleted`.
  - Connected accounts: `account.updated`, `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`,
    `checkout.session.async_payment_failed`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `payout.paid`, `payout.failed`,
    `charge.refunded`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`. Autopay needs the `payment_intent` events
    and the books need the `payout` events.
- Resend inbound mail: `https://skippm.com/api/webhooks/resend`.

Scheduled jobs (`vercel.json`, times in UTC): `/api/cron/post-charges` daily 11:00 (posts rent,
monthly charges and late fees, applies rent changes, then runs autopay; safe to re-run), `/api/cron/notifications` daily 12:30 (rent, late, lease-ending,
deposit and insurance reminders, then emails; a missed day is caught up over the next two), `/api/cron/texts` daily 19:00
(rent and autopay texts, at an hour that is daytime across the US), `/api/cron/feedback`
daily 13:00 (Claude triages new feedback, then one digest email to `FEEDBACK_TO`).

## How to change it

```
npm ci
npm run typecheck && npm run lint && npm test   # app checks
npm run test:db                                   # database tests (needs a local Postgres)
```

Make changes on a branch and open a pull request. CI must pass. Merging to `main` deploys to
production.

CI runs these checks and a production build on every pull request.

Database changes are new files in `supabase/migrations/` (never edit an old one). Apply them to the
live database before merging code that needs it.

Don't run `npx supabase db push` against the live project. The first migrations were applied under
different version numbers than the file names here, so the command would treat them as missing. The
tables themselves match (checked December 22, 2026).

Rollback: Vercel → project `project-doors` → Deployments → pick the last good production deployment
→ Promote. Database migrations are not rolled back by this; write a new migration to undo one.

## Going live with real money

Do these together, on launch day:
1. In Vercel, put in the live Stripe keys and both live webhook secrets, set `STRIPE_ALLOW_LIVE=true`
   and `STRIPE_CONNECT_ENABLED=true`, and redeploy.
2. In Supabase → SQL Editor, end test mode. Until this runs, anyone can switch their own plan for free
   and simulated bank payments work for owners who haven't set up payouts:
   ```sql
   update public.workspaces set billing_mode = 'live',
     stripe_customer_id = null, stripe_subscription_id = null,   -- test-mode ids don't exist in live Stripe
     cancel_at_period_end = false, current_period_end = null,
     subscription_status = 'trialing', trial_ends_at = now() + interval '14 days';
   update public.autopay_enrollments set status = 'canceled', canceled_at = now() where status <> 'canceled';
   update public.entities set stripe_account_id = null, stripe_payouts_ready = false;
   alter table public.workspaces alter column billing_mode set default 'live';
   ```
   This gives everyone a fresh 14-day trial. When it ends, an account is read-only until its owner picks a plan (one door is free).
3. Ask owners who set up payouts or picked a plan in test mode to do it again, and tenants to turn autopay on again.
4. Sign up as a new owner and pay for the cheapest plan with a real card, then cancel it, to prove the live keys and webhooks work.

As a backstop, a paid live subscription ends test mode for that owner by itself, and simulated
payments are refused once an owner's payouts are on.

## User requests and bugs

Users send feedback from `/feedback` inside the app. Claude sorts each item, and staff review, decide
and reply at `/admin/feedback` (to add staff, insert their user id into `app_staff`). Mail to any @skippm.com address is
forwarded to `FEEDBACK_TO`. Server errors are written to Vercel → project → Logs (search by the error
code a user sees), and each new kind of error is emailed to `FEEDBACK_TO`, at most once a day (counts are in the `app_errors` table).
Every hour GitHub Actions ("Uptime") opens https://skippm.com/api/health, and GitHub emails when it fails. GitHub pauses
scheduled workflows after 60 days without a commit; turn it back on under Actions → Uptime.

## Waiting on someone else

These are built, or have a place ready, and stay off until the outside step is done.

| What | Needs |
|---|---|
| Text messages | A Twilio account, with the SkipPM brand and an A2P 10DLC campaign (or a toll-free number) approved. Then set the three `TWILIO_` variables and redeploy |
| Credit and background checks | A signed agreement with TransUnion (or a reseller) and their API details, then code to connect them. Orders run in test mode until then. `NEXT_PUBLIC_FEATURE_SCREENING=on` shows it |
| Reporting rent to credit bureaus | A reporting partner and contract. No code yet: the file format depends on the partner |
| State rules | A landlord-tenant attorney's review of the `state_rules` table, then `NEXT_PUBLIC_FEATURE_STATE_RULES=on` |
| Zillow, Trulia, HotPads | Acceptance into the Zillow Rental Network, then `ZILLOW_FEED_KEY`; the feed is `/api/feeds/zillow` |

## If Claude is not available

SkipPM keeps running: sign-ups, the app, rent collection, scheduled jobs and billing do not involve
Claude. AI is used for the Skip assistant, drafting listings and templates, and sorting feedback. Each
fails with a friendly message if the AI service is down, and feedback is still saved. Then:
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
| Payments fail with a live-mode error | Intended until launch: see “Going live with real money” |
| An owner sees “Something went wrong saving that” | Vercel → project → Logs, search `action failed:` for the real error |
| Login or reset emails not arriving | Supabase → Authentication → Emails → SMTP Settings; Resend → Logs; check the hourly email limit under Rate Limits |
| Nobody can sign in after turning on captcha | Supabase → Authentication → Attack Protection → turn Captcha off, then check both Turnstile keys in Vercel and redeploy before turning it on again |
| Autopay didn't charge someone | Their lease page and notifications say why: over their limit, a failed charge, or payouts not set up. The tenant can pay by hand |
| An account says it's read-only | Its trial or plan ended: the owner picks a plan under Billing |
| Rent charges missing for the month | Vercel → project → Cron Jobs → run `/api/cron/post-charges` again (safe to re-run) |
| Data lost or damaged | Supabase → project-doors → Database → Backups → restore a daily backup (last 7 days). This replaces the whole database, so note the time first |

## Accounts

GitHub (rlort01), Vercel (team Motion PMG), Supabase (org Motion PMG, project project-doors), Stripe
(SkipPM account), Resend, Cloudflare (Turnstile), domain registrar for skippm.com and skippm.app.
Give a second trusted person access to each.
