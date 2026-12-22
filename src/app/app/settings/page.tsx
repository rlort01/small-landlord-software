import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { NotificationSettings } from "@/components/notification-settings";
import { Card, Field, Input, PageHeader, Select } from "@/components/ui";
import { saveAccountSettings } from "@/lib/actions/settings";
import { isWorkspaceOwner, requireWorkspace } from "@/lib/auth";
import { TIME_ZONES } from "@/lib/format";

export const metadata: Metadata = { title: "Settings · SkipPM" };

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Your account and how SkipPM reaches you." />
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Settings /></Suspense>
    </>
  );
}

async function Settings() {
  const { supabase, workspace, user } = await requireWorkspace();
  const isOwner = await isWorkspaceOwner(supabase, workspace.id, user.id);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Account">
        {isOwner ? (
          <ActionForm action={saveAccountSettings} submitLabel="Save">
            <Field label="Account name"><Input name="name" required maxLength={120} defaultValue={workspace.name} /></Field>
            <Field label="Time zone" hint="Rent due dates, late fees and the dates on your records follow this time zone.">
              <Select name="time_zone" defaultValue={workspace.time_zone}>
                {Object.entries(TIME_ZONES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
            </Field>
          </ActionForm>
        ) : (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{workspace.name} · {TIME_ZONES[workspace.time_zone]} time. Only owners can change this.</p>
        )}
      </Card>
      <NotificationSettings supabase={supabase} userId={user.id} />
    </div>
  );
}
