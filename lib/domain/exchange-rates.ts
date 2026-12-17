import { desc, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { authUsers, exchangeRates } from "../db/schema";
import type { Rates } from "../exchange";
import { ownedBy } from "./scope";

export const RATE_CURRENCIES = ["BRL", "USD"] as const; // the non-euro ones (lib/currency.ts)

/** The person's rates (T132); a currency without one is absent. */
export async function getExchangeRates(db: Db, userId: UserId): Promise<Rates> {
  const rows = await db.select().from(exchangeRates).where(ownedBy(exchangeRates.userId, userId));
  return Object.fromEntries(rows.map((r) => [r.currency, Number(r.rate)]));
}

/** When the rates were last fetched (T170), or null when there are none yet. */
export async function getRatesUpdatedAt(db: Db, userId: UserId): Promise<Date | null> {
  const [row] = await db.select({ at: exchangeRates.updatedAt }).from(exchangeRates).where(ownedBy(exchangeRates.userId, userId)).orderBy(desc(exchangeRates.updatedAt)).limit(1);
  return row?.at ?? null;
}

/**
 * Stores today's rates for everyone (T170): the rates are the same for every person, so the daily job writes each
 * person's rows. Called with a full set only, so a failed fetch never leaves a person with half of them.
 */
export async function storeExchangeRates(db: Db, rates: Required<Rates>, now = new Date()): Promise<number> {
  const people = await db.select({ id: authUsers.id }).from(authUsers);
  const values = people.flatMap(({ id }) => RATE_CURRENCIES.map((currency) => ({ userId: id, currency, rate: rates[currency].toFixed(4), updatedAt: now })));
  if (values.length === 0) return 0;
  await db
    .insert(exchangeRates)
    .values(values)
    .onConflictDoUpdate({ target: [exchangeRates.userId, exchangeRates.currency], set: { rate: sql`excluded.rate`, updatedAt: sql`excluded.updated_at` } });
  return people.length;
}
