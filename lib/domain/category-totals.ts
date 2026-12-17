import { and, asc, between, eq, ne, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { categories, categoryGroups, realEntries } from "../db/schema";
import { MONTH_KEYS, type MonthKey, monthDates } from "./reference-month";
import { ownedBy } from "./scope";

export interface SubgroupTotal {
  subgroup: string;
  totalCents: number;
}

export interface GroupTotal {
  group: string;
  income?: boolean; // the group's categories are income (their type); without it, the group named "Receita"
  totalCents: number; // sum of its subgroups
  subgroups: SubgroupTotal[];
}

export interface CategoryTotals {
  groups: GroupTotal[]; // in the order of the rows given, as are their subgroups
  totalCents: number; // "Total do mês": sum of the expense groups (all but Receita)
}

/** The sheets' name for income, used only for rows that do not say whether they are income. */
export const INCOME_GROUP = "Receita";

/** Income by the category type when the row has it, else by the sheets' group name. */
export const isIncome = (row: { group: string; income?: boolean }) => row.income ?? row.group === INCOME_GROUP;

/**
 * Transactions summed per Grupo/Subgrupo, in cents, in the order given. Only
 * categories with transactions appear. "Total do mês" leaves income out, like
 * the sheet's "Total das despesas".
 */
export function categoryTotals(rows: { group: string; income?: boolean; subgroup: string; amountCents: number }[]): CategoryTotals {
  const groups = new Map<string, Map<string, number>>();
  const incomeOf = new Map<string, boolean | undefined>();
  for (const { group, income, subgroup, amountCents } of rows) {
    if (!incomeOf.has(group)) incomeOf.set(group, income);
    const subgroups = groups.get(group) ?? groups.set(group, new Map()).get(group)!;
    subgroups.set(subgroup, (subgroups.get(subgroup) ?? 0) + amountCents);
  }

  const result: GroupTotal[] = [...groups].map(([group, subgroups]) => {
    const subs = [...subgroups].map(([subgroup, totalCents]) => ({ subgroup, totalCents }));
    const income = incomeOf.get(group);
    return { group, ...(income === undefined ? {} : { income }), totalCents: subs.reduce((sum, s) => sum + s.totalCents, 0), subgroups: subs };
  });
  const totalCents = result.filter((g) => !isIncome(g)).reduce((sum, g) => sum + g.totalCents, 0);
  return { groups: result, totalCents };
}

/**
 * categoryTotals of a month of `year`, in plano de contas order (as Real vs. previsto lists them), card parcelas in their months (ADR-018). Transfers (Saque) are
 * left out, as the Real sheet drops them.
 */
export async function getCategoryTotals(db: Db, userId: UserId, year: number, month: MonthKey): Promise<CategoryTotals> {
  const [from, to] = monthDates(year, MONTH_KEYS.indexOf(month));
  const rows = await db
    .select({ group: categoryGroups.name, income: sql<boolean>`${categories.kind} = 'income'`, subgroup: categories.name, amountCents: realEntries.amountCents })
    .from(realEntries)
    .innerJoin(categories, eq(realEntries.categoryId, categories.id))
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .where(and(ownedBy(categories.userId, userId), between(realEntries.date, from, to), ne(categories.kind, "transfer")))
    .orderBy(asc(categoryGroups.sortOrder), asc(categoryGroups.id), asc(categories.sortOrder), asc(categories.id));
  return categoryTotals(rows);
}
