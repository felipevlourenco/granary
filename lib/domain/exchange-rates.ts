import { desc, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { exchangeRates } from "../db/schema";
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

/** Apply a validated pair together, preserving a newer complete pair from an import or backup. */
export async function storeExchangeRates(db: Db, userId: UserId, rates: Required<Rates>, fetchedAt: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const stored = await tx.select().from(exchangeRates).where(ownedBy(exchangeRates.userId, userId));
    if (stored.length === RATE_CURRENCIES.length && stored.every((row) => Number.isFinite(Number(row.rate)) && Number(row.rate) > 0)
      && stored.some((row) => row.updatedAt >= fetchedAt)) return false;
    await tx
      .insert(exchangeRates)
      .values(RATE_CURRENCIES.map((currency) => ({ userId, currency, rate: rates[currency].toFixed(4), updatedAt: fetchedAt })))
      .onConflictDoUpdate({ target: [exchangeRates.userId, exchangeRates.currency], set: { rate: sql`excluded.rate`, updatedAt: sql`excluded.updated_at` } });
    return true;
  });
}
