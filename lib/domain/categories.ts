import { lockLedger, monthFromDate, touchesClosedMonth } from "./closed-months";
import { and, asc, count, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { budgetEntries, categories, categoryGroups, invoices, transactions } from "../db/schema";
import { type CategoryInput, INCOME_GROUP_NAME } from "../schemas/category.schema";
import { fail, type Outcome, type Refusal } from "./refusal";
import { ownedBy } from "./scope";

export interface CategoryRow {
  id: number;
  groupId: number;
  name: string;
  kind: "income" | "expense" | "transfer";
  archived: boolean;
  launches: number; // transactions
  planned: number; // months with a Previsto other than zero
  own: boolean; // written by the app (bill payment, transfers like Saque): renamed, never archived or deleted
  locked: boolean; // has launches, a Previsto or a planned invoice: the type can no longer change
  paidOnce: boolean;
}

export interface GroupRow {
  id: number;
  name: string;
  income: boolean; // the Receita group
  categories: CategoryRow[]; // the active ones, in order
  total: number; // with the archived ones: a group is deleted only when it has none
}

export interface CategoriesPage {
  groups: GroupRow[]; // groups that have an active category, or none at all (so they can be deleted)
  archived: (CategoryRow & { group: string })[];
}

export async function getCategoriesPage(db: Db, userId: UserId): Promise<CategoriesPage> {
  const [groups, rows, launches, planned, invoiced] = await Promise.all([
    db.select().from(categoryGroups).where(ownedBy(categoryGroups.userId, userId)).orderBy(asc(categoryGroups.sortOrder), asc(categoryGroups.id)),
    db.select().from(categories).where(ownedBy(categories.userId, userId)).orderBy(asc(categories.sortOrder), asc(categories.id)),
    db.select({ id: transactions.categoryId, n: count() }).from(transactions).where(ownedBy(transactions.userId, userId)).groupBy(transactions.categoryId),
    db
      .select({ id: budgetEntries.categoryId, n: count() })
      .from(budgetEntries)
      .where(and(ne(budgetEntries.amountCents, 0), ownedBy(budgetEntries.userId, userId)))
      .groupBy(budgetEntries.categoryId),
    db.select({ id: invoices.categoryId, n: count() }).from(invoices).where(ownedBy(invoices.userId, userId)).groupBy(invoices.categoryId), // T187
  ]);
  const all: (CategoryRow & { group: string })[] = rows.map((c) => {
    const l = launches.find((x) => x.id === c.id)?.n ?? 0;
    const p = planned.find((x) => x.id === c.id)?.n ?? 0;
    return {
      id: c.id,
      groupId: c.groupId,
      group: groups.find((g) => g.id === c.groupId)?.name ?? "",
      name: c.name,
      kind: c.kind,
      archived: c.archivedAt !== null,
      launches: l,
      planned: p,
      own: c.role !== null || c.kind === "transfer",
      paidOnce: c.paidOnce,
      locked: l > 0 || p > 0 || (invoiced.find((x) => x.id === c.id)?.n ?? 0) > 0,
    };
  });
  const result = groups.map((g): GroupRow => {
    const mine = all.filter((c) => c.groupId === g.id);
    return { id: g.id, name: g.name, income: g.name === INCOME_GROUP_NAME, categories: mine.filter((c) => !c.archived), total: mine.length };
  });
  return { groups: result.filter((g) => g.categories.length > 0 || g.total === 0), archived: all.filter((c) => c.archived) };
}

/** The expense groups' names (all but Receita), oldest first, archived too: what lib/group-colors.ts reads. */
export async function getExpenseGroupNames(db: Db, userId: UserId): Promise<string[]> {
  const rows = await db
    .select({ name: categoryGroups.name })
    .from(categoryGroups)
    .where(and(ownedBy(categoryGroups.userId, userId), ne(categoryGroups.name, INCOME_GROUP_NAME)))
    .orderBy(asc(categoryGroups.id));
  return rows.map((row) => row.name);
}

const sameName = (column: typeof categories.name | typeof categoryGroups.name, name: string) => sql`lower(${column}) = lower(${name})`;

/** The letter a group's codes start with: the one its categories already use, else its initial, else the next one free. */
async function letterFor(db: Db, userId: UserId, groupId: number, groupName: string): Promise<string> {
  const [own] = await db.select({ code: categories.code }).from(categories).where(and(eq(categories.groupId, groupId), ownedBy(categories.userId, userId))).limit(1);
  if (own) return own.code.replace(/\d+$/, "");
  const taken = new Set((await db.select({ code: categories.code }).from(categories).where(ownedBy(categories.userId, userId))).map((c) => c.code.replace(/\d+$/, "")));
  const initial = groupName.normalize("NFD").replace(/[^A-Za-z]/g, "").toUpperCase();
  const letters = [...initial, ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  return letters.find((l) => !taken.has(l)) ?? "Z";
}

async function nextCode(db: Db, userId: UserId, letter: string): Promise<string> {
  const rows = await db.select({ code: categories.code }).from(categories).where(and(ownedBy(categories.userId, userId), sql`${categories.code} ~ ${`^${letter}[0-9]+$`}`));
  const top = Math.max(0, ...rows.map((r) => Number(r.code.slice(letter.length))));
  return `${letter}${top + 1}`;
}

const lastOrder = async (db: Db, groupId: number) => {
  const [row] = await db.select({ top: sql<number>`coalesce(max(${categories.sortOrder}), 0)`.mapWith(Number) }).from(categories).where(eq(categories.groupId, groupId));
  return row.top;
};

/** The group for a new category: income goes to Receita; an expense to the picked group, or a typed one (made if new). */
async function resolveGroup(db: Db, userId: UserId, input: CategoryInput): Promise<{ id: number; name: string } | string> {
  const byName = async (name: string) => (await db.select().from(categoryGroups).where(and(ownedBy(categoryGroups.userId, userId), sameName(categoryGroups.name, name))))[0];
  if (input.kind === "income") {
    const existing = await byName(INCOME_GROUP_NAME);
    if (existing) return existing;
    return createGroup(db, userId, INCOME_GROUP_NAME);
  }
  if (input.groupId) {
    const [group] = await db.select().from(categoryGroups).where(and(eq(categoryGroups.id, input.groupId), ownedBy(categoryGroups.userId, userId)));
    if (!group) return "groupNotFound";
    if (group.name === INCOME_GROUP_NAME) return "incomeGroupOnlyIncome";
    return group;
  }
  const typed = input.newGroup ?? "";
  if (typed.toLowerCase() === INCOME_GROUP_NAME.toLowerCase()) return "incomeGroupOnlyIncome";
  return (await byName(typed)) ?? createGroup(db, userId, typed);
}

async function createGroup(db: Db, userId: UserId, name: string) {
  const [{ top }] = await db.select({ top: sql<number>`coalesce(max(${categoryGroups.sortOrder}), 0)`.mapWith(Number) }).from(categoryGroups).where(ownedBy(categoryGroups.userId, userId));
  const [group] = await db.insert(categoryGroups).values({ userId, name, sortOrder: top + 1 }).returning();
  return group;
}

/** A new category, last in its group, with a code made from the group's letter. */
export async function createCategory(db: Db, userId: UserId, input: CategoryInput): Promise<{ ok: true; id: number; name: string; group: string; groupId: number } | Refusal> {
  const group = await resolveGroup(db, userId, input);
  if (typeof group === "string") return fail(group);
  const [clash] = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.groupId, group.id), sameName(categories.name, input.name)));
  if (clash) return fail("categoryExists", { values: { name: input.name, group: group.name } });
  const code = await nextCode(db, userId, await letterFor(db, userId, group.id, group.name));
  const [made] = await db
    .insert(categories)
    .values({ userId, groupId: group.id, code, name: input.name, kind: input.kind, sortOrder: (await lastOrder(db, group.id)) + 1, paidOnce: input.kind === "expense" && !!input.paidOnce })
    .returning({ id: categories.id });
  return { ok: true, id: made.id, name: input.name, group: group.name, groupId: group.id };
}

async function find(db: Db, userId: UserId, id: number) {
  const [row] = await db.select().from(categories).where(and(eq(categories.id, id), ownedBy(categories.userId, userId)));
  return row;
}

/** A bill paid once a month (rent, internet): the pace then says paid or not. */
export async function setPaidOnce(db: Db, userId: UserId, id: number, paidOnce: boolean): Promise<void> {
  await db.update(categories).set({ paidOnce }).where(and(
    eq(categories.id, id), ownedBy(categories.userId, userId), eq(categories.kind, "expense"), isNull(categories.role),
  ));
}

/** Renames; the name stays unique in its group. */
export async function renameCategory(db: Db, userId: UserId, id: number, name: string): Promise<Outcome> {
  const category = await find(db, userId, id);
  if (!category) return fail("categoryNotFound");
  const [clash] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.groupId, category.groupId), sameName(categories.name, name), ne(categories.id, id)));
  if (clash) return fail("categoryNameTaken");
  await db.update(categories).set({ name }).where(eq(categories.id, id));
  return { ok: true };
}

export async function renameGroup(db: Db, userId: UserId, id: number, name: string): Promise<Outcome> {
  const [group] = await db.select().from(categoryGroups).where(and(eq(categoryGroups.id, id), ownedBy(categoryGroups.userId, userId)));
  if (!group) return fail("groupNotFound");
  if (group.name === INCOME_GROUP_NAME || name.toLowerCase() === INCOME_GROUP_NAME.toLowerCase()) return fail("incomeGroupName");
  const [clash] = await db.select({ id: categoryGroups.id }).from(categoryGroups).where(and(ownedBy(categoryGroups.userId, userId), sameName(categoryGroups.name, name), ne(categoryGroups.id, id)));
  if (clash) return fail("groupNameTaken");
  await db.update(categoryGroups).set({ name }).where(eq(categoryGroups.id, id));
  return { ok: true };
}

/**
 * Income or expense. Locked once the category has a launch or a Previsto, and for the app's own ones.
 * Income goes to Receita; an expense needs `groupId`, one of the expense groups.
 */
export async function setCategoryKind(db: Db, userId: UserId, id: number, kind: "income" | "expense", groupId?: number): Promise<Outcome> {
  const category = await find(db, userId, id);
  if (!category) return fail("categoryNotFound");
  if (category.kind === kind) return { ok: true };
  if (category.kind === "transfer") return fail("categoryIsApps");
  const page = await getCategoriesPage(db, userId);
  const row = [...page.groups.flatMap((g) => g.categories), ...page.archived].find((c) => c.id === id);
  if (row?.locked) return fail("kindLocked");
  const target =
    kind === "income"
      ? (await db.select().from(categoryGroups).where(and(eq(categoryGroups.name, INCOME_GROUP_NAME), ownedBy(categoryGroups.userId, userId))))[0]
      : groupId
        ? (await db.select().from(categoryGroups).where(and(eq(categoryGroups.id, groupId), ownedBy(categoryGroups.userId, userId))))[0]
        : undefined;
  if (!target) return fail(kind === "income" ? "noIncomeGroup" : "chooseExpenseGroup");
  if ((target.name === INCOME_GROUP_NAME) !== (kind === "income")) return fail("incomeVsExpenseGroups");
  const [clash] = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.groupId, target.id), sameName(categories.name, category.name)));
  if (clash) return fail("categoryExists", { values: { name: category.name, group: target.name } });
  await db.update(categories).set({ kind, paidOnce: false, groupId: target.id, sortOrder: (await lastOrder(db, target.id)) + 1 }).where(eq(categories.id, id));
  return { ok: true };
}

/** Moves a category to the end of another group. Income stays in Receita, expenses out of it. */
export async function moveCategory(db: Db, userId: UserId, id: number, groupId: number): Promise<Outcome> {
  const category = await find(db, userId, id);
  if (!category) return fail("categoryNotFound");
  const [group] = await db.select().from(categoryGroups).where(and(eq(categoryGroups.id, groupId), ownedBy(categoryGroups.userId, userId)));
  if (!group) return fail("groupNotFound");
  if (group.id === category.groupId) return { ok: true };
  if ((group.name === INCOME_GROUP_NAME) !== (category.kind === "income")) return fail("incomeVsExpenseGroups");
  const [clash] = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.groupId, groupId), sameName(categories.name, category.name)));
  if (clash) return fail("categoryExists", { values: { name: category.name, group: group.name } });
  await db.update(categories).set({ groupId, sortOrder: (await lastOrder(db, groupId)) + 1 }).where(eq(categories.id, id));
  return { ok: true };
}

/** The order of a group's active categories: `ids` first to last. */
export async function reorderCategories(db: Db, userId: UserId, groupId: number, ids: number[]): Promise<Outcome> {
  const rows = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.groupId, groupId), ownedBy(categories.userId, userId), isNull(categories.archivedAt), inArray(categories.id, ids)));
  if (rows.length !== new Set(ids).size) return fail("categoriesInvalid");
  await db.transaction(async (tx) => {
    for (const [i, id] of ids.entries()) await tx.update(categories).set({ sortOrder: i + 1 }).where(eq(categories.id, id));
  });
  return { ok: true };
}

/** Deletes a category nothing refers to: no launch, no Previsto. Otherwise it has to be archived. */
export async function deleteCategory(db: Db, userId: UserId, id: number): Promise<Outcome> {
  const category = await find(db, userId, id);
  if (!category) return fail("categoryNotFound");
  if (category.role !== null || category.kind === "transfer") return fail("categoryIsApps");
  const [{ n }] = await db.select({ n: count() }).from(transactions).where(and(eq(transactions.categoryId, id), ownedBy(transactions.userId, userId)));
  const [{ p }] = await db.select({ p: count() }).from(budgetEntries).where(and(eq(budgetEntries.categoryId, id), ne(budgetEntries.amountCents, 0)));
  const [{ i }] = await db.select({ i: count() }).from(invoices).where(and(eq(invoices.categoryId, id), ownedBy(invoices.userId, userId))); // T187: planned in it
  if (n > 0 || p > 0 || i > 0) return fail("categoryHasData");
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    const budget = await tx.selectDistinct({ year: budgetEntries.year, month: budgetEntries.month }).from(budgetEntries)
      .where(and(eq(budgetEntries.categoryId, id), ownedBy(budgetEntries.userId, userId)));
    if (await touchesClosedMonth(tx, userId, budget)) return fail("monthClosed");
    await tx.delete(budgetEntries).where(eq(budgetEntries.categoryId, id)); // only zeros are left, with their notes
    await tx.delete(categories).where(eq(categories.id, id));
    return { ok: true };
  });
}

/** Archives: out of the pickers, history and totals untouched. */
export async function archiveCategory(db: Db, userId: UserId, id: number): Promise<Outcome> {
  const category = await find(db, userId, id);
  if (!category) return fail("categoryNotFound");
  if (category.role !== null || category.kind === "transfer") return fail("categoryIsApps");
  if (category.archivedAt) return fail("categoryAlreadyArchived");
  await db.update(categories).set({ archivedAt: new Date() }).where(eq(categories.id, id));
  return { ok: true };
}

/** Brings an archived category back, last in its group. */
export async function restoreCategory(db: Db, userId: UserId, id: number): Promise<Outcome> {
  const category = await find(db, userId, id);
  if (!category || !category.archivedAt) return fail("categoryNotArchived");
  await db.update(categories).set({ archivedAt: null, sortOrder: (await lastOrder(db, category.groupId)) + 1 }).where(eq(categories.id, id));
  return { ok: true };
}

/** An empty group (not even an archived category in it) can go. */
export async function deleteGroup(db: Db, userId: UserId, id: number): Promise<Outcome> {
  const [group] = await db.select().from(categoryGroups).where(and(eq(categoryGroups.id, id), ownedBy(categoryGroups.userId, userId)));
  if (!group) return fail("groupNotFound");
  if (group.name === INCOME_GROUP_NAME) return fail("incomeGroupNoDelete");
  const [{ n }] = await db.select({ n: count() }).from(categories).where(and(eq(categories.groupId, id), ownedBy(categories.userId, userId)));
  if (n > 0) return fail("groupNotEmpty");
  await db.delete(categoryGroups).where(eq(categoryGroups.id, id));
  return { ok: true };
}

/**
 * Merges `sourceId` into `targetId`: its transactions, budget entries and planned invoices move to the target
 * (a month both have adds up, and keeps both notes) and the source is archived. Same type, both active, neither
 * the app's own. Real and Previsto totals do not change.
 */
export async function mergeCategory(db: Db, userId: UserId, sourceId: number, targetId: number): Promise<Outcome> {
  if (sourceId === targetId) return fail("mergeSame");
  const [source, target] = await Promise.all([find(db, userId, sourceId), find(db, userId, targetId)]);
  if (!source || !target) return fail("categoryNotFound");
  if (source.role !== null || source.kind === "transfer" || target.role !== null || target.kind === "transfer") return fail("categoryIsApps");
  if (source.archivedAt || target.archivedAt) return fail("mergeOnlyActive");
  if (source.kind !== target.kind) return fail("mergeSameKind");
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    const budget = await tx.selectDistinct({ year: budgetEntries.year, month: budgetEntries.month }).from(budgetEntries)
      .where(and(eq(budgetEntries.categoryId, sourceId), ownedBy(budgetEntries.userId, userId)));
    const entries = await tx.selectDistinct({ date: transactions.date }).from(transactions)
      .where(and(eq(transactions.categoryId, sourceId), ownedBy(transactions.userId, userId)));
    if (await touchesClosedMonth(tx, userId, [...budget, ...entries.map(({ date }) => monthFromDate(date))])) return fail("monthClosed");
    await tx.update(transactions).set({ categoryId: targetId }).where(eq(transactions.categoryId, sourceId));
    await tx.update(invoices).set({ categoryId: targetId }).where(and(eq(invoices.categoryId, sourceId), ownedBy(invoices.userId, userId))); // T187: planned in it
    await tx.execute(sql`
      INSERT INTO ${budgetEntries} (user_id, category_id, year, month, amount_cents, note)
      SELECT user_id, ${targetId}::int, year, month, amount_cents, note FROM ${budgetEntries} WHERE category_id = ${sourceId}
      ON CONFLICT (category_id, year, month) DO UPDATE SET
        amount_cents = ${budgetEntries.amountCents} + excluded.amount_cents,
        note = nullif(concat_ws(chr(10), ${budgetEntries.note}, excluded.note), '')`);
    await tx.delete(budgetEntries).where(eq(budgetEntries.categoryId, sourceId));
    await tx.update(categories).set({ archivedAt: new Date() }).where(eq(categories.id, sourceId));
    return { ok: true };
  });
}
