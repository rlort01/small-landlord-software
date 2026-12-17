import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, Field, Input, Select } from "@/components/ui";
import { completeOnboarding } from "@/lib/actions/portfolio";
import { requireUser } from "@/lib/auth";
import { PRODUCT_NAME } from "@/lib/config";
import { US_STATES } from "@/lib/address/states";

export default function OnboardingPage() {
  return (
    <Suspense>
      <Onboarding />
    </Suspense>
  );
}

/** Already set up? Go straight to the app instead of asking again. */
async function Onboarding() {
  const { supabase } = await requireUser();
  const { data: workspace } = await supabase.from("workspaces").select("id").limit(1).maybeSingle();
  if (workspace) {
    const { count } = await supabase
      .from("entities").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id);
    if (count) redirect("/app");
  }
  return (
    <main className="mx-auto w-full max-w-lg flex-1 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">Welcome to {PRODUCT_NAME}</h1>
      <p className="mt-1 mb-6 text-sm text-zinc-600 dark:text-zinc-400">
        Three quick questions and you can start adding properties.
      </p>
      <Card>
        <ActionForm action={completeOnboarding} submitLabel="Continue">
          <Field label="Which state are your rentals in?" hint="If they're in more than one, pick any one of them.">
            <Select name="rental_state" required defaultValue="">
              <option value="" disabled>Choose a state</option>
              {US_STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </Select>
          </Field>
          <Field label="What should we call your portfolio?" hint="Shown only to you, e.g. “Lee Family Rentals”.">
            <Input name="workspace_name" required maxLength={100} />
          </Field>
          <Field label="Who owns the properties?" hint="Add more LLCs later. Each one gets its own books.">
            <Input name="entity_name" placeholder="e.g. Maple Street Holdings LLC, or your own name" maxLength={100} />
          </Field>
          <Field label="Ownership type">
            <Select name="entity_type" defaultValue="llc">
              <option value="individual">Me personally</option>
              <option value="llc">LLC</option>
              <option value="partnership">Partnership</option>
              <option value="corporation">Corporation</option>
              <option value="trust">Trust</option>
            </Select>
          </Field>
        </ActionForm>
      </Card>
    </main>
  );
}
