import { and, between, eq, ne, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { categories, realEntries } from "../db/schema";
import type { CategoryAmount } from "../types";
import { getRealAmounts } from "./category-amounts";
import { isIncome } from "./category-totals";
import { MONTH_KEYS, type MonthKey } from "./reference-month";
import { ownedBy } from "./scope";

export interface AnnualSeries {
  incomeCents: number[]; // 12 values, Jan..Dez: "Total da Receita Líquida"
  expensesCents: number[]; // 12 values, Jan..Dez: sum of the expense groups
}

/** Monthly income and expense totals from the Real sheet rows. */
export function annualSeries(real: CategoryAmount[]): AnnualSeries {
  if (!real.some((r) => r.subgroup === null && isIncome(r))) throw new Error("Real: Receita total row not found");
  return summarize(real);
}

function summarize(real: CategoryAmount[]): AnnualSeries {
  const groups = real.filter((row) => row.subgroup === null);
  const income = groups.filter(isIncome);
  const expenses = groups.filter((row) => !isIncome(row));
  return {
    incomeCents: MONTH_KEYS.map((_, i) => income.reduce((sum, r) => sum + r.monthlyCents[i], 0)),
    expensesCents: MONTH_KEYS.map((_, i) => expenses.reduce((sum, r) => sum + r.monthlyCents[i], 0)),
  };
}

/** Real from transactions can have no income categories, unlike the imported sheet. */
export async function getAnnualSeries(db: Db, userId: UserId, year: number): Promise<AnnualSeries> {
  return summarize(await getRealAmounts(db, userId, year));
}

/** Include installment months even when no purchase was dated in that month. */
export async function getMonthsWithRealEntries(db: Db, userId: UserId, year: number) {
  const month = sql<number>`cast(substr(${realEntries.date}, 6, 2) as integer)`;
  const rows = await db.selectDistinct({ month }).from(realEntries)
    .innerJoin(categories, eq(categories.id, realEntries.categoryId))
    .where(and(ownedBy(realEntries.userId, userId), between(realEntries.date, `${year}-01-01`, `${year}-12-31`), ne(categories.kind, "transfer")));
  const months = new Set(rows.map((row) => row.month));
  return MONTH_KEYS.filter((_, index) => months.has(index + 1));
}

export interface ResultSummary {
  totalCents: number; // income − expenses over the months counted
  averageCents: number;
  through: MonthKey; // the last month counted
}

/** The result of the months of `year` that are over and have data; the one still running is left out. Null when none is. */
export function resultSummary(series: AnnualSeries, available: readonly MonthKey[], year: number, now: Date): ResultSummary | null {
  const ended = MONTH_KEYS.filter((month, index) => available.includes(month) && (year < now.getFullYear() || (year === now.getFullYear() && index < now.getMonth())));
  if (ended.length === 0) return null;
  const totalCents = ended.reduce((sum, month) => sum + series.incomeCents[MONTH_KEYS.indexOf(month)] - series.expensesCents[MONTH_KEYS.indexOf(month)], 0);
  return { totalCents, averageCents: Math.round(totalCents / ended.length), through: ended[ended.length - 1] };
}
