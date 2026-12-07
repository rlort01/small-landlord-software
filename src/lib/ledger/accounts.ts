/** System GL account keys seeded for every entity (see the ledger migration). */
export const SYSTEM_ACCOUNTS = {
  cash_operating: { code: "1000", type: "asset" },
  cash_security_deposits: { code: "1010", type: "asset" },
  accounts_receivable: { code: "1100", type: "asset" },
  payments_in_transit: { code: "1200", type: "asset" },
  buildings: { code: "1500", type: "asset" },
  land: { code: "1510", type: "asset" },
  accumulated_depreciation: { code: "1590", type: "asset" },
  accounts_payable: { code: "2000", type: "liability" },
  security_deposits_held: { code: "2100", type: "liability" },
  prepaid_rent: { code: "2200", type: "liability" },
  mortgage_payable: { code: "2300", type: "liability" },
  owner_contributions: { code: "3000", type: "equity" },
  owner_distributions: { code: "3100", type: "equity" },
  opening_balance_equity: { code: "3900", type: "equity" },
  rent_income: { code: "4000", type: "income" },
  late_fee_income: { code: "4100", type: "income" },
  other_income: { code: "4200", type: "income" },
  deposit_forfeiture_income: { code: "4300", type: "income" },
  advertising: { code: "5000", type: "expense" },
  auto_travel: { code: "5100", type: "expense" },
  cleaning_maintenance: { code: "5200", type: "expense" },
  commissions: { code: "5300", type: "expense" },
  insurance: { code: "5400", type: "expense" },
  legal_professional: { code: "5500", type: "expense" },
  management_fees: { code: "5600", type: "expense" },
  mortgage_interest: { code: "5700", type: "expense" },
  other_interest: { code: "5800", type: "expense" },
  repairs: { code: "5900", type: "expense" },
  supplies: { code: "6000", type: "expense" },
  property_taxes: { code: "6100", type: "expense" },
  utilities: { code: "6200", type: "expense" },
  depreciation: { code: "6300", type: "expense" },
  other_expenses: { code: "6400", type: "expense" },
  payment_processing_fees: { code: "6500", type: "expense" },
} as const;

export type SystemAccountKey = keyof typeof SYSTEM_ACCOUNTS;

export type ExpenseAccountKey = {
  [K in SystemAccountKey]: (typeof SYSTEM_ACCOUNTS)[K]["type"] extends "expense" ? K : never;
}[SystemAccountKey];

export type IncomeAccountKey = {
  [K in SystemAccountKey]: (typeof SYSTEM_ACCOUNTS)[K]["type"] extends "income" ? K : never;
}[SystemAccountKey];
