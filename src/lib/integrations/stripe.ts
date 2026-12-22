import "server-only";

/** Minimal Stripe REST client (test mode keys only during the pilot). */

type Params = Record<string, string | number | boolean | undefined | null>;

function encode(params: Params): string {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) body.append(k, String(v));
  return body.toString();
}

/** Stripe answered and said no. Anything else thrown here (a timeout, say) leaves the outcome unknown. */
export class StripeError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }

  /** True when Stripe definitely didn't do it, so it's safe to record a failure. */
  get definitive(): boolean {
    return this.status >= 400 && this.status < 500 && this.status !== 409 && this.status !== 429;
  }
}

export async function stripe<T = Record<string, unknown>>(
  path: string, params: Params = {}, method: "GET" | "POST" | "DELETE" = "POST", opts: { idempotencyKey?: string; account?: string; version?: string } = {},
): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("Stripe is not set up yet");
  if (key.startsWith("sk_live") && process.env.STRIPE_ALLOW_LIVE !== "true") {
    throw new Error("Live Stripe keys are blocked during testing");
  }
  const url = `https://api.stripe.com/v1/${path}${method === "GET" && Object.keys(params).length ? `?${encode(params)}` : ""}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
      ...(opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}),
      // Act as an owner's connected account (direct charges).
      ...(opts.account ? { "Stripe-Account": opts.account } : {}),
      ...(opts.version ? { "Stripe-Version": opts.version } : {}),
    },
    body: method === "POST" ? encode(params) : undefined,
  });
  const json = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) throw new StripeError(json.error?.message ?? `Stripe error ${res.status}`, res.status);
  return json;
}

export { verifyStripeSignature } from "./stripe-signature";
