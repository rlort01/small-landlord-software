import "server-only";
import { requireWorkspace } from "@/lib/auth";
import { FormError } from "@/lib/forms";
import { DENIAL_REASONS, adverseActionNotice, isDenialReason, needsAdverseNotice } from "@/lib/applications";
import { todayIso } from "@/lib/format";

/** Builds the notice text for an application (owner session). */
export async function buildNotice(id: string): Promise<{ text: string; required: boolean; email: string; sentAt: string | null }> {
  const { supabase, workspace } = await requireWorkspace();
  const { data: a } = await supabase
    .from("rental_applications")
    .select("id, status, first_name, last_name, email, used_consumer_report, conditions, denial_reasons, score_key_factors, adverse_notice_sent_at, properties(name, address_line1, city, state), units(label)")
    .eq("id", id).maybeSingle();
  if (!a) throw new FormError("Application not found");
  const { data: report } = await supabase.from("screening_requests").select("credit_score").eq("application_id", id).eq("status", "completed")
    .order("completed_at", { ascending: false }).limit(1).maybeSingle();
  const p = a.properties as unknown as { name: string; address_line1: string; city: string; state: string };
  const u = a.units as unknown as { label: string } | null;
  const body = adverseActionNotice({
    applicantName: `${a.first_name} ${a.last_name}`,
    ownerName: workspace.name,
    propertyLine: `${p.address_line1}${u ? `, unit ${u.label}` : ""}, ${p.city}, ${p.state}`,
    date: todayIso(workspace.time_zone),
    kind: a.status === "denied" ? "denied" : "conditional",
    reasons: (a.denial_reasons ?? []).filter(isDenialReason).map((r: keyof typeof DENIAL_REASONS) => DENIAL_REASONS[r]),
    conditions: a.conditions,
    creditScore: a.used_consumer_report ? report?.credit_score ?? null : null,
    keyFactors: a.score_key_factors,
    usedReport: a.used_consumer_report,
  });
  return { text: body, required: needsAdverseNotice(a), email: a.email, sentAt: a.adverse_notice_sent_at };
}
