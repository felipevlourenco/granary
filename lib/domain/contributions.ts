import type { PgColumn } from "drizzle-orm/pg-core";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { accountMoves, accounts } from "../db/schema";
import { ownedBy } from "./scope";

/**
 * The aportes of each investment account, per month, all years (T129): the transfers into it minus the transfers out of it,
 * whichever method made them, each in the account's own currency (a transfer between currencies counts the amount that
 * arrived, or the amount that left). The key is year * 12 + month index (0 = January); months without a move are absent.
 */
export async function getContributionsByMonth(db: Db, userId: UserId, accountIds?: number[]): Promise<Map<number, Map<number, number>>> {
  const mine = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(ownedBy(accounts.userId, userId), eq(accounts.type, "investment"), accountIds ? inArray(accounts.id, accountIds) : undefined));
  const result = new Map(mine.map((a) => [a.id, new Map<number, number>()]));
  if (mine.length === 0) return result;
  const year = sql<number>`cast(substr(${accountMoves.date}, 1, 4) as integer)`;
  const month = sql<number>`cast(substr(${accountMoves.date}, 6, 2) as integer)`;
  const side = (column: PgColumn, amount: PgColumn) =>
    db
      .select({ id: column, year, month, cents: sql<number>`sum(${amount})`.mapWith(Number) })
      .from(accountMoves)
      .where(and(ownedBy(accountMoves.userId, userId), inArray(column, mine.map((a) => a.id))))
      .groupBy(column, year, month);
  type Row = { id: number; year: number; month: number; cents: number }[];
  const add = (rows: Row, sign: 1 | -1) => {
    for (const r of rows) {
      const months = result.get(r.id)!;
      const key = r.year * 12 + r.month - 1;
      months.set(key, (months.get(key) ?? 0) + sign * r.cents);
    }
  };
  add((await side(accountMoves.toAccountId, accountMoves.toAmountCents)) as Row, 1);
  add((await side(accountMoves.fromAccountId, accountMoves.amountCents)) as Row, -1);
  return result;
}

/** The aportes of `year`: per account, twelve months, January first (zeros where nothing moved). */
export async function getContributions(db: Db, userId: UserId, year: number, accountIds?: number[]): Promise<Map<number, number[]>> {
  const all = await getContributionsByMonth(db, userId, accountIds);
  return new Map([...all].map(([id, months]) => [id, Array.from({ length: 12 }, (_, i) => months.get(year * 12 + i) ?? 0)]));
}
