export const PLAN_DOOR_LIMITS = { free: 1, solo: 3, starter: 10, growth: 25, portfolio: 50 } as const;
export type Plan = keyof typeof PLAN_DOOR_LIMITS;
export const PLAN_LABELS: Record<Plan, string> = { free: "Free", solo: "Solo", starter: "Starter", growth: "Growth", portfolio: "Portfolio" };
