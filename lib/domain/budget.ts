import { and, asc, count, eq, isNull, ne, or, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { budgetEntries, categories, categoryGroups } from "../db/schema";
import { getArchivedInUse } from "./category-amounts";
import { ownedBy } from "./scope";

export interface BudgetLine {
  categoryId: number;
  group: string;
  subgroup: string;
  kind: "income" | "expense";
  cents: number; // 0 when the category has no entry that month
  note?: string; // the cell's, when it has one
}

/** Previsto of every income and expense category for `month` (1–12) of `year`, in plano de contas order. */
export async function getBudgetMonth(db: Db, userId: UserId, year: number, month: number): Promise<BudgetLine[]> {
  const archivedInUse = await getArchivedInUse(db, userId, year);
  const rows = await db
    .select({
      categoryId: categories.id,
      group: categoryGroups.name,
      subgroup: categories.name,
      kind: sql<"income" | "expense">`${categories.kind}`,
      cents: sql<number>`coalesce(${budgetEntries.amountCents}, 0)`,
      note: budgetEntries.note,
      archived: sql<boolean>`${categories.archivedAt} IS NOT NULL`,
    })
    .from(categories)
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .leftJoin(
      budgetEntries,
      and(eq(budgetEntries.categoryId, categories.id), eq(budgetEntries.year, year), eq(budgetEntries.month, month)),
    )
    .where(and(ownedBy(categories.userId, userId), ne(categories.kind, "transfer")))
    .orderBy(asc(categoryGroups.sortOrder), asc(categories.sortOrder));
  // An archived category stays only where its year still has a Previsto or a Real.
  return rows.filter((r) => !r.archived || archivedInUse.has(r.categoryId)).map((r) => ({ categoryId: r.categoryId, group: r.group, subgroup: r.subgroup, kind: r.kind, cents: r.cents, note: r.note ?? undefined }));
}

/** A row that is budget: a note on an empty cell (worth 0) does not make its year have one. */
export const isBudgetEntry = or(ne(budgetEntries.amountCents, 0), isNull(budgetEntries.note));

/** How many budget entries `year` has (0: no budget). */
export async function countBudgetEntries(db: Db, userId: UserId, year: number): Promise<number> {
  const [{ n }] = await db.select({ n: count() }).from(budgetEntries).where(and(eq(budgetEntries.year, year), ownedBy(budgetEntries.userId, userId), isBudgetEntry));
  return n;
}

/** Years that have at least one budget entry, ascending. */
export async function getBudgetYears(db: Db, userId: UserId): Promise<number[]> {
  const rows = await db.selectDistinct({ year: budgetEntries.year }).from(budgetEntries).where(and(ownedBy(budgetEntries.userId, userId), isBudgetEntry)).orderBy(budgetEntries.year);
  return rows.map((r) => r.year);
}

export interface BudgetYearLine extends Omit<BudgetLine, "cents" | "note"> {
  months: number[]; // Previsto in cents for jan..dez (12 values; 0 where there is no entry)
  notes: Record<number, string>; // by month, 0 = jan; only the cells that have one
  paidOnce?: boolean;
}

/** Previsto of every income and expense category for all 12 months of `year`, in plano de contas order. */
export async function getBudgetYear(db: Db, userId: UserId, year: number, { includePaidOnce = true } = {}): Promise<BudgetYearLine[]> {
  const archivedInUse = await getArchivedInUse(db, userId, year);
  const rows = await db
    .select({
      categoryId: categories.id,
      group: categoryGroups.name,
      subgroup: categories.name,
      kind: sql<"income" | "expense">`${categories.kind}`,
      ...(includePaidOnce ? { paidOnce: categories.paidOnce } : {}),
      month: budgetEntries.month,
      cents: budgetEntries.amountCents,
      note: budgetEntries.note,
      archived: sql<boolean>`${categories.archivedAt} IS NOT NULL`,
    })
    .from(categories)
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .leftJoin(budgetEntries, and(eq(budgetEntries.categoryId, categories.id), eq(budgetEntries.year, year)))
    .where(and(ownedBy(categories.userId, userId), ne(categories.kind, "transfer")))
    .orderBy(asc(categoryGroups.sortOrder), asc(categories.sortOrder));
  const lines = new Map<number, BudgetYearLine>();
  for (const { month, cents, note, archived, ...line } of rows) {
    if (archived && !archivedInUse.has(line.categoryId)) continue;
    const found = lines.get(line.categoryId) ?? { ...line, months: Array<number>(12).fill(0), notes: {} };
    if (month !== null && cents !== null) found.months[month - 1] = cents;
    if (month !== null && note !== null) found.notes[month - 1] = note;
    lines.set(line.categoryId, found);
  }
  return [...lines.values()];
}
