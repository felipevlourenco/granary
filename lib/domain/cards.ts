import { aliasedTable, and, asc, eq, gt, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { accounts, billItems, cardBills, cards, categories, paymentMethods, transactions } from "../db/schema";
import { CURRENCIES, type Currency } from "../currency";
import { parcelas } from "./parcelas";
import { fail, type Outcome } from "./refusal";
import { ownedBy } from "./scope";

// Card bills (T36, ADR-018). A bill holds one month's purchases ("YYYY-MM") and
// is due the month after; a purchase's parcela k sits on the bill of its month + k − 1
// (parcelas.ts, which the browser uses too).

/**
 * Rewrites a transaction's bill items from its row: one per parcela when it's on a
 * card's method and dated from the card's startsOn on, none otherwise. Call it in
 * the database transaction that wrote the row.
 */
export async function syncBillItems(db: Db, transactionId: number): Promise<void> {
  await db.delete(billItems).where(eq(billItems.transactionId, transactionId));
  const [purchase] = await db
    .select({ date: transactions.date, amountCents: transactions.amountCents, installments: transactions.installments, cardId: cards.id })
    .from(transactions)
    .innerJoin(cards, and(eq(cards.userId, transactions.userId), eq(cards.paymentMethodCode, transactions.paymentMethodCode)))
    .where(and(eq(transactions.id, transactionId), gte(transactions.date, cards.startsOn)));
  if (!purchase) return;
  for (const p of parcelas(purchase.date, purchase.amountCents, purchase.installments)) {
    const [bill] = await db
      .insert(cardBills)
      .values({ cardId: purchase.cardId, month: p.month })
      .onConflictDoUpdate({ target: [cardBills.cardId, cardBills.month], set: { month: p.month } }) // returns the existing id
      .returning({ id: cardBills.id });
    await db.insert(billItems).values({ transactionId, installment: p.installment, billId: bill.id, amountCents: p.amountCents });
  }
}

/** The earliest paid bill ("YYYY-MM") a transaction has an item on, or null. Such a purchase keeps its amount, date, parcelas and method. */
export async function paidBillOf(db: Db, transactionId: number): Promise<string | null> {
  const [row] = await db
    .select({ month: cardBills.month })
    .from(billItems)
    .innerJoin(cardBills, eq(billItems.billId, cardBills.id))
    .where(and(eq(billItems.transactionId, transactionId), isNotNull(cardBills.paidBy)))
    .orderBy(asc(cardBills.month))
    .limit(1);
  return row?.month ?? null;
}

/**
 * The earliest paid bill ("YYYY-MM") a purchase with these values would put an item on, or null. A paid bill takes no more
 * items: its total is what was paid, so a purchase added there would never be owed. Call it before writing, with the final values.
 */
export async function paidBillFor(
  db: Db,
  userId: UserId,
  purchase: { date: string; amountCents: number; installments: number; paymentMethodCode: string },
): Promise<string | null> {
  const months = parcelas(purchase.date, purchase.amountCents, purchase.installments).map((p) => p.month);
  const [row] = await db
    .select({ month: cardBills.month })
    .from(cardBills)
    .innerJoin(cards, eq(cards.id, cardBills.cardId))
    .where(and(ownedBy(cards.userId, userId), eq(cards.paymentMethodCode, purchase.paymentMethodCode), lte(cards.startsOn, purchase.date), inArray(cardBills.month, months), isNotNull(cardBills.paidBy)))
    .orderBy(asc(cardBills.month))
    .limit(1);
  return row?.month ?? null;
}

export interface Bill {
  id: number;
  card: string;
  month: string; // "YYYY-MM" of the purchases; due the month after
  totalCents: number;
  paid: boolean;
}

/** Bills of `month` ("YYYY-MM") and later that have items, oldest first. */
export async function getBillsFrom(db: Db, userId: UserId, month: string): Promise<Bill[]> {
  return db
    .select({
      id: cardBills.id,
      card: cards.name,
      month: cardBills.month,
      totalCents: sql<number>`sum(${billItems.amountCents})::int`,
      paid: sql<boolean>`${cardBills.paidBy} IS NOT NULL`,
    })
    .from(cardBills)
    .innerJoin(cards, eq(cardBills.cardId, cards.id))
    .innerJoin(billItems, eq(billItems.billId, cardBills.id))
    .where(and(gte(cardBills.month, month), ownedBy(cards.userId, userId)))
    .groupBy(cardBills.id, cards.name)
    .orderBy(asc(cardBills.month), asc(cards.name));
}

export interface BillItem {
  transactionId: number;
  date: string; // the purchase's
  description: string;
  category: string;
  installment: number;
  installments: number;
  amountCents: number;
}

/** A bill's items, in purchase order. */
export async function getBillItems(db: Db, userId: UserId, billId: number): Promise<BillItem[]> {
  return db
    .select({
      transactionId: transactions.id,
      date: transactions.date,
      description: transactions.description,
      category: categories.name,
      installment: billItems.installment,
      installments: transactions.installments,
      amountCents: billItems.amountCents,
    })
    .from(billItems)
    .innerJoin(transactions, eq(billItems.transactionId, transactions.id))
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(cardBills, eq(cardBills.id, billItems.billId))
    .innerJoin(cards, eq(cards.id, cardBills.cardId))
    .where(and(eq(billItems.billId, billId), ownedBy(cards.userId, userId)))
    .orderBy(asc(transactions.date), asc(transactions.displayOrder), asc(transactions.id));
}

/** What the cards owe: every item on an unpaid bill, parcelas still to come included. */
export async function getCardDebtCents(db: Db, userId: UserId): Promise<number> {
  const [row] = await db
    .select({ cents: sql<number>`coalesce(sum(${billItems.amountCents}), 0)::int` })
    .from(billItems)
    .innerJoin(cardBills, eq(billItems.billId, cardBills.id))
    .innerJoin(cards, eq(cards.id, cardBills.cardId))
    .where(and(isNull(cardBills.paidBy), ownedBy(cards.userId, userId)));
  return row.cents;
}

/** "2026-12" for a date in December 2026. */
export const monthOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

export interface DueBill {
  id: number;
  card: string;
  code: string;
  totalCents: number;
  currency: Currency;
  days: number;
}

export interface NextBills {
  dueSoon?: DueBill[]; // only requested by the bell's alerts
  month: string; // "YYYY-MM": the bill open now (this month's purchases), due the month after
  cards: { card: string; totalCents: number; payingAccountId: number | null; currency: Currency; tracked: boolean }[]; // every active card, in name order; the account its bill is paid from, and whether that one is only tracked
  totals: { currency: Currency; tracked: boolean; totalCents: number; laterCents: number }[]; // per currency (EUR first) and apart for tracked accounts: what leaves them next month, and the parcelas already on the bills after it
}

/** The dashboard's "Próximas faturas": the unpaid bill of `now`'s month per card, and what later bills already hold. */
export async function getNextBills(db: Db, userId: UserId, now = new Date(), { includeDueSoon = false } = {}): Promise<NextBills> {
  const month = monthOf(now);
  const sum = (when: ReturnType<typeof eq>) =>
    sql<number>`coalesce(sum(${billItems.amountCents}) FILTER (WHERE ${when} AND ${cardBills.paidBy} IS NULL), 0)::int`;
  // Cards store a due month. Use its first day for the reminder, based on calendar days.
  const due = new Date(now.getFullYear(), now.getMonth() + Number(now.getDate() !== 1), 1);
  const calendarDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const days = (calendarDay(due) - calendarDay(now)) / 86_400_000;
  const dueMonth = monthOf(new Date(due.getFullYear(), due.getMonth() - 1, 1));
  const dueCondition = and(eq(cardBills.month, dueMonth), isNull(cardBills.paidBy), isNotNull(billItems.billId));
  const paying = aliasedTable(accounts, "paying_account");
  const rows = await db
    .select({
      card: cards.name,
      payingAccountId: paymentMethods.fromAccountId,
      tracked: sql<boolean>`coalesce(${paying.trackingOnly}, false)`,
      currency: accounts.currency,
      totalCents: sum(eq(cardBills.month, month)),
      laterCents: sum(gt(cardBills.month, month)),
      code: cards.paymentMethodCode,
      ...(includeDueSoon && days <= 7 && {
        dueId: sql<number | null>`max(${cardBills.id}) FILTER (WHERE ${dueCondition})`,
        dueCents: sum(eq(cardBills.month, dueMonth)),
      }),
    })
    .from(cards)
    .innerJoin(paymentMethods, and(eq(paymentMethods.userId, cards.userId), eq(paymentMethods.code, cards.paysWith)))
    .innerJoin(accounts, eq(accounts.id, cards.accountId))
    .leftJoin(paying, eq(paying.id, paymentMethods.fromAccountId))
    .leftJoin(cardBills, eq(cardBills.cardId, cards.id))
    .leftJoin(billItems, eq(billItems.billId, cardBills.id))
    .where(and(ownedBy(cards.userId, userId), isNull(accounts.archivedAt)))
    .groupBy(cards.id, paymentMethods.fromAccountId, accounts.currency, paying.trackingOnly)
    .orderBy(asc(cards.name));
  return {
    month,
    cards: rows.map(({ card, totalCents, payingAccountId, currency, tracked }) => ({ card, totalCents, payingAccountId, currency, tracked })),
    totals: totalsOf(rows),
    ...(includeDueSoon && {
      dueSoon: rows.flatMap(({ dueId, dueCents, card, code, currency }) =>
        dueId == null || dueCents == null ? [] : [{ id: dueId, card, code, currency, totalCents: dueCents, days }],
      ),
    }),
  };
}

/** The bills' totals apart by currency and by whether the paying account is only tracked: never one sum across them. */
function totalsOf(rows: { currency: Currency; tracked: boolean; totalCents: number; laterCents: number }[]): NextBills["totals"] {
  return CURRENCIES.flatMap((currency) => [false, true].map((tracked) => ({ currency, tracked }))).flatMap(({ currency, tracked }) => {
    const group = rows.filter((row) => row.currency === currency && row.tracked === tracked);
    if (group.length === 0) return [];
    return [{ currency, tracked, totalCents: group.reduce((sum, row) => sum + row.totalCents, 0), laterCents: group.reduce((sum, row) => sum + row.laterCents, 0) }];
  });
}

export interface CardBill {
  id: number;
  month: string; // "YYYY-MM" of the purchases; due the month after
  totalCents: number;
  paidOn: string | null; // the date of the transaction that paid it
}

export interface CardPage {
  card: { id: number; name: string; code: string; startsOn: string; paysWith: string; currency: Currency }; // code: the card's payment method
  current: CardBill | null; // the bill to pay now: the oldest unpaid one up to this month
  upcoming: CardBill[]; // every other unpaid bill, oldest first
  paid: CardBill[]; // newest first
  debtCents: number; // every unpaid bill, parcelas still to come included
}

/** The active cards, in name order: the Cartões page's switcher. */
export async function getActiveCards(db: Db, userId: UserId): Promise<{ code: string; name: string }[]> {
  return db
    .select({ code: cards.paymentMethodCode, name: cards.name })
    .from(cards)
    .innerJoin(accounts, eq(accounts.id, cards.accountId))
    .where(and(isNull(accounts.archivedAt), ownedBy(cards.userId, userId)))
    .orderBy(asc(cards.name));
}

/** The archived cards, in name order: Cadastros › Arquivadas. */
export async function getArchivedCards(db: Db, userId: UserId): Promise<{ id: number; name: string; code: string; paysWith: string }[]> {
  return db
    .select({ id: cards.id, name: cards.name, code: cards.paymentMethodCode, paysWith: cards.paysWith })
    .from(cards)
    .innerJoin(accounts, eq(accounts.id, cards.accountId))
    .where(and(isNotNull(accounts.archivedAt), ownedBy(cards.userId, userId)))
    .orderBy(asc(cards.name));
}

/**
 * The Cartões page: the bills of the card whose method is `code` (the first card by name when
 * missing or unknown) that have items, split into the one to pay, the ones after it and the paid
 * ones. Null when there's no card.
 */
export async function getCardPage(db: Db, userId: UserId, now = new Date(), code?: string): Promise<CardPage | null> {
  const active = await getActiveCards(db, userId);
  const chosen = active.find((c) => c.code === code) ?? active[0];
  if (!chosen) return null;
  const [card] = await db
    .select({ id: cards.id, name: cards.name, code: cards.paymentMethodCode, startsOn: cards.startsOn, paysWith: cards.paysWith, currency: accounts.currency })
    .from(cards)
    .innerJoin(accounts, eq(accounts.id, cards.accountId))
    .where(and(eq(cards.paymentMethodCode, chosen.code), ownedBy(cards.userId, userId)));
  if (!card) return null;
  const bills = await db
    .select({
      id: cardBills.id,
      month: cardBills.month,
      totalCents: sql<number>`sum(${billItems.amountCents})::int`,
      paidOn: transactions.date,
    })
    .from(cardBills)
    .innerJoin(billItems, eq(billItems.billId, cardBills.id))
    .leftJoin(transactions, eq(transactions.id, cardBills.paidBy))
    .where(eq(cardBills.cardId, card.id))
    .groupBy(cardBills.id, transactions.date)
    .orderBy(asc(cardBills.month));
  const unpaid = bills.filter((b) => !b.paidOn);
  const current = unpaid.find((b) => b.month <= monthOf(now)) ?? null;
  return {
    card,
    current,
    upcoming: unpaid.filter((b) => b !== current),
    paid: bills.filter((b) => b.paidOn).reverse(),
    debtCents: unpaid.reduce((total, b) => total + b.totalCents, 0),
  };
}

/** The bill of `month` ("YYYY-MM") of the card paid with `methodCode`, with its item count, or null when it has no items. */
export async function getCardBill(db: Db, userId: UserId, methodCode: string, month: string): Promise<(CardBill & { items: number; paysWith: string; currency: Currency }) | null> {
  const [bill] = await db
    .select({
      id: cardBills.id,
      month: cardBills.month,
      totalCents: sql<number>`sum(${billItems.amountCents})::int`,
      paidOn: transactions.date,
      items: sql<number>`count(*)::int`,
      paysWith: cards.paysWith,
      currency: accounts.currency,
    })
    .from(cardBills)
    .innerJoin(cards, eq(cards.id, cardBills.cardId))
    .innerJoin(accounts, eq(accounts.id, cards.accountId))
    .innerJoin(billItems, eq(billItems.billId, cardBills.id))
    .leftJoin(transactions, eq(transactions.id, cardBills.paidBy))
    .where(and(eq(cards.paymentMethodCode, methodCode), eq(cardBills.month, month), ownedBy(cards.userId, userId)))
    .groupBy(cardBills.id, transactions.date, cards.paysWith, accounts.currency);
  return bill ?? null;
}

/** The category a card bill is paid under (ADR-018): the one with role `card_bill_payment`; null when there is none. */
export async function getBillPaymentCategoryId(db: Db, userId: UserId): Promise<number | null> {
  const [row] = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.role, "card_bill_payment"), ownedBy(categories.userId, userId)));
  return row?.id ?? null;
}

/** The codes of the methods bills are paid with: they cannot be archived, deleted or left without an account. */
export async function payingMethodCodes(db: Db, userId: UserId): Promise<Map<string, string>> {
  const rows = await db
    .select({ code: cards.paysWith, card: cards.name })
    .from(cards)
    .innerJoin(accounts, eq(accounts.id, cards.accountId))
    .where(and(isNull(accounts.archivedAt), ownedBy(cards.userId, userId)));
  return new Map(rows.map((r) => [r.code, r.card]));
}

export interface CardInput {
  name: string;
  code: string; // the card's payment method
  firstMonth: string; // "YYYY-MM": purchases from its 1st on go on bills
  paysWith: string; // a spending method of an active account
}

/** A new card: its payment method (kind card), its own account (type card) and the card, in one transaction. */
export async function createCard(db: Db, userId: UserId, input: CardInput): Promise<Outcome> {
  const [paying] = await db.select().from(paymentMethods).where(and(eq(paymentMethods.code, input.paysWith), ownedBy(paymentMethods.userId, userId)));
  if (!paying || paying.kind !== "spend" || paying.archivedAt || !paying.fromAccountId) return fail("paysWithInvalid");
  const [from] = await db.select().from(accounts).where(and(eq(accounts.id, paying.fromAccountId), ownedBy(accounts.userId, userId)));
  if (!from || from.archivedAt) return fail("payingAccountArchived");
  if ((await db.select().from(paymentMethods).where(and(eq(paymentMethods.code, input.code), ownedBy(paymentMethods.userId, userId)))).length > 0) return fail("codeTaken", { values: { code: input.code }, field: "code" });
  if ((await db.select().from(cards).where(and(sql`lower(${cards.name}) = lower(${input.name})`, ownedBy(cards.userId, userId)))).length > 0) return fail("cardNameTaken", { field: "name" });
  const accountName = /^cart[ãa]o/i.test(input.name) ? input.name : `Cartão ${input.name}`;
  if ((await db.select().from(accounts).where(and(sql`lower(${accounts.name}) = lower(${accountName})`, ownedBy(accounts.userId, userId)))).length > 0) return fail("accountNameTaken", { field: "name" });
  if ((await db.select().from(paymentMethods).where(and(sql`lower(${paymentMethods.name}) = lower(${input.name})`, ownedBy(paymentMethods.userId, userId)))).length > 0) return fail("methodNameTaken", { field: "name" });
  await db.transaction(async (tx) => {
    const [account] = await tx
      .insert(accounts)
      .values({ userId, name: accountName, type: "card", currency: from.currency, sortOrder: 0, openingBalanceCents: 0, openingDate: `${input.firstMonth}-01` })
      .returning({ id: accounts.id });
    await tx.insert(paymentMethods).values({ userId, code: input.code, name: input.name, kind: "card", fromAccountId: null, toAccountId: account.id });
    await tx.insert(cards).values({ userId, name: input.name, paymentMethodCode: input.code, startsOn: `${input.firstMonth}-01`, accountId: account.id, paysWith: input.paysWith });
  });
  return { ok: true };
}

/** Archives a card with its method and account. Refused while any bill has unpaid items (parcelas to come included). */
export async function archiveCard(db: Db, userId: UserId, cardId: number): Promise<Outcome> {
  const [card] = await db.select().from(cards).where(and(eq(cards.id, cardId), ownedBy(cards.userId, userId)));
  if (!card) return fail("notFound");
  const [unpaid] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(billItems)
    .innerJoin(cardBills, eq(billItems.billId, cardBills.id))
    .where(and(eq(cardBills.cardId, cardId), isNull(cardBills.paidBy)));
  if (unpaid.n > 0) return fail("openBill");
  await db.transaction(async (tx) => {
    await tx.update(paymentMethods).set({ archivedAt: new Date() }).where(and(eq(paymentMethods.code, card.paymentMethodCode), eq(paymentMethods.userId, userId)));
    await tx.update(accounts).set({ archivedAt: new Date() }).where(eq(accounts.id, card.accountId));
  });
  return { ok: true };
}

/** Brings an archived card back, if the method that pays its bills is still active. */
export async function restoreCard(db: Db, userId: UserId, cardId: number): Promise<Outcome> {
  const [card] = await db.select().from(cards).where(and(eq(cards.id, cardId), ownedBy(cards.userId, userId)));
  if (!card) return fail("notFound");
  const [paying] = await db.select().from(paymentMethods).where(and(eq(paymentMethods.code, card.paysWith), ownedBy(paymentMethods.userId, userId)));
  if (!paying || paying.archivedAt) return fail("payingMethodArchived", { values: { code: card.paysWith } });
  await db.transaction(async (tx) => {
    await tx.update(paymentMethods).set({ archivedAt: null }).where(and(eq(paymentMethods.code, card.paymentMethodCode), eq(paymentMethods.userId, userId)));
    await tx.update(accounts).set({ archivedAt: null }).where(eq(accounts.id, card.accountId));
  });
  return { ok: true };
}
