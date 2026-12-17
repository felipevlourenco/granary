import { type AnyColumn, and, asc, between, eq, max, or, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { accountMoves, accounts, transactions } from "../db/schema";
import type { Currency } from "../currency";
import type { Balances } from "../types";
import { MONTH_KEYS, type MonthKey, monthDates } from "./reference-month";
import { ownedBy } from "./scope";

/**
 * Balances of the 4 accounts at the end of the reference month (ADR-004):
 * opening balance + what each transaction's payment method moves in − out,
 * from the opening date on (ADR-012). Later months' entries don't count.
 */
export async function getCurrentBalances(db: Db, userId: UserId, now = new Date()): Promise<Balances> {
  const rows = await getAccountBalances(db, userId, now);
  return Object.fromEntries(rows.filter((r) => r.slug).map((r) => [r.slug, r.cents])) as Balances;
}

export interface AccountBalance {
  id: number;
  slug: string | null;
  name: string;
  type: "account" | "cash" | "investment" | "card";
  archived: boolean;
  currency: Currency;
  trackingOnly: boolean; // shown, but not added to the total (T98)
  bankIcon: string | null; // a data: URL
  cents: number;
}

/** Every account with its balance at the end of the reference month, in the dashboard's order (`sort_order`). */
export async function getAccountBalances(db: Db, userId: UserId, now = new Date()): Promise<AccountBalance[]> {
  const [, end] = monthDates(now.getFullYear(), now.getMonth());
  const moved = (side: AnyColumn, amount: AnyColumn) =>
    sql`coalesce(sum(CASE WHEN ${side} = ${accounts.id} THEN ${amount} END), 0)`;
  const rows = await db
    .select({
      id: accounts.id,
      slug: accounts.slug,
      name: accounts.name,
      type: accounts.type,
      archived: sql<boolean>`${accounts.archivedAt} IS NOT NULL`,
      currency: accounts.currency,
      trackingOnly: accounts.trackingOnly,
      bankIcon: accounts.bankIcon,
      // sum() of integers is a bigint, which drivers return as a string: cast back.
      cents: sql<number>`(${accounts.openingBalanceCents} + ${moved(accountMoves.toAccountId, accountMoves.toAmountCents)} - ${moved(accountMoves.fromAccountId, accountMoves.amountCents)})::int`,
    })
    .from(accounts)
    .leftJoin(
      accountMoves,
      and(or(eq(accountMoves.fromAccountId, accounts.id), eq(accountMoves.toAccountId, accounts.id)), between(accountMoves.date, accounts.openingDate, end)),
    )
    .where(ownedBy(accounts.userId, userId))
    .groupBy(accounts.id)
    .orderBy(asc(accounts.sortOrder), asc(accounts.id));
  return rows;
}

/** What the dashboard shows as balance tiles: the active accounts that are not a card's (its tile is the bills) nor an investment (its value is in Investimentos, T128). */
export const dashboardAccounts = (all: AccountBalance[]) => all.filter((a) => a.type !== "card" && a.type !== "investment" && !a.archived);

/** The most recent transaction date (ISO), for the header's "Atualizado em". null when there are none. */
export async function getLastUpdated(db: Db, userId: UserId): Promise<string | null> {
  const [row] = await db.select({ date: max(transactions.date) }).from(transactions).where(ownedBy(transactions.userId, userId));
  return row?.date ?? null;
}

/** The months of `year` that have transactions, Jan…Dez order. */
export async function getMonthsWithTransactions(db: Db, userId: UserId, year: number): Promise<MonthKey[]> {
  const month = sql<number>`cast(substr(${transactions.date}, 6, 2) as integer)`;
  const rows = await db
    .selectDistinct({ month })
    .from(transactions)
    .where(and(ownedBy(transactions.userId, userId), between(transactions.date, `${year}-01-01`, `${year}-12-31`)));
  const months = new Set(rows.map((r) => r.month));
  return MONTH_KEYS.filter((_, i) => months.has(i + 1));
}
