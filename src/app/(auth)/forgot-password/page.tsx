import { ActionForm } from "@/components/action-form";
import { Captcha } from "@/components/captcha";
import { Card, Field, Input } from "@/components/ui";
import { SkipLogo } from "@/components/brand";
import { requestPasswordReset } from "@/lib/actions/auth";

export default function ForgotPasswordPage() {
  return (
    <main className="mx-auto grid w-full max-w-md flex-1 content-center gap-6 px-6 py-16">
      <h1><SkipLogo size={40} /></h1>
      <Card title="Reset your password">
        <ActionForm action={requestPasswordReset} submitLabel="Email me a reset link">
          <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
          <Captcha />
        </ActionForm>
        <p className="mt-4 text-sm"><a href="/login" className="text-brand-700 underline">Back to sign in</a></p>
      </Card>
    </main>
  );
}
