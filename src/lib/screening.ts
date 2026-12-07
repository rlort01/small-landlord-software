/**
 * Tenant screening is a stub until a screening partner (e.g. TransUnion
 * SmartMove, RentPrep) is chosen. The sandbox returns a clearly labelled
 * sample result, derived from the name so it is stable between runs.
 */
export interface ScreeningResult {
  creditScore: number;
  recommendation: "accept" | "conditional" | "decline";
  summary: string;
}

export function sandboxScreening(name: string): ScreeningResult {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const creditScore = 560 + (h % 260);
  const recommendation = creditScore >= 680 ? "accept" : creditScore >= 620 ? "conditional" : "decline";
  const evictions = h % 11 === 0 ? 1 : 0;
  return {
    creditScore,
    recommendation: evictions ? "decline" : recommendation,
    summary: `SAMPLE DATA (sandbox, not a real report). Credit score ${creditScore}. ${evictions} eviction record(s). 0 criminal records found. Income verification not run.`,
  };
}
