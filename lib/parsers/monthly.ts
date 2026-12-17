import { readFile } from "node:fs/promises";
import Papa from "papaparse";
import { balancesSchema, transactionRowSchema } from "../schemas/monthly.schema";
import type { MonthlyFile, Transaction } from "../types";

// Layout of a monthly sheet export (jan.csv … dez.csv), 0-based rows/columns:
// rows 0–4 are titles and headers, row 5 holds the previous month's closing
// balances, then one row per transaction, ended by a "Saldo no mês" row.
// Rows with only a balance and no transaction can appear inside the table.
const HEADER_ROW = 4;
const OPENING_ROW = 5;
const FIRST_TX_ROW = 6;
const BALANCE_COLS = [9, 10, 11, 12] as const;
const END_MARKER = "Saldo no mês";

const balancesOf = (row: string[]) => {
  const [contaCorrente, contaConjunta, cartaoCredito, investimento] = BALANCE_COLS.map((c) => row[c] ?? "");
  return { contaCorrente, contaConjunta, cartaoCredito, investimento };
};

export function parseMonthly(csv: string): MonthlyFile {
  const rows = Papa.parse<string[]>(csv, { delimiter: ";" }).data;

  if (rows[HEADER_ROW]?.[1]?.trim() !== "GRUPO DE CONTA") {
    throw new Error('Not a monthly sheet export: "GRUPO DE CONTA" header not found on row 5');
  }

  const openingBalancesCents = balancesSchema.parse(balancesOf(rows[OPENING_ROW] ?? []));

  const transactions: Transaction[] = [];
  for (let i = FIRST_TX_ROW; i < rows.length; i++) {
    const row = rows[i];
    if (row[5]?.trim() === END_MARKER) break;
    // Column 0 is unused (the export puts a stray "1" there on the last row).
    if (row.slice(1, 8).every((c) => c.trim() === "")) continue;
    const result = transactionRowSchema.safeParse({
      group: row[1],
      subgroup: row[2],
      code: row[3],
      date: row[4],
      description: row[5],
      amountCents: row[6],
      paymentMethod: row[7],
      balancesCents: balancesOf(row),
    });
    if (!result.success) {
      const issues = result.error.issues.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ");
      throw new Error(`Invalid transaction on line ${i + 1}: ${issues}`);
    }
    transactions.push(result.data);
  }

  return { openingBalancesCents, transactions };
}

export async function readMonthlyFile(path: string): Promise<MonthlyFile> {
  return parseMonthly(await readFile(path, "utf8"));
}
