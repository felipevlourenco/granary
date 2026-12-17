import { readFile } from "node:fs/promises";
import Papa from "papaparse";
import { assetBalanceSchema } from "../schemas/investment.schema";
import type { InvestmentAssetBalance } from "../types";

// Layout of the "Investimentos" sheet export (investimentos.csv), 0-based
// columns: 1 DATA INICIAL, 2 TIPO DE INVESTIMENTO (row labels), 3 SALDO
// INICIAL, 4–15 JAN–DEZ, 16 TOTAL. One block per asset: an "Ativo N" row, its
// movement rows, then "Saldo Ativo N" with the month-end balances. Phase 1
// only needs those balance rows; "TOTAL DE INVESTIMENTOS" closes the table.
const label = (row: string[]) => (row[2] ?? "").trim();
const MONTH_COLS = { first: 4, total: 16 };

export function parseInvestimentos(csv: string): InvestmentAssetBalance[] {
  const rows = Papa.parse<string[]>(csv, { delimiter: ";" }).data;

  const header = rows.findIndex((r) => r[MONTH_COLS.first]?.trim() === "JAN");
  if (!rows[0]?.[0]?.includes("Resumo dos Investimentos") || header < 0 || rows[header][MONTH_COLS.total]?.trim() !== "TOTAL") {
    throw new Error("Not an Investimentos sheet export: title or JAN…TOTAL header not found");
  }

  const assets: InvestmentAssetBalance[] = [];
  let asset: string | null = null;
  for (let i = header + 1; i < rows.length; i++) {
    const l = label(rows[i]);
    if (l === "TOTAL DE INVESTIMENTOS") return assets;
    if (/^Ativo\b/.test(l)) asset = l;
    if (!asset || l !== `Saldo ${asset}`) continue;

    const row = rows[i];
    const result = assetBalanceSchema.safeParse({
      initialCents: row[3] ?? "",
      monthlyBalancesCents: row.slice(MONTH_COLS.first, MONTH_COLS.first + 12),
      totalCents: row[MONTH_COLS.total] ?? "",
    });
    if (!result.success) {
      const issues = result.error.issues.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ");
      throw new Error(`investimentos.csv line ${i + 1} (${l}): ${issues}`);
    }
    assets.push({ asset, ...result.data });
  }
  throw new Error('investimentos.csv: "TOTAL DE INVESTIMENTOS" row not found');
}

export async function readInvestimentosFile(path: string): Promise<InvestmentAssetBalance[]> {
  return parseInvestimentos(await readFile(path, "utf8"));
}
