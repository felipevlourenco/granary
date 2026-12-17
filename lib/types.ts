export type AccountName =
  | "contaCorrente"
  | "contaConjunta"
  | "cartaoCredito"
  | "investimento";

/** Money is kept in integer cents everywhere to avoid float rounding. */
export type Balances = Record<AccountName, number>;

export interface Transaction {
  group: string; // Grupo
  subgroup: string; // Subgrupo
  code: string; // Código, e.g. "A1"
  date: string; // ISO date, YYYY-MM-DD
  description: string; // Descritivo
  amountCents: number; // Valor
  paymentMethod: string; // Meio de pagamento code (DP, DB, RD, DI, SQ…)
  balancesCents: Balances; // running balance after this row
}

export interface MonthlyFile {
  openingBalancesCents: Balances; // "SALDO DO MÊS ANTERIOR"
  transactions: Transaction[];
}

/** One row of real.csv / previsto.csv. subgroup null = the group's total row. */
export interface CategoryAmount {
  group: string; // Grupo ("Receita" for income in the sheets)
  income?: boolean; // from the category's type; rows without it (the sheets) are income when the group is "Receita"
  subgroup: string | null; // Subgrupo
  monthlyCents: number[]; // 12 values, Jan..Dez
  totalCents: number; // the sheet's Total column
}

/** One "Saldo Ativo N" row of investimentos.csv, in cents. */
export interface InvestmentAssetBalance {
  asset: string; // "Ativo 1", "Ativo 2"…
  initialCents: number; // SALDO INICIAL
  monthlyBalancesCents: number[]; // 12 values, Jan..Dez
  totalCents: number; // the sheet's TOTAL column
}
