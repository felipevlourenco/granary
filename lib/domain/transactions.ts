import { aliasedTable, and, asc, between, desc, eq, isNull, ne, type SQL, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { accounts, cards, categories, categoryGroups, paymentMethods, transactions } from "../db/schema";
import type { Currency } from "../currency";
import type { CategoryRow } from "./categories";
import { TRANSFER_METHOD } from "../schemas/payment-method.schema";
import { parseAmountCents } from "../schemas/transaction.schema";
import { legsDiffer } from "./payment-methods";
import { MONTH_KEYS, type MonthKey, monthDates } from "./reference-month";
import { ownedBy } from "./scope";

export interface TransactionRow {
  id: number;
  date: string; // ISO
  description: string;
  amountCents: number;
  currency: Currency; // its account's: a Transferência's own, else its method's
  toAmountCents: number | null; // a transfer between currencies (T129): what arrived, in toCurrency
  toCurrency: Currency | null;
  categoryId: number;
  group: string;
  subgroup: string;
  kind: CategoryRow["kind"]; // its category's: income, expense or transfer
  paymentMethodCode: string;
  paymentMethod: string;
  installments: number; // parcelas of a card purchase, 1 = at once
  fromAccount: string | null; // a Transferência launch's accounts (T65), else null
  toAccount: string | null;
}

export interface Option {
  value: string;
  label: string;
}

/** A category option, with the parts the table shows; an archived one is out of the pickers but still names old rows. */
export type CategoryOption = Option & { group: string; groupId: number; subgroup: string; kind: CategoryRow["kind"]; archived: boolean; appOnly?: boolean }; // appOnly: the app writes it itself (a bill's payment)

/**
 * A payment method option: its name, the balances it moves, from when its purchases go
 * on card bills (null: not a card), and whether new transactions may still use it.
 */
export type MethodOption = Option & { name: string; kind: "spend" | "income" | "transfer" | "card"; currency: Currency | null; toCurrency: Currency | null; from: string | null; to: string | null; startsOn: string | null; retired: boolean }; // currency: its accounts'; null for the Transferência, whose accounts each launch names

/** Years that have transactions, oldest first. */
export async function getTransactionYears(db: Db, userId: UserId): Promise<number[]> {
  const year = sql<number>`cast(substr(${transactions.date}, 1, 4) as integer)`;
  const rows = await db.selectDistinct({ year }).from(transactions).where(ownedBy(transactions.userId, userId)).orderBy(year);
  return rows.map((r) => r.year);
}

/** The person's transactions that meet `where` (all, without one), most recent first. */
async function selectTransactions(db: Db, userId: UserId, where?: SQL): Promise<TransactionRow[]> {
  const fromAccount = aliasedTable(accounts, "transfer_from");
  const toAccount = aliasedTable(accounts, "transfer_to");
  const legAccount = aliasedTable(accounts, "leg_account");
  const arrival = aliasedTable(accounts, "arrival_account");
  return db
    .select({
      id: transactions.id,
      date: transactions.date,
      description: transactions.description,
      amountCents: transactions.amountCents,
      currency: legAccount.currency,
      toAmountCents: transactions.toAmountCents,
      toCurrency: arrival.currency,
      categoryId: transactions.categoryId,
      group: categoryGroups.name,
      subgroup: categories.name,
      kind: categories.kind,
      paymentMethodCode: transactions.paymentMethodCode,
      paymentMethod: paymentMethods.name,
      installments: transactions.installments,
      fromAccount: fromAccount.name,
      toAccount: toAccount.name,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .innerJoin(paymentMethods, and(eq(paymentMethods.userId, transactions.userId), eq(transactions.paymentMethodCode, paymentMethods.code)))
    .innerJoin(legAccount, eq(legAccount.id, sql`coalesce(${transactions.fromAccountId}, ${paymentMethods.fromAccountId}, ${paymentMethods.toAccountId})`))
    .leftJoin(arrival, and(sql`${transactions.toAmountCents} IS NOT NULL`, eq(arrival.id, sql`coalesce(${transactions.toAccountId}, ${paymentMethods.toAccountId})`)))
    .leftJoin(fromAccount, eq(transactions.fromAccountId, fromAccount.id))
    .leftJoin(toAccount, eq(transactions.toAccountId, toAccount.id))
    .where(and(ownedBy(transactions.userId, userId), where))
    .orderBy(desc(transactions.date), desc(transactions.displayOrder), desc(transactions.id));
}

/** A month's transactions of `year`, most recent first. */
export async function getMonthTransactions(db: Db, userId: UserId, year: number, month: MonthKey): Promise<TransactionRow[]> {
  const [from, to] = monthDates(year, MONTH_KEYS.indexOf(month));
  return selectTransactions(db, userId, between(transactions.date, from, to));
}

export const SEARCH_LIMIT = 100;

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase(); // "Água" → "agua"

/**
 * Every year's transactions whose description, category or group holds `query`, ignoring capitals and accents;
 * a number also matches that amount, either sign. The newest SEARCH_LIMIT, and how many there are in all.
 */
export async function searchTransactions(db: Db, userId: UserId, query: string): Promise<{ rows: TransactionRow[]; total: number }> {
  const text = plain(query.trim());
  const cents = parseAmountCents(query);
  // ponytail: reads every entry and filters here; move into SQL (unaccent) when one person has tens of thousands.
  const found = (await selectTransactions(db, userId)).filter(
    (r) => [r.description, r.subgroup, r.group].some((field) => plain(field).includes(text)) || (cents !== null && Math.abs(r.amountCents) === Math.abs(cents)),
  );
  return { rows: found.slice(0, SEARCH_LIMIT), total: found.length };
}

/** Every category, "Grupo › Subgrupo", in plano de contas order. */
export async function getCategoryOptions(db: Db, userId: UserId): Promise<CategoryOption[]> {
  const rows = await db
    .select({ id: categories.id, groupId: categories.groupId, group: categoryGroups.name, subgroup: categories.name, kind: categories.kind, role: categories.role, archivedAt: categories.archivedAt })
    .from(categories)
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .where(ownedBy(categories.userId, userId))
    .orderBy(asc(categoryGroups.sortOrder), asc(categories.sortOrder));
  return rows.map((c) => ({ value: String(c.id), label: `${c.group} › ${c.subgroup}`, group: c.group, groupId: c.groupId, subgroup: c.subgroup, kind: c.kind, archived: c.archivedAt !== null, appOnly: c.role !== null }));
}

/** Every payment method, with the accounts it moves money out of and into. */
export async function getPaymentMethodOptions(db: Db, userId: UserId): Promise<MethodOption[]> {
  const from = aliasedTable(accounts, "from_account");
  const to = aliasedTable(accounts, "to_account");
  const rows = await db
    .select({ code: paymentMethods.code, name: paymentMethods.name, kind: paymentMethods.kind, from: from.name, to: to.name, fromCurrency: from.currency, toCurrency: to.currency, startsOn: cards.startsOn, archivedAt: paymentMethods.archivedAt })
    .from(paymentMethods)
    .leftJoin(from, eq(paymentMethods.fromAccountId, from.id))
    .leftJoin(to, eq(paymentMethods.toAccountId, to.id))
    .leftJoin(cards, and(eq(cards.userId, paymentMethods.userId), eq(cards.paymentMethodCode, paymentMethods.code)))
    .where(ownedBy(paymentMethods.userId, userId))
    .orderBy(asc(paymentMethods.code));
  return rows.map((m) => ({
      value: m.code,
      label: `${m.code} — ${m.name}`,
      name: m.name,
      kind: m.kind,
      currency: m.fromCurrency ?? m.toCurrency,
      toCurrency: m.toCurrency, // T129: differs from `currency` on a transfer between currencies: its launches take two amounts
      from: m.from,
      to: m.to,
      startsOn: m.startsOn,
      retired: m.archivedAt !== null, // archived (PC: parcelas are a field of CC now, ADR-018); old rows keep it
    }));
}

/** A description used before, with the category and payment method of its latest transaction. */
export interface DescriptionSuggestion {
  description: string;
  categoryId: string;
  subgroup: string; // the category's name, for the hint
  paymentMethodCode: string;
}

/**
 * Each description once (ignoring case), with how its latest transaction was filed; most
 * recently used first. Transfers (a Saque) are left out: they are not typed by hand.
 */
export async function getDescriptionSuggestions(db: Db, userId: UserId): Promise<DescriptionSuggestion[]> {
  const key = sql`lower(${transactions.description})`;
  const rows = await db
    .selectDistinctOn([key], {
      description: transactions.description,
      categoryId: transactions.categoryId,
      subgroup: categories.name,
      paymentMethodCode: transactions.paymentMethodCode,
      date: transactions.date,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(ownedBy(transactions.userId, userId), ne(categories.kind, "transfer"), isNull(categories.archivedAt)))
    .orderBy(key, desc(transactions.date), desc(transactions.displayOrder), desc(transactions.id));
  return rows
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((r) => ({ description: r.description, categoryId: String(r.categoryId), subgroup: r.subgroup, paymentMethodCode: r.paymentMethodCode }));
}

/** The accounts a Transferência can use: active, and not a card's. */
export async function getTransferAccounts(db: Db, userId: UserId): Promise<{ value: string; label: string; currency: Currency }[]> {
  const rows = await db
    .select({ id: accounts.id, name: accounts.name, currency: accounts.currency })
    .from(accounts)
    .where(and(ownedBy(accounts.userId, userId), isNull(accounts.archivedAt), ne(accounts.type, "card")))
    .orderBy(asc(accounts.sortOrder), asc(accounts.id));
  return rows.map((a) => ({ value: String(a.id), label: a.name, currency: a.currency }));
}

/**
 * True when a launch moves money between accounts of different currencies (T129), so it carries two amounts: the Transferência's
 * own two accounts, or the legs of a transfer method. Any other launch has one amount.
 */
export async function launchDiffers(db: Db, userId: UserId, methodCode: string, fromAccountId: number | null, toAccountId: number | null): Promise<boolean> {
  if (methodCode === TRANSFER_METHOD) return legsDiffer(db, userId, fromAccountId, toAccountId);
  const [method] = await db.select({ from: paymentMethods.fromAccountId, to: paymentMethods.toAccountId }).from(paymentMethods).where(and(ownedBy(paymentMethods.userId, userId), eq(paymentMethods.code, methodCode)));
  return method ? legsDiffer(db, userId, method.from, method.to) : false;
}

/** The category a Transferência is filed under: the app's transfer category (Saque), never the bill-payment one. */
export async function getTransferCategoryId(db: Db, userId: UserId): Promise<number | null> {
  const [row] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(ownedBy(categories.userId, userId), eq(categories.kind, "transfer"), isNull(categories.role)))
    .orderBy(asc(categories.id))
    .limit(1);
  return row?.id ?? null;
}
