/**
 * Feature switches. Hidden features keep their code and data; set the env var to "on" to bring one back.
 * Screening and State rules were hidden on 2026-12-07 while the screening approach is decided.
 */
const on = (v: string | undefined) => v === "on";

export const FEATURES = {
  screening: on(process.env.NEXT_PUBLIC_FEATURE_SCREENING),
  stateRules: on(process.env.NEXT_PUBLIC_FEATURE_STATE_RULES),
} as const;
