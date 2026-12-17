import { lockLedger, monthFromDate, monthsOfLaunches, touchesClosedMonth } from "./closed-months";
import { and, asc, count, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { accountMoves, accounts, cards, investmentValues, paymentMethods } from "../db/schema";
import type { Currency } from "../currency";
import type { AccountInput as FormInput } from "../schemas/account.schema";
import { payingMethodCodes } from "./cards";
import { monthDates } from "./reference-month";
import { fail, type Outcome } from "./refusal";
import { ownedBy } from "./scope";

export interface AccountMethod {
  code: string;
  name: string;
  archived: boolean;
}

export interface AccountRow {
  id: number;
  name: string;
  type: "account" | "cash" | "investment" | "card";
  archived: boolean;
  currency: Currency;
  trackingOnly: boolean; // outside the Orçamento, Análise and the totals (T98)
  openingBalanceCents: number;
  openingDate: string;
  bankSite: string | null;
  bankIcon: string | null; // that website's icon, a data: URL
  glyph: string | null; // T128: shown when there is no bank icon
  expectedRate: number | null; // T131: the yearly return expected, in %
  values: number; // investment values typed for it (T128): the currency stays once there are any
  balanceCents: number; // at the end of the reference month
  launches: number; // transactions of the methods that move this account
  methods: AccountMethod[]; // every method with this account on a leg, archived ones too
}

export interface AccountsPage {
  active: AccountRow[]; // in the dashboard's order
  archived: AccountRow[];
}

/** What the form gives; without a currency or the switch, a new account is in EUR and in the budget, an edited one keeps its own. */
type AccountInput = Omit<FormInput, "currency" | "trackingOnly" | "bankSite" | "glyph" | "expectedRate"> & { currency?: Currency; trackingOnly?: boolean; bankSite?: string; glyph?: string; expectedRate?: string | null };

/** Keep an existing local icon until its bank host changes. */
function bankColumns(site: string | undefined, current: string | null = null) {
  if (site === undefined || site === (current ?? "")) return {};
  return { bankSite: site || null, bankIcon: null };
}

/** What the launches of `id` moved from `from` to the end of the reference month: money in minus money out. */
async function movedSince(db: Db, id: number, from: string, now: Date): Promise<number> {
  const [, end] = monthDates(now.getFullYear(), now.getMonth());
  const [row] = await db
    .select({
      moved: sql<number>`coalesce(sum(CASE WHEN ${accountMoves.toAccountId} = ${id} THEN ${accountMoves.toAmountCents} END), 0) - coalesce(sum(CASE WHEN ${accountMoves.fromAccountId} = ${id} THEN ${accountMoves.amountCents} END), 0)`.mapWith(Number),
    })
    .from(accountMoves)
    .where(and(or(eq(accountMoves.toAccountId, id), eq(accountMoves.fromAccountId, id)), sql`${accountMoves.date} BETWEEN ${from} AND ${end}`));
  return row?.moved ?? 0;
}

/** The balance `id` would have with this opening balance and date: the form's "before and after". */
export async function balanceWith(db: Db, id: number, openingBalanceCents: number, openingDate: string, now = new Date()): Promise<number> {
  return openingBalanceCents + (await movedSince(db, id, openingDate, now));
}

/** Every account with its balance, launches and the methods that use it, split into active and archived. */
export async function getAccountsPage(db: Db, userId: UserId, now = new Date()): Promise<AccountsPage> {
  const [rows, methods, counts, valueCounts] = await Promise.all([
    db.select().from(accounts).where(ownedBy(accounts.userId, userId)).orderBy(asc(accounts.sortOrder), asc(accounts.id)),
    db.select().from(paymentMethods).where(ownedBy(paymentMethods.userId, userId)).orderBy(asc(paymentMethods.code)),
    db
      .select({ id: accounts.id, n: count(accountMoves.transactionId) })
      .from(accounts)
      .leftJoin(accountMoves, or(eq(accountMoves.fromAccountId, accounts.id), eq(accountMoves.toAccountId, accounts.id)))
      .where(ownedBy(accounts.userId, userId))
      .groupBy(accounts.id),
    db
      .select({ id: investmentValues.accountId, n: count() })
      .from(investmentValues)
      .innerJoin(accounts, eq(accounts.id, investmentValues.accountId))
      .where(and(ownedBy(accounts.userId, userId), ne(investmentValues.balanceCents, 0))) // a 0 is a blank month (the importer writes them), not a value
      .groupBy(investmentValues.accountId),
  ]);
  const all = await Promise.all(
    rows.map(async (a): Promise<AccountRow> => ({
      id: a.id,
      name: a.name,
      type: a.type,
      archived: a.archivedAt !== null,
      currency: a.currency,
      trackingOnly: a.trackingOnly,
      openingBalanceCents: a.openingBalanceCents,
      openingDate: a.openingDate,
      bankSite: a.bankSite,
      bankIcon: a.bankIcon,
      glyph: a.glyph,
      expectedRate: a.expectedRate === null ? null : Number(a.expectedRate),
      values: valueCounts.find((c) => c.id === a.id)?.n ?? 0,
      balanceCents: await balanceWith(db, a.id, a.openingBalanceCents, a.openingDate, now),
      launches: counts.find((c) => c.id === a.id)?.n ?? 0,
      methods: methods.filter((m) => m.fromAccountId === a.id || m.toAccountId === a.id).map((m) => ({ code: m.code, name: m.name, archived: m.archivedAt !== null })),
    })),
  );
  return { active: all.filter((a) => !a.archived), archived: all.filter((a) => a.archived && a.type !== "card") }; // a card's account is archived with its card (Arquivadas › Cartões)
}

const isTaken = async (db: Db, userId: UserId, name: string, exceptId?: number) => {
  const [row] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(ownedBy(accounts.userId, userId), sql`lower(${accounts.name}) = lower(${name})`, exceptId === undefined ? undefined : ne(accounts.id, exceptId)));
  return !!row;
};

export async function findAccount(db: Db, userId: UserId, id: number) {
  const [row] = await db.select().from(accounts).where(and(eq(accounts.id, id), ownedBy(accounts.userId, userId)));
  return row;
}

/** A new account, last in the dashboard's order. */
export async function createAccount(db: Db, userId: UserId, { bankSite, glyph, ...input }: AccountInput): Promise<Outcome | { ok: true; id: number }> {
  if (await isTaken(db, userId, input.name)) return fail("accountNameTaken", { field: "name" });
  const bank = bankColumns(bankSite);
  const [{ top }] = await db.select({ top: sql<number>`coalesce(max(${accounts.sortOrder}), 0)`.mapWith(Number) }).from(accounts).where(ownedBy(accounts.userId, userId));
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    const opening = monthFromDate(input.openingDate);
    const writesValue = input.type === "investment" && input.openingBalanceCents !== 0;
    if (await touchesClosedMonth(tx, userId, [opening])) return fail("monthClosed");
    const [made] = await tx.insert(accounts).values({ userId, ...input, ...bank, glyph: glyph || null, currency: input.currency ?? "EUR", sortOrder: top + 1 }).returning({ id: accounts.id });
    // An investment starts from the value typed: it is that month's value too (a blank one stays unset).
    if (writesValue) {
      await tx.insert(investmentValues).values({ accountId: made.id, ...opening, balanceCents: input.openingBalanceCents });
    }
    return { ok: true, id: made.id };
  });
}

/** The months an account's launches are counted in: those of the methods with it on a leg, of the cards those methods pay, and its own Transferências. */
async function accountMonths(db: Db, userId: UserId, id: number) {
  const legs = await db.select({ code: paymentMethods.code }).from(paymentMethods).where(and(ownedBy(paymentMethods.userId, userId), or(eq(paymentMethods.fromAccountId, id), eq(paymentMethods.toAccountId, id))));
  const paying = legs.length
    ? await db.select({ code: cards.paymentMethodCode }).from(cards).where(and(ownedBy(cards.userId, userId), inArray(cards.paysWith, legs.map((m) => m.code))))
    : [];
  return monthsOfLaunches(db, userId, { methods: [...legs, ...paying].map((m) => m.code), accountId: id });
}

/** Name, type, currency, bank and opening balance and date. A card's account is the app's: untouched. The currency stays once the account has launches or methods. */
export async function updateAccount(db: Db, userId: UserId, id: number, { bankSite, glyph, ...input }: AccountInput): Promise<Outcome> {
  const account = await findAccount(db, userId, id);
  if (!account) return fail("accountNotFound");
  if (account.type === "card") return fail("accountIsCard");
  if (await isTaken(db, userId, input.name, id)) return fail("accountNameTaken", { field: "name" });
  if (input.currency && input.currency !== account.currency) {
    const [{ moves }] = await db.select({ moves: count() }).from(accountMoves).where(or(eq(accountMoves.fromAccountId, id), eq(accountMoves.toAccountId, id)));
    const [{ methods }] = await db.select({ methods: count() }).from(paymentMethods).where(or(eq(paymentMethods.fromAccountId, id), eq(paymentMethods.toAccountId, id)));
    const [{ values }] = await db.select({ values: count() }).from(investmentValues).where(and(eq(investmentValues.accountId, id), ne(investmentValues.balanceCents, 0)));
    if (moves > 0 || methods > 0 || values > 0) return fail("currencyLocked");
  }
  const bank = bankColumns(bankSite, account.bankSite);
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    const opening = monthFromDate(input.openingDate);
    const writesValue = input.type === "investment" && input.openingBalanceCents !== 0;
    const current = await findAccount(tx, userId, id);
    if (!current) return fail("accountNotFound");
    const changed = input.openingBalanceCents !== current.openingBalanceCents || input.openingDate !== current.openingDate;
    if (changed && await touchesClosedMonth(tx, userId, [monthFromDate(current.openingDate), opening])) return fail("monthClosed");
    // T177: "only tracked" moves everything the account (and the cards it pays) holds out of, or into, Real and the totals.
    if (input.trackingOnly !== undefined && input.trackingOnly !== current.trackingOnly && (await touchesClosedMonth(tx, userId, await accountMonths(tx, userId, id)))) return fail("monthClosed");
    const [existing] = writesValue && !changed ? await tx.select({ id: investmentValues.accountId }).from(investmentValues)
      .where(and(eq(investmentValues.accountId, id), eq(investmentValues.year, opening.year), eq(investmentValues.month, opening.month))) : [];
    if (writesValue && !changed && !existing && await touchesClosedMonth(tx, userId, [opening])) return fail("monthClosed");
    await tx.update(accounts).set({ ...input, ...bank, ...(glyph === undefined ? {} : { glyph: glyph || null }) }).where(eq(accounts.id, id));
    // An investment's value is what Investimentos reads, so the opening balance is that month's value too (as in createAccount).
    // A changed one replaces it; otherwise it only fills a month that has none.
    if (writesValue && !existing) {
      const row = { accountId: id, ...opening, balanceCents: input.openingBalanceCents };
      const insert = tx.insert(investmentValues).values(row);
      await (changed ? insert.onConflictDoUpdate({ target: [investmentValues.accountId, investmentValues.year, investmentValues.month], set: { balanceCents: row.balanceCents } }) : insert.onConflictDoNothing());
    }
    return { ok: true };
  });
}

/** The dashboard's order: `ids` first to last, as 1, 2, 3… Card accounts have no place in it. */
export async function reorderAccounts(db: Db, userId: UserId, ids: number[]): Promise<Outcome> {
  const rows = await db.select({ id: accounts.id, type: accounts.type }).from(accounts).where(and(inArray(accounts.id, ids), ownedBy(accounts.userId, userId)));
  if (rows.length !== new Set(ids).size || rows.some((r) => r.type === "card")) return fail("accountsInvalid");
  await db.transaction(async (tx) => {
    for (const [i, id] of ids.entries()) await tx.update(accounts).set({ sortOrder: i + 1 }).where(eq(accounts.id, id));
  });
  return { ok: true };
}

/** Deletes an account no method points at; otherwise it has to be archived. */
export async function deleteAccount(db: Db, userId: UserId, id: number): Promise<Outcome> {
  const account = await findAccount(db, userId, id);
  if (!account) return fail("accountNotFound");
  if (account.type === "card") return fail("accountIsCard");
  const [{ n }] = await db
    .select({ n: count() })
    .from(paymentMethods)
    .where(or(eq(paymentMethods.fromAccountId, id), eq(paymentMethods.toAccountId, id)));
  if (n > 0) return fail("accountHasMethods");
  const [{ moves }] = await db
    .select({ moves: count() })
    .from(accountMoves)
    .where(or(eq(accountMoves.fromAccountId, id), eq(accountMoves.toAccountId, id)));
  if (moves > 0) return fail("accountHasMoves");
  // Zeros are blank months, not values (the importer fills a block's empty months with them): they go with the account.
  const [{ values }] = await db.select({ values: count() }).from(investmentValues).where(and(eq(investmentValues.accountId, id), ne(investmentValues.balanceCents, 0)));
  if (values > 0) return fail("accountHasValues");
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    const months = await tx.select({ year: investmentValues.year, month: investmentValues.month }).from(investmentValues).where(eq(investmentValues.accountId, id));
    if (await touchesClosedMonth(tx, userId, months)) return fail("monthClosed");
    await tx.delete(investmentValues).where(eq(investmentValues.accountId, id));
    await tx.delete(accounts).where(eq(accounts.id, id));
    return { ok: true };
  });
}

/** What happens to the active methods of an archived account: archived with it, or pointed at another account. */
export type MethodsPlan = { archive: true } | { moveTo: number };

/**
 * Archives an account. Its active payment methods would break, so each is archived too, or has
 * the account replaced by another one (never the same account on both legs). All or nothing.
 */
export async function archiveAccount(db: Db, userId: UserId, id: number, plan: MethodsPlan): Promise<Outcome> {
  const account = await findAccount(db, userId, id);
  if (!account) return fail("accountNotFound");
  if (account.type === "card") return fail("accountIsCard");
  if (account.archivedAt) return fail("accountAlreadyArchived");
  const active = await db
    .select()
    .from(paymentMethods)
    .where(and(ownedBy(paymentMethods.userId, userId), isNull(paymentMethods.archivedAt), or(eq(paymentMethods.fromAccountId, id), eq(paymentMethods.toAccountId, id))));

  if ("archive" in plan) {
    // A method that pays a card's bill cannot be archived with the account: point it elsewhere.
    const paying = await payingMethodCodes(db, userId);
    const bill = active.find((m) => paying.has(m.code));
    if (bill) return fail("billMethodBlocksArchive", { values: { code: bill.code, card: paying.get(bill.code)! } });
  } else {
    const target = await findAccount(db, userId, plan.moveTo);
    if (!target || target.type === "card" || target.archivedAt || target.id === id) return fail("chooseOtherAccount");
    if (target.currency !== account.currency) return fail("chooseSameCurrency", { values: { currency: account.currency, account: account.name } });
    const clash = active.find((m) => (m.fromAccountId === id ? m.toAccountId : m.fromAccountId) === target.id);
    if (clash) return fail("methodUsesOtherSide", { values: { code: clash.code, account: target.name } });
  }

  return db.transaction(async (tx): Promise<Outcome> => {
    // T177: pointing the methods at another account moves their old launches there, closed months included.
    if ("moveTo" in plan) {
      await lockLedger(tx, userId);
      if (await touchesClosedMonth(tx, userId, await monthsOfLaunches(tx, userId, { methods: active.map((m) => m.code) }))) return fail("monthClosed");
    }
    for (const m of active) {
      if ("archive" in plan) await tx.update(paymentMethods).set({ archivedAt: new Date() }).where(and(eq(paymentMethods.code, m.code), ownedBy(paymentMethods.userId, userId)));
      else
        await tx
          .update(paymentMethods)
          .set({ fromAccountId: m.fromAccountId === id ? plan.moveTo : m.fromAccountId, toAccountId: m.toAccountId === id ? plan.moveTo : m.toAccountId })
          .where(and(eq(paymentMethods.code, m.code), ownedBy(paymentMethods.userId, userId)));
    }
    await tx.update(accounts).set({ archivedAt: new Date() }).where(eq(accounts.id, id));
    return { ok: true };
  });
}

/** Brings an archived account back, last in the order. Its archived methods stay archived. */
export async function restoreAccount(db: Db, userId: UserId, id: number): Promise<Outcome> {
  const account = await findAccount(db, userId, id);
  if (!account || !account.archivedAt) return fail("accountNotArchived");
  const [{ top }] = await db.select({ top: sql<number>`coalesce(max(${accounts.sortOrder}), 0)`.mapWith(Number) }).from(accounts).where(ownedBy(accounts.userId, userId));
  await db.update(accounts).set({ archivedAt: null, sortOrder: top + 1 }).where(eq(accounts.id, id));
  return { ok: true };
}
