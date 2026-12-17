"use server";

import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { authUsers } from "@/lib/db/schema";
import { requireUser, type UserId } from "../../lib/auth";
import { getDb, isForeignKeyError } from "../../lib/db/client";
import { budgetEntries, categories } from "../../lib/db/schema";
import { isBudgetEntry } from "../../lib/domain/budget";
import { lockLedger, touchesClosedMonth } from "../../lib/domain/closed-months";
import { ownedBy } from "../../lib/domain/scope";
import { budgetSchema } from "../../lib/schemas/budget.schema";
import { fieldErrors } from "../../lib/schemas/transaction.schema";

export interface BudgetState {
  ok: boolean;
  error?: string; // the amount field's message
  message?: string; // not tied to the field
}

function db() {
  const db = getDb();
  if (!db) throw new Error("The local profile is unavailable");
  return db;
}

/** Whether every id is one of the user's categories. */
async function ownsCategories(userId: UserId, ids: number[]): Promise<boolean> {
  const found = await db().select({ id: categories.id }).from(categories).where(and(inArray(categories.id, ids), ownedBy(categories.userId, userId)));
  return found.length === new Set(ids).size;
}

/** Sets a category's Previsto for one month, creating the entry if there is none. */
export async function saveBudgetEntry(_: BudgetState, formData: FormData): Promise<BudgetState> {
  const userId = await requireUser();
  const t = await getTranslations("budget");
  const parsed = budgetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const { amount } = fieldErrors<"amount">(parsed.error);
    return amount ? { ok: false, error: t(amount) } : { ok: false, message: t("invalidKey") };
  }
  const { amountCents } = parsed.data;
  if (!(await ownsCategories(userId, [parsed.data.categoryId]))) return { ok: false, message: t("unknownCategory") };
  try {
    const result = await db().transaction(async (tx) => {
      await lockLedger(tx, userId);
      if (await touchesClosedMonth(tx, userId, [parsed.data])) return { ok: false, message: t("monthClosed") };
      await tx
        .insert(budgetEntries)
        .values({ ...parsed.data, userId })
        .onConflictDoUpdate({ target: [budgetEntries.categoryId, budgetEntries.year, budgetEntries.month], set: { amountCents } });
      return { ok: true };
    });
    if (!result.ok) return result;
  } catch (error) {
    if (isForeignKeyError(error)) return { ok: false, message: t("unknownCategory") };
    throw error;
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export interface BudgetChange {
  categoryId: number;
  month: number; // 1–12
  cents: number;
}

const validYear = (year: unknown): year is number => Number.isInteger(year) && (year as number) >= 2000 && (year as number) <= 2100;

const MAX_CHANGES = 63 * 12; // every category, every month

/**
 * Sets several Previsto values of `year` at once (a repeat, a paste, an undo in the year grid):
 * all of them or none, in one statement. The last of two changes to the same cell wins.
 */
export async function saveBudgetEntries(year: number, changes: BudgetChange[]): Promise<BudgetState> {
  const userId = await requireUser();
  const t = await getTranslations("budget");
  const valid =
    validYear(year) &&
    Array.isArray(changes) &&
    changes.length > 0 &&
    changes.length <= MAX_CHANGES &&
    changes.every(
      (c) => Number.isInteger(c.categoryId) && c.categoryId > 0 && Number.isInteger(c.month) && c.month >= 1 && c.month <= 12 && Number.isInteger(c.cents) && Math.abs(c.cents) < 2 ** 31,
    );
  if (!valid) return { ok: false, message: t("invalidValues") };

  const cells = new Map(changes.map((c) => [`${c.categoryId}:${c.month}`, c]));
  if (!(await ownsCategories(userId, changes.map((c) => c.categoryId)))) return { ok: false, message: t("unknownCategory") };
  try {
    const result = await db().transaction(async (tx) => {
      await lockLedger(tx, userId);
      if (await touchesClosedMonth(tx, userId, changes.map(({ month }) => ({ year, month })))) return { ok: false, message: t("monthClosed") };
      await tx
        .insert(budgetEntries)
        .values([...cells.values()].map((c) => ({ userId, categoryId: c.categoryId, year, month: c.month, amountCents: c.cents })))
        .onConflictDoUpdate({ target: [budgetEntries.categoryId, budgetEntries.year, budgetEntries.month], set: { amountCents: sql`excluded.amount_cents` } });
      return { ok: true };
    });
    if (!result.ok) return result;
  } catch (error) {
    if (isForeignKeyError(error)) return { ok: false, message: t("unknownCategory") };
    throw error;
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

const MAX_NOTE = 500;

/**
 * Sets or removes (empty text) the note of one cell of the year grid; `month` is 1–12. A cell
 * with no Previsto gets a row worth 0 to hold it, which goes again with the note.
 */
export async function saveBudgetNote(year: number, month: number, categoryId: number, text: string): Promise<BudgetState> {
  const userId = await requireUser();
  const t = await getTranslations("budget");
  const valid =
    validYear(year) && Number.isInteger(month) && month >= 1 && month <= 12 &&
    Number.isInteger(categoryId) && categoryId > 0 && typeof text === "string";
  if (!valid) return { ok: false, message: t("invalidKey") };
  const note = text.replaceAll("\0", "").trim(); // Postgres text cannot hold NUL
  if (note.length > MAX_NOTE) return { ok: false, message: t("noteTooLong", { max: MAX_NOTE }) };
  if (!(await ownsCategories(userId, [categoryId]))) return { ok: false, message: t("unknownCategory") };

  const cell = and(
    eq(budgetEntries.categoryId, categoryId), eq(budgetEntries.year, year), eq(budgetEntries.month, month), ownedBy(budgetEntries.userId, userId),
  );
  const result = await db().transaction(async (tx) => {
    await lockLedger(tx, userId);
    if (await touchesClosedMonth(tx, userId, [{ year, month }])) return { ok: false, message: t("monthClosed") };
    if (note) {
      await tx.insert(budgetEntries)
        .values({ userId, categoryId, year, month, amountCents: 0, note })
        .onConflictDoUpdate({ target: [budgetEntries.categoryId, budgetEntries.year, budgetEntries.month], set: { note } });
    } else {
      await tx.delete(budgetEntries).where(and(cell, eq(budgetEntries.amountCents, 0)));
      await tx.update(budgetEntries).set({ note: null }).where(cell);
    }
    return { ok: true };
  });
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** Deletes every budget entry of `year`, notes included. */
export async function deleteBudget(year: number): Promise<BudgetState> {
  const userId = await requireUser();
  const t = await getTranslations("budget");
  if (!validYear(year)) return { ok: false, message: t("invalidKey") };
  const result = await db().transaction(async (tx) => {
    await lockLedger(tx, userId);
    const scope = and(eq(budgetEntries.year, year), ownedBy(budgetEntries.userId, userId));
    const months = await tx.selectDistinct({ year: budgetEntries.year, month: budgetEntries.month }).from(budgetEntries).where(scope);
    if (await touchesClosedMonth(tx, userId, months)) return { ok: false, message: t("monthClosed") };
    await tx.delete(budgetEntries).where(scope);
    return { ok: true };
  });
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** Fills `year`, which must have no budget yet, with the previous year's entries (all 12 months). */
export async function copyBudget(year: number): Promise<BudgetState> {
  const userId = await requireUser();
  const t = await getTranslations("budget");
  if (!validYear(year)) return { ok: false, message: t("invalidKey") };
  const result = await db().transaction(async (tx): Promise<BudgetState> => {
    await lockLedger(tx, userId);
    const entries = async (y: number) => (await tx.select({ n: count() }).from(budgetEntries).where(and(eq(budgetEntries.year, y), ownedBy(budgetEntries.userId, userId), isBudgetEntry)))[0].n;
    if ((await entries(year)) > 0) return { ok: false, message: t("hasBudget", { year: String(year) }) };
    if ((await entries(year - 1)) === 0) return { ok: false, message: t("nothingToCopy", { year: String(year - 1) }) };
    const source = await tx.select({ categoryId: budgetEntries.categoryId, month: budgetEntries.month, amountCents: budgetEntries.amountCents })
      .from(budgetEntries)
      .innerJoin(categories, eq(categories.id, budgetEntries.categoryId))
      .where(and(isNull(categories.archivedAt), eq(budgetEntries.year, year - 1), ownedBy(budgetEntries.userId, userId)));
    if (await touchesClosedMonth(tx, userId, source.map(({ month }) => ({ year, month })))) return { ok: false, message: t("monthClosed") };
    if (source.length) {
      await tx.insert(budgetEntries)
        .values(source.map((entry) => ({ ...entry, userId, year })))
        .onConflictDoUpdate({ target: [budgetEntries.categoryId, budgetEntries.year, budgetEntries.month], set: { amountCents: sql`excluded.amount_cents` } });
    }
    return { ok: true };
  });
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

export async function saveBudgetFold(groups: string[]) {
  if (!Array.isArray(groups) || groups.length > 500 || groups.some((name) => typeof name !== "string" || name.length > 120)) return false;
  try {
    await db().update(authUsers).set({ budgetFolded: [...new Set(groups)] }).where(eq(authUsers.id, await requireUser()));
    return true;
  } catch {
    return false;
  }
}
