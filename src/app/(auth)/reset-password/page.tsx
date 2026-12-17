import { ActionForm } from "@/components/action-form";
import { Card, Field, Input } from "@/components/ui";
import { SkipLogo } from "@/components/brand";
import { updatePassword } from "@/lib/actions/auth";

/** Reached from the password reset email, which signs the person in first. */
export default function ResetPasswordPage() {
  return (
    <main className="mx-auto grid w-full max-w-md flex-1 content-center gap-6 px-6 py-16">
      <h1><SkipLogo size={40} /></h1>
      <Card title="Choose a new password">
        <ActionForm action={updatePassword} submitLabel="Save new password">
          <Field label="New password" hint="At least 10 characters.">
            <Input name="password" type="password" autoComplete="new-password" minLength={10} required />
          </Field>
          <Field label="Type it again">
            <Input name="confirm" type="password" autoComplete="new-password" minLength={10} required />
          </Field>
        </ActionForm>
      </Card>
    </main>
  );
}
