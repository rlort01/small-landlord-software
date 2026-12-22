import Link from "next/link";
import { ButtonLink } from "@/components/ui";
import { SkipAvatar, SkipLogo, Tagline } from "@/components/brand";
import { BetaBanner } from "@/components/beta-banner";
import { PRODUCT_NAME } from "@/lib/config";
import { PLANS } from "@/lib/billing";
import { formatCents } from "@/lib/money";

const LLC_POINTS = [
  { title: "Separate books for every LLC", body: "Each owner or LLC gets its own double-entry ledger, bank accounts and Schedule E. No more one spreadsheet per entity." },
  { title: "One login, every portfolio", body: "See every door in one place while rent, bills and deposits post to the right entity's books automatically." },
  { title: "Rent goes straight to the right bank", body: "Each LLC gets its own payout account. Tenants pay by bank for free, and we never hold your money." },
];

const SWITCH_STEPS = [
  ["Export from your current tool", "TurboTenant, RentRedi, Avail or a spreadsheet: download a CSV."],
  ["Import in one pass", "Properties, units, tenants and active leases come over together. We match the columns for you."],
  ["Pick your first billing month", "Past rent stays in your old tool. Deposits and balances carry over as opening balances."],
];

const FEATURES = [
  { title: "Collect rent online", body: "Tenants pay by bank for free, or by card. Rent posts to the right ledger automatically, with late fees on your schedule." },
  { title: "Leases and e-sign", body: "Build leases from your templates, send them for signature, and keep deposits, move-ins and move-outs on track." },
  { title: "Listings and applications", body: "Publish a vacancy with photos, collect leads and showings, and share an application link. You review and decide." },
  { title: "Maintenance", body: "Tenants report issues with photos. You schedule vendors and keep everyone updated from one place." },
  { title: "Real books for every LLC", body: "Double-entry accounting per owner or LLC, bank accounts, bills and a Schedule E view at tax time." },
  { title: "Meet Skip", body: "A friendly assistant that answers questions about your own rent roll, leases and requests in plain English." },
];

const STEPS = [
  ["Add your properties", "Units, owners and LLCs in a few minutes."],
  ["Invite your tenants", "They get a resident portal to pay and request repairs."],
  ["Run it your way", "You make every decision. We just make it easy."],
];

export default function Home() {
  return (
    <div className="flex flex-1 flex-col bg-tan dark:bg-black">
      <BetaBanner />
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
        <SkipLogo size={30} />
        <nav className="flex items-center gap-4 text-sm font-medium">
          <a href="#features" className="hidden text-zinc-700 hover:text-brand-900 sm:inline dark:text-zinc-300">Features</a>
          <a href="#switch" className="hidden text-zinc-700 hover:text-brand-900 sm:inline dark:text-zinc-300">Switching</a>
          <a href="#pricing" className="hidden text-zinc-700 hover:text-brand-900 sm:inline dark:text-zinc-300">Pricing</a>
          <Link href="/login" className="text-brand-700 hover:underline">Sign in</Link>
          <ButtonLink href="/login" variant="cta">Try it free</ButtonLink>
        </nav>
      </header>

      <main className="flex-1">
        <section className="mx-auto grid w-full max-w-6xl items-center gap-10 px-6 py-16 md:grid-cols-[1.4fr_1fr] md:py-24">
          <div>
            <p className="mb-3 text-sm font-semibold uppercase tracking-wide text-brand-700">For self-managing owners with 5 to 50 doors, across one LLC or several</p>
            <h1 className="font-display text-4xl font-extrabold leading-tight tracking-tight text-brand-900 sm:text-5xl dark:text-white"><Tagline /></h1>
            <p className="mt-5 max-w-xl text-lg text-slate dark:text-zinc-400">
              {PRODUCT_NAME} is software for owners who run their own rentals. Collect rent free by bank, sign leases, fill
              vacancies and keep real books for every LLC, at one flat price and without a management company in the way.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <ButtonLink href="/login" variant="cta" className="px-5 py-3 text-base">Create your free account</ButtonLink>
              <Link href="/login" className="text-sm font-medium text-brand-700 hover:underline">Already testing? Sign in</Link>
            </div>
            <p className="mt-4 text-sm text-zinc-500">Free during the beta. No card needed.</p>
          </div>
          <div className="relative mx-auto w-full max-w-sm">
            <div className="rounded-2xl border border-line bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
              <div className="flex items-center gap-3">
                <SkipAvatar size={44} tile />
                <div>
                  <p className="font-display font-bold text-brand-900 dark:text-white">Skip</p>
                  <p className="text-xs text-zinc-500">Your rental sidekick</p>
                </div>
              </div>
              <div className="mt-5 space-y-3 text-sm">
                <p className="ml-auto w-fit rounded-2xl rounded-br-sm bg-brand-500 px-3 py-2 text-white">Who owes rent right now?</p>
                <p className="w-fit rounded-2xl rounded-bl-sm bg-tan px-3 py-2 text-brand-900 dark:bg-zinc-900 dark:text-zinc-100">
                  Two tenants: unit 2B owes $1,650 (3 days late) and unit 4 owes $75 in late fees. Want me to open their ledgers?
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="border-t border-line bg-white py-16 dark:border-zinc-800 dark:bg-zinc-950">
          <div className="mx-auto w-full max-w-6xl px-6">
            <h2 className="font-display text-3xl font-extrabold text-brand-900 dark:text-white">Built for owners with more than one LLC</h2>
            <p className="mt-2 max-w-2xl text-slate dark:text-zinc-400">
              Many landlord apps treat a portfolio as one pile. {PRODUCT_NAME} keeps each entity&apos;s money and books apart, the way your accountant needs them.
            </p>
            <div className="mt-10 grid gap-6 md:grid-cols-3">
              {LLC_POINTS.map((f) => (
                <div key={f.title} className="rounded-xl bg-tan p-5 dark:bg-zinc-900">
                  <h3 className="font-display text-lg font-bold text-brand-900 dark:text-white">{f.title}</h3>
                  <p className="mt-2 text-sm text-slate dark:text-zinc-400">{f.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="features" className="border-y border-line bg-white py-16 dark:border-zinc-800 dark:bg-zinc-950">
          <div className="mx-auto w-full max-w-6xl px-6">
            <h2 className="font-display text-3xl font-extrabold text-brand-900 dark:text-white">Everything a self-managing owner needs</h2>
            <p className="mt-2 max-w-2xl text-slate dark:text-zinc-400">The essentials from the big platforms, priced and built for small portfolios.</p>
            <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f) => (
                <div key={f.title} className="rounded-xl border border-line p-5 dark:border-zinc-800">
                  <h3 className="font-display text-lg font-bold text-brand-900 dark:text-white">{f.title}</h3>
                  <p className="mt-2 text-sm text-slate dark:text-zinc-400">{f.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="switch" className="mx-auto w-full max-w-6xl px-6 py-16">
          <h2 className="font-display text-3xl font-extrabold text-brand-900 dark:text-white">Switch in an afternoon</h2>
          <p className="mt-2 max-w-2xl text-slate dark:text-zinc-400">Bring your rentals over from the tool you use today. Nothing is saved until you check the preview.</p>
          <ol className="mt-8 grid gap-6 md:grid-cols-3">
            {SWITCH_STEPS.map(([t, b], i) => (
              <li key={t} className="rounded-xl bg-white p-5 dark:bg-zinc-950">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-coral-500 font-display font-bold text-brand-900">{i + 1}</span>
                <h3 className="mt-3 font-display text-lg font-bold text-brand-900 dark:text-white">{t}</h3>
                <p className="mt-1 text-sm text-slate dark:text-zinc-400">{b}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="pricing" className="border-y border-line bg-white py-16 dark:border-zinc-800 dark:bg-zinc-950">
          <div className="mx-auto w-full max-w-6xl px-6">
            <h2 className="font-display text-3xl font-extrabold text-brand-900 dark:text-white">One flat price by door count</h2>
            <p className="mt-2 max-w-2xl text-slate dark:text-zinc-400">
              Every feature on every plan. No per-unit fees, and bank rent payments are free for your tenants.
            </p>
            <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-5">
              {PLANS.map((p) => (
                <div key={p.plan} className="rounded-xl border border-line p-5 dark:border-zinc-800">
                  <h3 className="font-display text-lg font-bold text-brand-900 dark:text-white">{p.label}</h3>
                  <p className="mt-2 text-3xl font-semibold text-brand-900 dark:text-white">{formatCents(p.prices.month).replace(/\.00$/, "")}<span className="text-base font-normal text-zinc-500">/mo</span></p>
                  <p className="mt-1 text-sm text-slate dark:text-zinc-400">{p.doors === 1 ? "1 door" : `Up to ${p.doors} doors`}</p>
                </div>
              ))}
            </div>
            <p className="mt-4 text-sm text-zinc-500">Free while we&apos;re in beta. Yearly plans get 2 months free.</p>
          </div>
        </section>

        <section id="how" className="mx-auto w-full max-w-6xl px-6 py-16">
          <h2 className="font-display text-3xl font-extrabold text-brand-900 dark:text-white">How it works</h2>
          <ol className="mt-8 grid gap-6 md:grid-cols-3">
            {STEPS.map(([t, b], i) => (
              <li key={t} className="rounded-xl bg-white p-5 dark:bg-zinc-950">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-coral-500 font-display font-bold text-brand-900">{i + 1}</span>
                <h3 className="mt-3 font-display text-lg font-bold text-brand-900 dark:text-white">{t}</h3>
                <p className="mt-1 text-sm text-slate dark:text-zinc-400">{b}</p>
              </li>
            ))}
          </ol>
          <div className="mt-12 rounded-2xl bg-brand-900 px-6 py-10 text-center text-white">
            <h2 className="font-display text-2xl font-extrabold">Help us test {PRODUCT_NAME}</h2>
            <p className="mx-auto mt-2 max-w-xl text-brand-200">Create an account, add a property or two, and tell us what works and what doesn&apos;t.</p>
            <div className="mt-6"><ButtonLink href="/login" variant="cta" className="px-5 py-3 text-base">Get started</ButtonLink></div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line py-8 text-sm text-zinc-500 dark:border-zinc-800">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-6">
          <SkipLogo size={20} />
          <p className="max-w-xl text-xs">
            {PRODUCT_NAME} is software for owners who manage their own properties. We don&apos;t manage property, hold rent or give legal advice.
            © 2026 Motion PMG.
          </p>
          <nav className="flex gap-4 text-xs">
            <Link href="/guide" className="hover:text-brand-900">Tester guide</Link>
            <Link href="/terms" className="hover:text-brand-900">Terms</Link>
            <Link href="/privacy" className="hover:text-brand-900">Privacy</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
