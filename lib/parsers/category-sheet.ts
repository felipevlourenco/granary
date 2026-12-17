import Papa from "papaparse";
import { categoryValuesSchema } from "../schemas/category-amount.schema";
import type { CategoryAmount } from "../types";

// Shared core of the real.csv and previsto.csv parsers: both sheets have the
// same layout, labels in column 1:
//   sheet title ("Real" / "Previsto") in the first row;
//   "Receita" header (Janeiro…Dezembro, Total), income subgroups,
//   "Total da Receita Líquida";
//   expense header ("Despesa" in Real, "2 - Detalhamento de despesas" in
//   Previsto), then per group: the group row and its subgroup rows,
//   "Total das despesas";
//   then summary sections, one of which lists the expense groups under
//   "Total de Despesas" until "Saldo Mensal…". Nothing in a row says whether it
//   is a group or a subgroup, so the group names come from that list.
// Labels are only trimmed (inner spaces kept) so they match the monthly files.
const label = (row: string[]) => (row[1] ?? "").trim();

const findRow = (rows: string[][], test: (l: string, row: string[]) => boolean, from = 0) =>
  rows.findIndex((r, i) => i >= from && test(label(r), r));

export type CategorySheet = "Real" | "Previsto";

const isExpenseHeader = (l: string) => l === "Despesa" || /detalhamento de despesas$/i.test(l);

function expenseGroups(rows: string[][], file: string): Set<string> {
  const start = findRow(rows, (l) => l === "Total de Despesas");
  if (start < 0) throw new Error(`${file}: "Total de Despesas" summary not found`);
  const groups = new Set<string>();
  for (const row of rows.slice(start + 1)) {
    const l = label(row);
    if (l.startsWith("Saldo Mensal")) break;
    if (l) groups.add(l);
  }
  return groups;
}

function values(row: string[], line: number, file: string) {
  const result = categoryValuesSchema.safeParse({ monthlyCents: row.slice(2, 14), totalCents: row[14] ?? "" });
  if (!result.success) {
    const issues = result.error.issues.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ");
    throw new Error(`${file} line ${line} (${label(row)}): ${issues}`);
  }
  return result.data;
}

export function parseCategorySheet(csv: string, sheet: CategorySheet): CategoryAmount[] {
  const file = `${sheet.toLowerCase()}.csv`;
  const rows = Papa.parse<string[]>(csv, { delimiter: ";" }).data;
  if (!rows[0]?.some((c) => c.trim() === sheet)) {
    throw new Error(`Not a ${sheet} sheet export: "${sheet}" title not found in the first row`);
  }

  const receitaHeader = findRow(rows, (l, r) => l === "Receita" && r[2]?.trim() === "Janeiro");
  const receitaTotal = findRow(rows, (l) => l.startsWith("Total da Receita"), receitaHeader);
  const despesaHeader = findRow(rows, isExpenseHeader, receitaTotal);
  const despesaTotal = findRow(rows, (l) => l.toLowerCase() === "total das despesas", despesaHeader);
  if ([receitaHeader, receitaTotal, despesaHeader, despesaTotal].some((i) => i < 0)) {
    throw new Error(`Not a ${sheet} sheet export: Receita/Despesa sections not found`);
  }

  const at = (i: number) => values(rows[i], i + 1, file);
  const result: CategoryAmount[] = [{ group: "Receita", subgroup: null, ...at(receitaTotal) }];
  for (let i = receitaHeader + 1; i < receitaTotal; i++) {
    if (label(rows[i])) result.push({ group: "Receita", subgroup: label(rows[i]), ...at(i) });
  }

  const groups = expenseGroups(rows, file);
  let group: string | null = null;
  for (let i = despesaHeader + 1; i < despesaTotal; i++) {
    const l = label(rows[i]);
    if (!l) continue;
    if (groups.has(l)) {
      group = l;
      result.push({ group, subgroup: null, ...at(i) });
    } else if (group) {
      result.push({ group, subgroup: l, ...at(i) });
    } else {
      throw new Error(`${file} line ${i + 1}: "${l}" comes before any expense group`);
    }
  }
  return result;
}
