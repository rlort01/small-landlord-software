/** Shared maintenance labels and rules (safe for client and server). */
export const CATEGORIES = {
  general: "General", plumbing: "Plumbing", electrical: "Electrical", hvac: "Heating & cooling",
  appliance: "Appliance", pest: "Pest control", roof: "Roof", landscaping: "Landscaping",
  cleaning: "Cleaning", safety: "Safety (smoke/CO, locks)",
} as const;

export const PRIORITIES = { emergency: "Emergency", high: "High", normal: "Normal", low: "Low" } as const;

export const STATUSES = {
  new: "New", scheduled: "Scheduled", in_progress: "In progress", waiting: "Waiting on parts/tenant",
  completed: "Completed", canceled: "Canceled",
} as const;

export type Status = keyof typeof STATUSES;
export const OPEN_STATUSES: Status[] = ["new", "scheduled", "in_progress", "waiting"];
export const isOpen = (s: string) => (OPEN_STATUSES as string[]).includes(s);

/** Category to the expense account a cost normally posts to. */
export const CATEGORY_EXPENSE_KEY: Record<keyof typeof CATEGORIES, string> = {
  general: "repairs", plumbing: "repairs", electrical: "repairs", hvac: "repairs", appliance: "repairs",
  pest: "cleaning_maintenance", roof: "repairs", landscaping: "cleaning_maintenance",
  cleaning: "cleaning_maintenance", safety: "repairs",
};

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const PHOTO_MAX_BYTES = 10 * 1024 * 1024;

/** Storage path for a request photo: <workspace>/<request>/<random>.<ext>. */
export function photoPath(workspaceId: string, requestId: string, fileName: string, random: string): string {
  const ext = (fileName.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";
  return `${workspaceId}/${requestId}/${random}.${ext}`;
}

/** Whole days a request has been open (or took to complete). */
export function ageDays(createdAt: string, endIso: string): number {
  return Math.max(0, Math.floor((Date.parse(`${endIso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${createdAt.slice(0, 10)}T00:00:00Z`)) / 86400000));
}

export const priorityTone = (p: string) => (p === "emergency" ? "red" : p === "high" ? "amber" : "zinc") as "red" | "amber" | "zinc";
