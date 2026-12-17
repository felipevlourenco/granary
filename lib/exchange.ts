import type { Currency } from "./currency";

/** "1 € = X" for each non-euro currency, fetched daily (T132, T170). Missing = no rate. */
export type Rates = Partial<Record<Exclude<Currency, "EUR">, number>>;

/** A cent amount in euros at the rate: rounded half up, once. null when the currency has no rate. */
export function toEuro(cents: number, currency: Currency, rates: Rates): number | null {
  if (currency === "EUR") return cents;
  const rate = rates[currency];
  return rate ? Math.round(cents / rate) : null;
}

/**
 * The euro equivalent of amounts in several currencies: each amount converted and rounded once, then summed.
 * `missing` lists the currencies that were left out for want of a rate.
 */
export function equivalentOf(amounts: { currency: Currency; cents: number }[], rates: Rates): { cents: number; missing: Currency[] } {
  const missing = new Set<Currency>();
  let cents = 0;
  for (const a of amounts) {
    const euro = toEuro(a.cents, a.currency, rates);
    if (euro === null) missing.add(a.currency);
    else cents += euro;
  }
  return { cents, missing: [...missing] };
}
