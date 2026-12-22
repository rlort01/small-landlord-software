/**
 * Posting rules: turn business events into balanced journal entries.
 * The database enforces the same invariants again; these builders exist so the
 * app never sends an entry the database would reject, and so the rules are
 * unit-testable in one place.
 */
import { type Cents, assertCents } from "../money";
import type { IsoDate } from "../dates";
import type { ExpenseAccountKey, IncomeAccountKey, SystemAccountKey } from "./accounts";

export type SourceType =
  | "rent_charge" | "recurring_charge" | "late_fee" | "payment" | "payment_fee"
  | "deposit_charge" | "deposit_refund" | "deposit_applied"
  | "expense" | "bill" | "bill_payment"
  | "owner_contribution" | "owner_distribution"
  | "opening_balance" | "adjustment" | "reversal";

export interface Dimensions {
  propertyId?: string;
  unitId?: string;
  leaseId?: string;
  tenantId?: string;
  vendorId?: string;
}

export interface JournalLineDraft extends Dimensions {
  /** System key or account code. */
  account: SystemAccountKey | string;
  debitCents?: Cents;
  creditCents?: Cents;
  memo?: string;
}

export interface JournalEntryDraft {
  entityId: string;
  entryDate: IsoDate;
  sourceType: SourceType;
  memo?: string;
  sourceId?: string;
  idempotencyKey?: string;
  lines: JournalLineDraft[];
}

export class UnbalancedEntryError extends Error {}

/** Throws unless the entry has 2+ lines, each one-sided and positive, and debits equal credits. */
export function validateEntry(entry: JournalEntryDraft): JournalEntryDraft {
  if (entry.lines.length < 2) throw new UnbalancedEntryError("A journal entry needs at least two lines");
  let debits = 0;
  let credits = 0;
  for (const line of entry.lines) {
    const d = line.debitCents ?? 0;
    const c = line.creditCents ?? 0;
    assertCents(d, "debit");
    assertCents(c, "credit");
    if (d < 0 || c < 0) throw new UnbalancedEntryError("Amounts must be positive");
    if ((d > 0) === (c > 0)) {
      throw new UnbalancedEntryError(`Line on ${line.account} must be either a debit or a credit`);
    }
    debits += d;
    credits += c;
  }
  if (debits !== credits) {
    throw new UnbalancedEntryError(`Entry is out of balance: debits ${debits} <> credits ${credits}`);
  }
  return entry;
}

function positive(amount: Cents, label: string) {
  assertCents(amount, label);
  if (amount <= 0) throw new Error(`${label} must be greater than zero`);
}

export interface LeaseContext {
  entityId: string;
  propertyId: string;
  unitId: string;
  leaseId: string;
  tenantId?: string;
}

const leaseDims = (l: LeaseContext): Dimensions => ({
  propertyId: l.propertyId,
  unitId: l.unitId,
  leaseId: l.leaseId,
  tenantId: l.tenantId,
});

/** Charge a tenant: DR accounts receivable, CR income. */
export function chargeTenant(args: {
  lease: LeaseContext;
  date: IsoDate;
  amountCents: Cents;
  income: IncomeAccountKey;
  sourceType: Extract<SourceType, "rent_charge" | "recurring_charge" | "late_fee">;
  memo: string;
  idempotencyKey?: string;
}): JournalEntryDraft {
  positive(args.amountCents, "Charge");
  const dims = leaseDims(args.lease);
  return validateEntry({
    entityId: args.lease.entityId,
    entryDate: args.date,
    sourceType: args.sourceType,
    memo: args.memo,
    sourceId: args.lease.leaseId,
    idempotencyKey: args.idempotencyKey,
    lines: [
      { account: "accounts_receivable", debitCents: args.amountCents, ...dims },
      { account: args.income, creditCents: args.amountCents, ...dims },
    ],
  });
}

/** Take back part or all of a charge: DR income, CR accounts receivable. */
export function creditTenant(args: Parameters<typeof chargeTenant>[0]): JournalEntryDraft {
  return flip(chargeTenant(args));
}

/** The same entry with debits and credits swapped. */
function flip(entry: JournalEntryDraft): JournalEntryDraft {
  return validateEntry({
    ...entry,
    lines: entry.lines.map(({ debitCents, creditCents, ...l }) => ({ ...l, debitCents: creditCents, creditCents: debitCents })),
  });
}

/** Raise (positive) or lower (negative) a deposit that was already billed. */
export function adjustDeposit(lease: LeaseContext, date: IsoDate, changeCents: Cents, idempotencyKey: string): JournalEntryDraft {
  const entry = { ...chargeDeposit(lease, date, Math.abs(changeCents)), memo: "Security deposit correction", idempotencyKey };
  return changeCents > 0 ? entry : flip(entry);
}

/** Bill the security deposit: DR receivable, CR deposits held (a liability, never income). */
export function chargeDeposit(lease: LeaseContext, date: IsoDate, amountCents: Cents): JournalEntryDraft {
  positive(amountCents, "Deposit");
  const dims = leaseDims(lease);
  return validateEntry({
    entityId: lease.entityId,
    entryDate: date,
    sourceType: "deposit_charge",
    memo: "Security deposit",
    sourceId: lease.leaseId,
    idempotencyKey: `deposit:${lease.leaseId}`,
    lines: [
      { account: "accounts_receivable", debitCents: amountCents, ...dims },
      { account: "security_deposits_held", creditCents: amountCents, ...dims },
    ],
  });
}

/**
 * A tenant payment. Electronic payments land in "payments in transit" until the
 * processor pays out; cash and checks go straight to operating cash. When the
 * owner absorbs a processing fee (e.g. free ACH for tenants), it is booked as
 * an expense against the same property.
 */
export function receivePayment(args: {
  lease: LeaseContext;
  date: IsoDate;
  amountCents: Cents;
  method: "ach" | "card" | "cash" | "check";
  ownerPaidFeeCents?: Cents;
  paymentId?: string;
}): JournalEntryDraft {
  positive(args.amountCents, "Payment");
  const fee = args.ownerPaidFeeCents ?? 0;
  assertCents(fee, "Fee");
  if (fee < 0 || fee >= args.amountCents) throw new Error("Fee must be between zero and the payment amount");
  const dims = leaseDims(args.lease);
  const electronic = args.method === "ach" || args.method === "card";
  const landing: SystemAccountKey = electronic ? "payments_in_transit" : "cash_operating";

  const lines: JournalLineDraft[] = [
    { account: landing, debitCents: args.amountCents - fee, propertyId: args.lease.propertyId },
    { account: "accounts_receivable", creditCents: args.amountCents, ...dims },
  ];
  if (fee > 0) {
    lines.push({ account: "payment_processing_fees", debitCents: fee, propertyId: args.lease.propertyId, memo: "Processing fee" });
  }
  return validateEntry({
    entityId: args.lease.entityId,
    entryDate: args.date,
    sourceType: "payment",
    memo: `${args.method.toUpperCase()} payment`,
    sourceId: args.paymentId,
    idempotencyKey: args.paymentId ? `payment:${args.paymentId}` : undefined,
    lines,
  });
}

/**
 * A processor payout reaches the owner's bank: DR bank, CR payments in transit
 * for the rent in it. The gap between the two is what the processor kept (an
 * expense), or card fees tenants paid on top of what it kept (a credit to the
 * same account).
 */
export function payoutEntry(args: { entityId: string; date: IsoDate; payoutId: string; payoutCents: Cents; rentCents: Cents }): JournalEntryDraft {
  assertCents(args.payoutCents, "Payout");
  assertCents(args.rentCents, "Rent");
  const side = (account: SystemAccountKey, debit: Cents): JournalLineDraft[] =>
    debit === 0 ? [] : [debit > 0 ? { account, debitCents: debit } : { account, creditCents: -debit }];
  return validateEntry({
    entityId: args.entityId,
    entryDate: args.date,
    sourceType: "adjustment",
    memo: "Stripe payout to your bank",
    idempotencyKey: `payout:${args.payoutId}`,
    lines: [
      ...side("cash_operating", args.payoutCents),
      ...side("payments_in_transit", -args.rentCents),
      ...side("payment_processing_fees", args.rentCents - args.payoutCents),
    ],
  });
}

/** An expense paid directly from operating cash. */
export function recordExpense(args: {
  entityId: string;
  date: IsoDate;
  amountCents: Cents;
  expense: ExpenseAccountKey;
  propertyId?: string;
  unitId?: string;
  vendorId?: string;
  memo: string;
  paidFrom?: Extract<SystemAccountKey, "cash_operating" | "owner_contributions">;
}): JournalEntryDraft {
  positive(args.amountCents, "Expense");
  const dims: Dimensions = { propertyId: args.propertyId, unitId: args.unitId, vendorId: args.vendorId };
  return validateEntry({
    entityId: args.entityId,
    entryDate: args.date,
    sourceType: "expense",
    memo: args.memo,
    lines: [
      { account: args.expense, debitCents: args.amountCents, ...dims },
      { account: args.paidFrom ?? "cash_operating", creditCents: args.amountCents, propertyId: args.propertyId },
    ],
  });
}

/**
 * Settle the deposit at move-out. The deposit first covers any unpaid balance,
 * then documented damages (income), and the rest is refunded to the tenant
 * along with any credit on their account. Damages the deposit can't cover are
 * charged to the tenant in a second entry.
 */
export function settleDepositAtMoveOut(args: {
  lease: LeaseContext;
  /** Identifies this settlement, so a repeat never posts twice. */
  settlementId: string;
  date: IsoDate;
  depositHeldCents: Cents;
  /** Positive when the tenant owes, negative when they have a credit. */
  balanceDueCents: Cents;
  damagesCents: Cents;
  /** The account the refund is paid from. */
  refundFrom?: string;
}): { entry: JournalEntryDraft; extraCharge: JournalEntryDraft | null; refundCents: Cents; stillOwedCents: Cents } {
  const { depositHeldCents: held, damagesCents: damages } = args;
  assertCents(args.balanceDueCents, "Balance");
  for (const [v, l] of [[held, "Deposit"], [damages, "Damages"]] as const) {
    assertCents(v, l);
    if (v < 0) throw new Error(`${l} cannot be negative`);
  }
  if (held === 0) throw new Error("No deposit is held for this lease");

  const dims = leaseDims(args.lease);
  const due = Math.max(args.balanceDueCents, 0);
  const credit = Math.max(-args.balanceDueCents, 0);
  const appliedToBalance = Math.min(held, due);
  const appliedToDamages = Math.min(held + credit - appliedToBalance, damages);
  const refund = held + credit - appliedToBalance - appliedToDamages;
  const uncoveredDamages = damages - appliedToDamages;

  const lines: JournalLineDraft[] = [{ account: "security_deposits_held", debitCents: held, ...dims }];
  if (credit > 0) lines.push({ account: "accounts_receivable", debitCents: credit, ...dims, memo: "Tenant credit used at move-out" });
  if (appliedToBalance > 0) lines.push({ account: "accounts_receivable", creditCents: appliedToBalance, ...dims, memo: "Deposit applied to balance" });
  if (appliedToDamages > 0) lines.push({ account: "deposit_forfeiture_income", creditCents: appliedToDamages, ...dims, memo: "Deposit applied to damages" });
  if (refund > 0) lines.push({ account: args.refundFrom ?? "cash_operating", creditCents: refund, propertyId: args.lease.propertyId, memo: "Deposit refund" });

  return {
    entry: validateEntry({
      entityId: args.lease.entityId,
      entryDate: args.date,
      sourceType: refund > 0 ? "deposit_refund" : "deposit_applied",
      memo: "Move-out deposit settlement",
      sourceId: args.lease.leaseId,
      idempotencyKey: `moveout:${args.settlementId}`,
      lines,
    }),
    extraCharge: uncoveredDamages > 0
      ? chargeTenant({
          lease: args.lease, date: args.date, amountCents: uncoveredDamages, income: "other_income", sourceType: "recurring_charge",
          memo: "Damages beyond the deposit", idempotencyKey: `moveout-extra:${args.settlementId}`,
        })
      : null,
    refundCents: refund,
    stillOwedCents: due - appliedToBalance + uncoveredDamages,
  };
}

/** Owner puts money in or takes money out. */
export function ownerTransfer(args: {
  entityId: string;
  date: IsoDate;
  amountCents: Cents;
  direction: "contribution" | "distribution";
  memo?: string;
}): JournalEntryDraft {
  positive(args.amountCents, "Amount");
  const contribution = args.direction === "contribution";
  return validateEntry({
    entityId: args.entityId,
    entryDate: args.date,
    sourceType: contribution ? "owner_contribution" : "owner_distribution",
    memo: args.memo ?? (contribution ? "Owner contribution" : "Owner distribution"),
    lines: contribution
      ? [
          { account: "cash_operating", debitCents: args.amountCents },
          { account: "owner_contributions", creditCents: args.amountCents },
        ]
      : [
          { account: "owner_distributions", debitCents: args.amountCents },
          { account: "cash_operating", creditCents: args.amountCents },
        ],
  });
}

// ---------------------------------------------------------------------------
// Owner accounting. Accounts are referenced by code (or system key) so
// owner-created bank and expense accounts work the same as system ones.
// ---------------------------------------------------------------------------

/** An expense paid now from a bank or cash account. */
export function expenseEntry(args: {
  entityId: string;
  date: IsoDate;
  amountCents: Cents;
  expenseAccount: string;
  paidFromAccount: string;
  propertyId?: string;
  unitId?: string;
  vendorId?: string;
  memo: string;
  /** What the expense is for, e.g. a maintenance request id. */
  sourceId?: string;
}): JournalEntryDraft {
  positive(args.amountCents, "Expense");
  return validateEntry({
    entityId: args.entityId,
    entryDate: args.date,
    sourceType: "expense",
    sourceId: args.sourceId,
    memo: args.memo,
    lines: [
      { account: args.expenseAccount, debitCents: args.amountCents, propertyId: args.propertyId, unitId: args.unitId, vendorId: args.vendorId },
      { account: args.paidFromAccount, creditCents: args.amountCents, propertyId: args.propertyId },
    ],
  });
}

/** A bill: the expense is recognized now and owed in accounts payable until paid. */
export function billEntry(args: {
  billId: string;
  entityId: string;
  date: IsoDate;
  amountCents: Cents;
  expenseAccount: string;
  propertyId?: string;
  vendorId?: string;
  memo: string;
}): JournalEntryDraft {
  positive(args.amountCents, "Bill");
  return validateEntry({
    entityId: args.entityId,
    entryDate: args.date,
    sourceType: "bill",
    sourceId: args.billId,
    idempotencyKey: `bill:${args.billId}`,
    memo: args.memo,
    lines: [
      { account: args.expenseAccount, debitCents: args.amountCents, propertyId: args.propertyId, vendorId: args.vendorId },
      { account: "accounts_payable", creditCents: args.amountCents, vendorId: args.vendorId },
    ],
  });
}

/** Paying an open bill from a bank account. */
export function billPaymentEntry(args: {
  billId: string;
  entityId: string;
  date: IsoDate;
  amountCents: Cents;
  paidFromAccount: string;
  vendorId?: string;
  memo: string;
  /** How many earlier payments of this bill were undone, so paying it again posts a new entry. */
  undonePayments?: number;
}): JournalEntryDraft {
  positive(args.amountCents, "Payment");
  return validateEntry({
    entityId: args.entityId,
    entryDate: args.date,
    sourceType: "bill_payment",
    sourceId: args.billId,
    idempotencyKey: `bill-payment:${args.billId}${args.undonePayments ? `:${args.undonePayments + 1}` : ""}`,
    memo: args.memo,
    lines: [
      { account: "accounts_payable", debitCents: args.amountCents, vendorId: args.vendorId },
      { account: args.paidFromAccount, creditCents: args.amountCents },
    ],
  });
}

/** Starting balance of a bank account, offset to opening balance equity. */
export function openingBalanceEntry(args: {
  entityId: string;
  date: IsoDate;
  amountCents: Cents;
  bankAccount: string;
}): JournalEntryDraft {
  positive(args.amountCents, "Opening balance");
  return validateEntry({
    entityId: args.entityId,
    entryDate: args.date,
    sourceType: "opening_balance",
    memo: "Opening balance",
    lines: [
      { account: args.bankAccount, debitCents: args.amountCents },
      { account: "opening_balance_equity", creditCents: args.amountCents },
    ],
  });
}

/** Owner money in or out of a specific bank account. */
export function ownerTransferEntry(args: {
  entityId: string;
  date: IsoDate;
  amountCents: Cents;
  direction: "contribution" | "distribution";
  bankAccount: string;
  memo?: string;
}): JournalEntryDraft {
  const draft = ownerTransfer(args);
  return validateEntry({
    ...draft,
    lines: draft.lines.map((l) => (l.account === "cash_operating" ? { ...l, account: args.bankAccount } : l)),
  });
}

/**
 * A deposit collected before the lease was imported: the owner already holds
 * it, so it's a liability against opening balance equity, not a tenant charge.
 */
export function importedDepositEntry(lease: LeaseContext, date: IsoDate, amountCents: Cents): JournalEntryDraft {
  positive(amountCents, "Deposit");
  const dims = leaseDims(lease);
  return validateEntry({
    entityId: lease.entityId,
    entryDate: date,
    sourceType: "opening_balance",
    memo: "Security deposit held (imported)",
    sourceId: lease.leaseId,
    idempotencyKey: `deposit:${lease.leaseId}`,
    lines: [
      { account: "opening_balance_equity", debitCents: amountCents, ...dims },
      { account: "security_deposits_held", creditCents: amountCents, ...dims },
    ],
  });
}

/**
 * What the tenant owed (positive) or had prepaid (negative) when the lease was
 * imported, offset to opening balance equity. A prepayment is a credit on the
 * tenant's receivable, the same as any payment made in advance, so the next
 * rent charge uses it up.
 */
export function importedBalanceEntry(lease: LeaseContext, date: IsoDate, balanceCents: Cents): JournalEntryDraft {
  assertCents(balanceCents, "Balance");
  if (balanceCents === 0) throw new Error("Balance must not be zero");
  const amount = Math.abs(balanceCents);
  const dims = leaseDims(lease);
  const owed = balanceCents > 0;
  return validateEntry({
    entityId: lease.entityId,
    entryDate: date,
    sourceType: "opening_balance",
    memo: owed ? "Balance owed (imported)" : "Prepaid rent (imported)",
    sourceId: lease.leaseId,
    idempotencyKey: `import-balance:${lease.leaseId}`,
    lines: [
      owed
        ? { account: "accounts_receivable", debitCents: amount, ...dims }
        : { account: "accounts_receivable", creditCents: amount, ...dims },
      owed
        ? { account: "opening_balance_equity", creditCents: amount, ...dims }
        : { account: "opening_balance_equity", debitCents: amount, ...dims },
    ],
  });
}
