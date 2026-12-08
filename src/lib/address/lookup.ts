import "server-only";
import { type Address, fromGoogleComponents, parseCensusMatch } from "./parse";

/**
 * Address lookups. Suggestions as you type use Google Places (New) when
 * GOOGLE_MAPS_API_KEY is set. Verification works without any key through the
 * free US Census geocoder, and falls back to Google when the Census has no match.
 */

const GOOGLE = "https://places.googleapis.com/v1";
const key = () => process.env.GOOGLE_MAPS_API_KEY || null;

export const suggestionsEnabled = () => Boolean(key());

export interface Suggestion { id: string; main: string; secondary: string }

export async function suggest(input: string, sessionToken: string): Promise<Suggestion[]> {
  const k = key();
  if (!k || input.trim().length < 3) return [];
  const res = await fetch(`${GOOGLE}/places:autocomplete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": k },
    body: JSON.stringify({ input, sessionToken, includedRegionCodes: ["us", "pr", "gu", "vi"], includedPrimaryTypes: ["street_address", "premise", "subpremise"] }),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) { console.warn("places autocomplete failed", res.status); return []; }
  const body = await res.json() as { suggestions?: { placePrediction?: { placeId: string; structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } }; text?: { text: string } } }[] };
  return (body.suggestions ?? []).flatMap((s) => {
    const p = s.placePrediction;
    if (!p) return [];
    return [{ id: p.placeId, main: p.structuredFormat?.mainText?.text ?? p.text?.text ?? "", secondary: p.structuredFormat?.secondaryText?.text ?? "" }];
  }).slice(0, 5);
}

export async function placeDetails(placeId: string, sessionToken: string): Promise<Address | null> {
  const k = key();
  if (!k || !/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) return null;
  const res = await fetch(`${GOOGLE}/places/${placeId}?sessionToken=${encodeURIComponent(sessionToken)}`, {
    headers: { "X-Goog-Api-Key": k, "X-Goog-FieldMask": "addressComponents" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) { console.warn("places details failed", res.status); return null; }
  const body = await res.json() as { addressComponents?: { longText?: string; shortText?: string; types?: string[] }[] };
  return fromGoogleComponents(body.addressComponents ?? []);
}

export type VerifyResult =
  | { status: "verified"; match: Address; source: "census" | "google" }
  | { status: "not_found" }
  | { status: "unavailable" };

export async function verify(a: Address): Promise<VerifyResult> {
  const census = await verifyWithCensus(a);
  if (census.status === "verified" || !key()) return census;
  const google = await verifyWithGoogle(a);
  return google.status === "verified" ? google : census;
}

async function verifyWithCensus(a: Address): Promise<VerifyResult> {
  const params = new URLSearchParams({
    street: a.line1, city: a.city, state: a.state, zip: a.postalCode.slice(0, 5),
    benchmark: "Public_AR_Current", format: "json",
  });
  try {
    const res = await fetch(`https://geocoding.geo.census.gov/geocoder/locations/address?${params}`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return { status: "unavailable" };
    const body = await res.json() as { result?: { addressMatches?: { matchedAddress: string }[] } };
    const first = body.result?.addressMatches?.[0];
    const match = first ? parseCensusMatch(first.matchedAddress) : null;
    return match ? { status: "verified", match: { ...match, line2: a.line2 }, source: "census" } : { status: "not_found" };
  } catch {
    return { status: "unavailable" };
  }
}

async function verifyWithGoogle(a: Address): Promise<VerifyResult> {
  const token = crypto.randomUUID();
  const list = await suggest(`${a.line1}, ${a.city}, ${a.state} ${a.postalCode}`, token).catch(() => []);
  if (!list.length) return { status: "not_found" };
  const match = await placeDetails(list[0].id, token).catch(() => null);
  return match ? { status: "verified", match: { ...match, line2: a.line2 ?? match.line2 }, source: "google" } : { status: "not_found" };
}
