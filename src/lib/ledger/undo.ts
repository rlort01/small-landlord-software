/** Which entries an owner can undo, shared by the Undo buttons and the action behind them. */
const UNDOABLE = new Set([
  "rent_charge", "recurring_charge", "late_fee", "payment", "expense", "bill", "bill_payment", "owner_contribution", "owner_distribution",
]);

export interface UndoCandidate {
  source_type: string;
  idempotency_key?: string | null;
}

/** Why an entry can't be undone here, or null when it can. */
export function undoBlockedReason(entry: UndoCandidate): string | null {
  const key = entry.idempotency_key ?? "";
  if (key.startsWith("payment:")) return "Online payments can't be undone here. Refund the payment in Stripe instead.";
  if (key.startsWith("loan_payment:")) return "Undo loan payments on the Loans page.";
  if (key.startsWith("moveout")) return "Undo the deposit settlement on the lease page.";
  if (!UNDOABLE.has(entry.source_type)) return "This kind of entry can't be undone here.";
  return null;
}
