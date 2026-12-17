import { and, asc, between, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { budgetEntries, categories, categoryGroups, realEntries } from "../db/schema";
import type { CategoryAmount } from "../types";
import { ownedBy } from "./scope";

type MonthlyCents = Map<number, number[]>; // category id → 12 values, Jan..Dez

/**
 * Rows shaped like the Real and Previsto sheets: one per income or expense
 * subgroup, in plano de contas order, then one per group (subgroup null)
 * summing them. Transfers (Saque) are left out, as the sheets leave them out.
 */
async function sheetRows(db: Db, userId: UserId, cents: MonthlyCents, year: number): Promise<CategoryAmount[]> {
  const archivedInUse = await getArchivedInUse(db, userId, year);
  const row = (group: string, subgroup: string | null, monthlyCents: number[], income: boolean) => ({
    group,
    income,
    subgroup,
    monthlyCents,
    totalCents: monthlyCents.reduce((a, b) => a + b, 0),
  });
  const subgroups = (
    await db
      .select({ id: categories.id, group: categoryGroups.name, kind: categories.kind, subgroup: categories.name, archivedAt: categories.archivedAt })
      .from(categories)
      .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
      .where(and(ownedBy(categories.userId, userId), ne(categories.kind, "transfer")))
      .orderBy(asc(categoryGroups.sortOrder), asc(categoryGroups.id), asc(categories.sortOrder), asc(categories.id))
  )
    .filter((c) => !c.archivedAt || archivedInUse.has(c.id))
    .map((c) => row(c.group, c.subgroup, cents.get(c.id) ?? Array(12).fill(0), c.kind === "income"));
  const groups = [...new Set(subgroups.map((r) => r.group))].map((group) => {
    const rows = subgroups.filter((r) => r.group === group);
    return row(group, null, Array.from({ length: 12 }, (_, i) => rows.reduce((sum, r) => sum + r.monthlyCents[i], 0)), rows.some((r) => r.income));
  });
  return [...subgroups, ...groups];
}

function byCategory(rows: { categoryId: number; month: number; cents: number }[]): MonthlyCents {
  const cents: MonthlyCents = new Map();
  for (const { categoryId, month, cents: value } of rows) {
    const monthly = cents.get(categoryId) ?? cents.set(categoryId, Array(12).fill(0)).get(categoryId)!;
    monthly[month - 1] += value;
  }
  return cents;
}

/** The archived categories that still have a Previsto or a Real in `year`: the only archived ones its screens show (T62). */
export async function getArchivedInUse(db: Db, userId: UserId, year: number): Promise<Set<number>> {
  const [previsto, real] = await Promise.all([
    db
      .select({ id: budgetEntries.categoryId })
      .from(budgetEntries)
      .innerJoin(categories, eq(budgetEntries.categoryId, categories.id))
      .where(and(ownedBy(categories.userId, userId), eq(budgetEntries.year, year), isNotNull(categories.archivedAt), ne(budgetEntries.amountCents, 0))),
    db
      .select({ id: realEntries.categoryId })
      .from(realEntries)
      .innerJoin(categories, eq(realEntries.categoryId, categories.id))
      .where(and(ownedBy(categories.userId, userId), between(realEntries.date, `${year}-01-01`, `${year}-12-31`), isNotNull(categories.archivedAt), ne(realEntries.amountCents, 0))),
  ]);
  return new Set([...previsto, ...real].map((r) => r.id));
}

/** Real of every category with any, 12 months each (category id → Jan..Dez), card parcelas in their months (ADR-018). */
export async function getRealByCategory(db: Db, userId: UserId, year: number): Promise<Record<number, number[]>> {
  return Object.fromEntries(await realByCategory(db, userId, year));
}

async function realByCategory(db: Db, userId: UserId, year: number): Promise<MonthlyCents> {
  const month = sql<number>`cast(substr(${realEntries.date}, 6, 2) as integer)`;
  const rows = await db
    .select({ categoryId: realEntries.categoryId, month, cents: sql<number>`sum(${realEntries.amountCents})::int` })
    .from(realEntries)
    .innerJoin(categories, eq(realEntries.categoryId, categories.id))
    .where(and(ownedBy(categories.userId, userId), between(realEntries.date, `${year}-01-01`, `${year}-12-31`)))
    .groupBy(realEntries.categoryId, month);
  return byCategory(rows);
}

/** Real per category and month of `year`, summed from the transactions (ADR-008), card parcelas in their months (ADR-018). */
export async function getRealAmounts(db: Db, userId: UserId, year: number): Promise<CategoryAmount[]> {
  return sheetRows(db, userId, await realByCategory(db, userId, year), year);
}

/** Previsto per category and month of `year`, from the budget entries. */
export async function getPrevistoAmounts(db: Db, userId: UserId, year: number): Promise<CategoryAmount[]> {
  const rows = await db
    .select({ categoryId: budgetEntries.categoryId, month: budgetEntries.month, cents: budgetEntries.amountCents })
    .from(budgetEntries)
    .where(and(ownedBy(budgetEntries.userId, userId), eq(budgetEntries.year, year)));
  return sheetRows(db, userId, byCategory(rows), year);
}
