import { ButtonLink } from "@/components/ui";
import { PRODUCT_NAME, PRODUCT_TAGLINE } from "@/lib/config";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 px-6 py-24">
      <p className="text-sm font-medium text-emerald-700">{PRODUCT_NAME}</p>
      <h1 className="text-3xl font-semibold tracking-tight">{PRODUCT_TAGLINE}</h1>
      <p className="text-lg text-zinc-600 dark:text-zinc-400">
        Rent collection, leases, maintenance and real books for each LLC, for one flat monthly price. No fees on
        your tenants for bank payments.
      </p>
      <div><ButtonLink href="/login">Sign in or create an account</ButtonLink></div>
    </main>
  );
}
