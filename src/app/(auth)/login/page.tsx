import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Captcha } from "@/components/captcha";
import { Card, Field, Input } from "@/components/ui";
import { signIn, signUp } from "@/lib/actions/auth";
import { SkipLogo, Tagline } from "@/components/brand";

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="mx-auto grid w-full max-w-4xl flex-1 content-center gap-6 px-6 py-16 md:grid-cols-2">
      <div className="md:col-span-2">
        <h1><SkipLogo size={40} /></h1>
        <p className="mt-3 font-display text-lg font-bold text-brand-900 dark:text-white"><Tagline /></p>
        <Suspense>
          <LinkError searchParams={searchParams} />
        </Suspense>
      </div>
      <Card title="Sign in">
        <ActionForm action={signIn} submitLabel="Sign in">
          <Suspense>
            <NextField searchParams={searchParams} />
          </Suspense>
          <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
          <Field label="Password"><Input name="password" type="password" autoComplete="current-password" required /></Field>
          <Captcha />
        </ActionForm>
        <p className="mt-4 text-sm"><a href="/forgot-password" className="text-brand-700 underline">Forgot your password?</a></p>
      </Card>
      <Card title="Create an account">
        <ActionForm action={signUp} submitLabel="Create account">
          <Suspense>
            <NextField searchParams={searchParams} />
          </Suspense>
          <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
          <Field label="Password" hint="At least 10 characters.">
            <Input name="password" type="password" autoComplete="new-password" minLength={10} required />
          </Field>
          <label className="flex items-start gap-2 text-sm text-zinc-600 dark:text-zinc-400">
            <input type="checkbox" name="accept_terms" required className="mt-1" />
            <span>
              I agree to the <a href="/terms" target="_blank" className="text-brand-700 underline">Beta Terms of Use</a> and{" "}
              <a href="/privacy" target="_blank" className="text-brand-700 underline">Privacy Policy</a>, and I&apos;m at least 18.
            </span>
          </label>
          <Captcha />
        </ActionForm>
      </Card>
    </main>
  );
}

async function NextField({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { next } = await searchParams;
  return typeof next === "string" ? <input type="hidden" name="next" value={next} /> : null;
}

async function LinkError({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { error } = await searchParams;
  const { next } = await searchParams;
  if (typeof next === "string" && next.startsWith("/portal") && error !== "link") {
    return (
      <p className="mt-3 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-900">
        Tenant portal: create an account (or sign in) with the email address your landlord has on file.
      </p>
    );
  }
  return error === "link" ? (
    <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">That link has expired. Sign in or request a new one.</p>
  ) : null;
}
