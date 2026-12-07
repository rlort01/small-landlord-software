import "server-only";

/**
 * TransUnion ShareAble for Rentals (the partner API behind SmartMove).
 *
 * How the partner flow works: the platform (Motion PMG) is the TransUnion
 * customer of record. For each screening we register the owner as a landlord,
 * the unit as a property and the applicant by email. TransUnion then emails
 * the applicant, who verifies their identity and gives consent on
 * TransUnion's own pages (full SSN included). When that is done, the reports
 * are released to the landlord and TransUnion notifies us.
 *
 * TransUnion publishes the endpoint paths, auth scheme and payloads only to
 * signed partners, so the calls below are a skeleton. Fill in PATHS and the
 * request bodies from the partner documentation, then set
 * TU_SHAREABLE_ENABLED=true. Until then every screening uses the sandbox.
 */

export interface TuConfig {
  baseUrl: string;
  clientId: string;
  apiKey: string;
}

export function transunionConfig(): TuConfig | null {
  const { TU_SHAREABLE_ENABLED, TU_SHAREABLE_API_URL, TU_SHAREABLE_CLIENT_ID, TU_SHAREABLE_API_KEY } = process.env;
  if (TU_SHAREABLE_ENABLED !== "true" || !TU_SHAREABLE_API_URL || !TU_SHAREABLE_CLIENT_ID || !TU_SHAREABLE_API_KEY) return null;
  return { baseUrl: TU_SHAREABLE_API_URL.replace(/\/$/, ""), clientId: TU_SHAREABLE_CLIENT_ID, apiKey: TU_SHAREABLE_API_KEY };
}

/** TO CONFIRM from TransUnion's partner documentation. */
const PATHS = {
  landlords: "/Landlords",
  properties: "/Properties",
  screeningRequests: "/ScreeningRequests",
  screeningRequest: (id: string) => `/ScreeningRequests/${encodeURIComponent(id)}`,
};

/** Our package keys mapped to TransUnion bundle ids. TO CONFIRM. */
export const TU_BUNDLES: Record<string, string> = { basic: "credit", plus: "credit_criminal", premium: "credit_criminal_eviction" };

async function call<T>(cfg: TuConfig, path: string, body?: unknown, method = body ? "POST" : "GET"): Promise<T> {
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    method,
    headers: {
      // TO CONFIRM: TransUnion's partner auth scheme (HMAC signature or token).
      Authorization: `Bearer ${cfg.apiKey}`,
      "X-Client-Id": cfg.clientId,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`TransUnion error ${res.status}`);
  return (await res.json()) as T;
}

export interface TuOrder {
  screeningId: string;
  workspaceId: string;
  ownerName: string;
  ownerEmail: string;
  property: { name: string; line1: string; city: string; state: string; postalCode: string; rentCents: number | null };
  applicant: { firstName: string; lastName: string; email: string };
  productKey: string;
}

export interface TuOrderResult {
  providerRef: string;
  providerStatus: string;
}

/** Places the order. TransUnion emails the applicant to verify identity and consent. */
export async function placeTransunionOrder(cfg: TuConfig, o: TuOrder): Promise<TuOrderResult> {
  const landlord = await call<{ id: string }>(cfg, PATHS.landlords, {
    externalId: o.workspaceId, name: o.ownerName, email: o.ownerEmail,
  });
  const property = await call<{ id: string }>(cfg, PATHS.properties, {
    landlordId: landlord.id, name: o.property.name, addressLine1: o.property.line1, city: o.property.city,
    state: o.property.state, zip: o.property.postalCode, rent: o.property.rentCents ? o.property.rentCents / 100 : undefined,
  });
  const req = await call<{ id: string; status: string }>(cfg, PATHS.screeningRequests, {
    externalId: o.screeningId, landlordId: landlord.id, propertyId: property.id, bundle: TU_BUNDLES[o.productKey],
    applicants: [{ email: o.applicant.email, firstName: o.applicant.firstName, lastName: o.applicant.lastName }],
  });
  return { providerRef: req.id, providerStatus: req.status };
}

export async function fetchTransunionStatus(cfg: TuConfig, providerRef: string): Promise<{ status: string; ready: boolean }> {
  const r = await call<{ status: string }>(cfg, PATHS.screeningRequest(providerRef));
  return { status: r.status, ready: /complete|ready|available/i.test(r.status) };
}
