import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { authUsers, closedMonths, ledgerEntries, transactions } from "../db/schema";
import { ownedBy } from "./scope";

export interface Month {
  year: number;
  month: number; // 1–12
}

export const monthFromDate = (date: string): Month => ({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) });

export function monthHasEnded({ year, month }: Month, now = new Date()): boolean {
  return year < now.getFullYear() || (year === now.getFullYear() && month <= now.getMonth());
}

export function getClosedMonths(db: Db, userId: UserId, year?: number) {
  return db.select({ year: closedMonths.year, month: closedMonths.month }).from(closedMonths)
    .where(and(ownedBy(closedMonths.userId, userId), year === undefined ? undefined : eq(closedMonths.year, year)));
}

/** Serialize a person's ledger writes with close and reopen, even before a closure row exists. */
export async function lockLedger(tx: Db, userId: UserId) {
  await tx.select({ id: authUsers.id }).from(authUsers).where(ownedBy(authUsers.id, userId)).for("no key update");
}

/** Call inside the write transaction, after locking the ledger and reading the affected rows. */
export async function touchesClosedMonth(tx: Db, userId: UserId, months: readonly Month[]): Promise<boolean> {
  if (!months.length) return false;
  const years = [...new Set(months.map(({ year }) => year))];
  const closed = await tx.select({ year: closedMonths.year, month: closedMonths.month }).from(closedMonths)
    .where(and(ownedBy(closedMonths.userId, userId), inArray(closedMonths.year, years)));
  const keys = new Set(months.map(({ year, month }) => year * 12 + month));
  return closed.some(({ year, month }) => keys.has(year * 12 + month));
}

export async function setMonthClosed(db: Db, userId: UserId, period: Month, closed: boolean, now = new Date()): Promise<boolean> {
  const { year, month } = period;
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) return false;
  if (closed && !monthHasEnded(period, now)) return false;
  await db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    if (closed) await tx.insert(closedMonths).values({ userId, year, month }).onConflictDoNothing();
    else await tx.delete(closedMonths).where(and(ownedBy(closedMonths.userId, userId), eq(closedMonths.year, year), eq(closedMonths.month, month)));
  });
  return true;
}

/**
 * The months the launches of these payment methods (and of Transferências naming `accountId`) are counted in: their own
 * dates and the months their card parcelas fall in. What an edit that changes how those launches move or count rewrites (T177).
 */
export async function monthsOfLaunches(db: Db, userId: UserId, { methods = [], accountId }: { methods?: string[]; accountId?: number }): Promise<Month[]> {
  if (!methods.length && accountId === undefined) return [];
  const mine = and(
    ownedBy(transactions.userId, userId),
    or(methods.length ? inArray(transactions.paymentMethodCode, methods) : undefined, accountId === undefined ? undefined : or(eq(transactions.fromAccountId, accountId), eq(transactions.toAccountId, accountId))),
  );
  const own = sql<string>`substr(${transactions.date}, 1, 7)`;
  const counted = sql<string>`substr(${ledgerEntries.date}, 1, 7)`;
  const [dates, parcelas] = await Promise.all([
    db.selectDistinct({ ym: own }).from(transactions).where(mine),
    db.selectDistinct({ ym: counted }).from(ledgerEntries).innerJoin(transactions, eq(transactions.id, ledgerEntries.transactionId)).where(mine),
  ]);
  return [...new Set([...dates, ...parcelas].map((r) => r.ym))].map((ym) => monthFromDate(`${ym}-01`));
}
