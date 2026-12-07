/** Money is always integer cents. */
export type Cents = number;

export function assertCents(value: number, label = "amount"): asserts value is Cents {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a whole number of cents, got ${value}`);
  }
}

/** Multiply cents by a ratio and round half away from zero. */
export function mulRound(cents: Cents, numerator: number, denominator: number): Cents {
  if (denominator === 0) throw new Error("Division by zero");
  const exact = (cents * numerator) / denominator;
  return Math.sign(exact) * Math.round(Math.abs(exact));
}

/**
 * Split an amount by percentages (largest-remainder method) so the parts
 * always add back to exactly the original amount. Used for partner statements.
 * Percentages need not sum to 100; the parts are proportional to them.
 */
export function allocate(total: Cents, weights: number[]): Cents[] {
  assertCents(total, "total");
  if (weights.length === 0) return [];
  if (weights.some((w) => w < 0)) throw new Error("Weights cannot be negative");
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) throw new Error("Weights must not all be zero");

  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const raw = weights.map((w) => (abs * w) / sum);
  const parts = raw.map(Math.floor);
  let remainder = abs - parts.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (remainder <= 0) break;
    parts[i] += 1;
    remainder -= 1;
  }
  return parts.map((p) => p * sign);
}

export function formatCents(cents: Cents, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}
