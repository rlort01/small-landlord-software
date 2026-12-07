import { ButtonLink } from "@/components/ui";
import { SkipLogo, Tagline } from "@/components/brand";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 px-6 py-24">
      <SkipLogo size={40} />
      <h1 className="text-4xl font-extrabold tracking-tight text-brand-900 dark:text-white"><Tagline /></h1>
      <p className="text-lg text-zinc-600 dark:text-zinc-400">
        Rent collection, leases, maintenance and real books for each LLC, for one flat monthly price. No fees on
        your tenants for bank payments.
      </p>
      <div><ButtonLink href="/login" variant="cta">Sign in or create an account</ButtonLink></div>
    </main>
  );
}
