/** Bug reports and feature requests: labels, statuses and Claude's triage shape. */

export const KINDS = { bug: "Bug", idea: "Feature request", question: "Question", praise: "Praise" } as const;
export type Kind = keyof typeof KINDS;
export const isKind = (v: unknown): v is Kind => typeof v === "string" && v in KINDS;

/** Workflow. 'new' = waiting for Claude, 'triaged' = waiting for staff review. */
export const STATUSES = {
  new: "Waiting for Claude",
  triaged: "Ready for review",
  approved: "Approved",
  needs_info: "Needs more info",
  declined: "Declined",
  duplicate: "Duplicate",
  done: "Done",
} as const;
export type Status = keyof typeof STATUSES;
export const isStatus = (v: unknown): v is Status => typeof v === "string" && v in STATUSES;

/** Decisions staff can record on a reviewed item. */
export const DECISIONS = ["approved", "needs_info", "declined", "duplicate", "done"] as const satisfies readonly Status[];

/** What a submitter sees for each status. */
export const PUBLIC_STATUS: Record<Status, string> = {
  new: "Received",
  triaged: "Received",
  approved: "Planned",
  needs_info: "We need more info",
  declined: "Not planned",
  duplicate: "Already on our list",
  done: "Done",
};

export const PRIORITIES = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" } as const;
export type Priority = keyof typeof PRIORITIES;
export const priorityTone = (p: string | null) =>
  (p === "urgent" ? "red" : p === "high" ? "amber" : "zinc") as "red" | "amber" | "zinc";

export const RECOMMENDATIONS = {
  fix: "Fix it",
  build: "Build it",
  consider: "Worth considering",
  needs_info: "Ask for more info",
  answer: "Just answer",
  decline: "Decline",
  no_action: "No action",
} as const;
export type Recommendation = keyof typeof RECOMMENDATIONS;

export const EFFORTS = { small: "Small (hours)", medium: "Medium (days)", large: "Large (weeks)", unknown: "Unknown" } as const;
export type Effort = keyof typeof EFFORTS;

export interface Triage {
  kind: Kind;
  title: string;
  summary: string;
  area: string;
  priority: Priority;
  effort: Effort;
  recommendation: Recommendation;
  rationale: string;
  steps_to_reproduce: string | null;
  questions: string[];
  suggested_reply: string;
  duplicate_of: string | null;
  spam: boolean;
}

/** JSON schema for the triage tool Claude must call. */
export const TRIAGE_SCHEMA = {
  type: "object" as const,
  properties: {
    kind: { type: "string", enum: Object.keys(KINDS), description: "bug, idea (feature request), question or praise. Correct the submitter's choice if it's wrong." },
    title: { type: "string", description: "A short, specific title, at most 80 characters." },
    summary: { type: "string", description: "Two or three plain sentences: what the user hit or wants, and why it matters." },
    area: { type: "string", description: "The part of the app, e.g. Leases, Rent payments, Maintenance, Listings, Accounting, Tenant portal, Sign-up, Skip assistant, Other." },
    priority: { type: "string", enum: Object.keys(PRIORITIES), description: "urgent: data loss, money moving wrongly, security, or nobody can sign in/pay. high: a core task is blocked. medium: annoying or a solid request. low: polish." },
    effort: { type: "string", enum: Object.keys(EFFORTS), description: "Rough engineering effort." },
    recommendation: { type: "string", enum: Object.keys(RECOMMENDATIONS) },
    rationale: { type: "string", description: "One to three sentences on why, for the product owner." },
    steps_to_reproduce: { type: ["string", "null"], description: "For bugs, numbered steps if the report gives enough to infer them, else null." },
    questions: { type: "array", items: { type: "string" }, description: "Up to 3 questions to ask the submitter if details are missing." },
    suggested_reply: { type: "string", description: "A short, warm reply the owner could send the submitter. Promise nothing about dates." },
    duplicate_of: { type: ["string", "null"], description: "The id of an earlier open item that asks for the same thing, from the list provided, else null." },
    spam: { type: "boolean", description: "True only for spam, abuse or gibberish." },
  },
  required: ["kind", "title", "summary", "area", "priority", "effort", "recommendation", "rationale", "steps_to_reproduce", "questions", "suggested_reply", "duplicate_of", "spam"],
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const pick = <T extends string>(v: unknown, allowed: Record<T, unknown>, fallback: T): T =>
  typeof v === "string" && v in allowed ? (v as T) : fallback;

/**
 * Checks Claude's tool input and clamps it to a safe shape. `knownIds` are the
 * earlier items Claude was shown, so a duplicate link can only point at one of them.
 */
export function parseTriage(input: unknown, fallbackKind: Kind, knownIds: ReadonlySet<string>): Triage | null {
  if (!input || typeof input !== "object") return null;
  const r = input as Record<string, unknown>;
  const title = str(r.title, 120);
  const summary = str(r.summary, 1500);
  if (!title || !summary) return null;
  const dup = typeof r.duplicate_of === "string" && knownIds.has(r.duplicate_of) ? r.duplicate_of : null;
  const steps = str(r.steps_to_reproduce, 2000);
  return {
    kind: pick(r.kind, KINDS, fallbackKind),
    title,
    summary,
    area: str(r.area, 60) || "Other",
    priority: pick(r.priority, PRIORITIES, "medium"),
    effort: pick(r.effort, EFFORTS, "unknown"),
    recommendation: pick(r.recommendation, RECOMMENDATIONS, "consider"),
    rationale: str(r.rationale, 1500),
    steps_to_reproduce: steps || null,
    questions: Array.isArray(r.questions) ? r.questions.map((q) => str(q, 300)).filter(Boolean).slice(0, 3) : [],
    suggested_reply: str(r.suggested_reply, 2000),
    duplicate_of: dup,
    spam: r.spam === true,
  };
}

/** Reads a stored triage back from the database's jsonb column. */
export function storedTriage(v: unknown, fallbackKind: Kind): Triage | null {
  if (!v || typeof v !== "object") return null;
  const dup = (v as Record<string, unknown>).duplicate_of;
  return parseTriage(v, fallbackKind, new Set(typeof dup === "string" ? [dup] : []));
}

/** Most important first: urgent bugs, then by priority, then oldest first. */
export function reviewOrder<T extends { priority: string | null; created_at: string }>(items: T[]): T[] {
  const rank = (p: string | null) => (p === "urgent" ? 0 : p === "high" ? 1 : p === "medium" ? 2 : p === "low" ? 3 : 4);
  return [...items].sort((a, b) => rank(a.priority) - rank(b.priority) || a.created_at.localeCompare(b.created_at));
}

export const MAX_TRIAGE_ATTEMPTS = 3;
