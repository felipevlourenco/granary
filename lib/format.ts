import { DEFAULT_LOCALE, type Locale } from "@/i18n/locales";
import { CURRENCY_SYMBOL, type Currency } from "./currency";
import { MONTH_KEYS, MONTH_NAMES, type MonthKey } from "./domain/reference-month";

// Every helper takes the language (T96): the separators and the month names follow it. Português is the default
// until each screen passes the person's language (T99 to T105).
const amounts: Record<Locale, Intl.NumberFormat> = {
  "pt-BR": new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  en: new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
};

/** 284730, EUR → "€2.847,30" (en: "€2,847.30"); -1200 → "-€12,00"; BRL → "R$ 2.847,30" (a space after R$). */
export function formatMoney(cents: number, currency: Currency, locale: Locale = DEFAULT_LOCALE): string {
  const symbol = CURRENCY_SYMBOL[currency];
  return `${cents < 0 ? "-" : ""}${symbol}${symbol.length > 1 ? "\u00a0" : ""}${amounts[locale].format(Math.abs(cents) / 100)}`;
}

type Signed = { kind: "income" | "expense" | "transfer"; amountCents: number; currency: Currency };

/** TX-V07: what a row adds to the day, in cents: income as stored, expense negated (so a card refund stored as -500 is +500). A transfer is 0. Display only. */
export const signedCents = ({ kind, amountCents }: Pick<Signed, "kind" | "amountCents">) => (kind === "income" ? amountCents : kind === "expense" ? -amountCents : 0);

/** "+€5,00" / "−€1.150,00" with a real minus; a transfer, or zero, has no sign. */
export function formatSignedMoney(row: Pick<Signed, "kind" | "amountCents" | "currency">, locale: Locale = DEFAULT_LOCALE): string {
  const cents = signedCents(row);
  if (row.kind === "transfer" || cents === 0) return formatMoney(row.amountCents, row.currency, locale);
  return `${cents > 0 ? "+" : "−"}${formatMoney(Math.abs(cents), row.currency, locale)}`;
}

/** TX-V07: a day's total in cents: EUR rows only, transfers out. "transfer" when every row is a transfer; null when no EUR row counts. */
export function dayTotal(rows: Signed[]): number | "transfer" | null {
  if (rows.every((row) => row.kind === "transfer")) return "transfer";
  const counted = rows.filter((row) => row.kind !== "transfer" && row.currency === "EUR");
  return counted.length ? counted.reduce((sum, row) => sum + signedCents(row), 0) : null;
}

/** Euros: Orçamento, Análise and the month totals are in EUR only (T97), so they say so here. */
export const formatEuro = (cents: number, locale: Locale = DEFAULT_LOCALE) => formatMoney(cents, "EUR", locale);

const wholeAmounts: Record<Locale, Intl.NumberFormat> = {
  "pt-BR": new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 }),
  en: new Intl.NumberFormat("en", { maximumFractionDigits: 0 }),
};

/** Euros without cents, for where there is no room for them (chart labels): 144000 → "€1.440" (en: "€1,440"). */
export function formatEuroWhole(cents: number, locale: Locale = DEFAULT_LOCALE): string {
  const digits = wholeAmounts[locale].format(Math.abs(cents) / 100);
  return `${cents < 0 && digits !== "0" ? "-" : ""}€${digits}`;
}

/** 123456 → "1.234,56" (en: "1,234.56"): an amount as typed in a field, no "€". */
export function formatAmountInput(cents: number, locale: Locale = DEFAULT_LOCALE): string {
  return amounts[locale].format(cents / 100);
}

/** A signed amount (T130): "+1.234,56", "−50,00" with a real minus, plain "0,00": the sign is written, so a gain and a loss never differ by colour alone. */
export function formatSigned(cents: number, locale: Locale = DEFAULT_LOCALE): string {
  return cents === 0 ? formatAmountInput(0, locale) : `${cents > 0 ? "+" : "\u2212"}${formatAmountInput(Math.abs(cents), locale)}`;
}

/** A ratio as a signed percentage with two decimals: 0.0123 → "+1,23%". */
export function formatPercent(ratio: number, locale: Locale = DEFAULT_LOCALE): string {
  return new Intl.NumberFormat(locale, { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" }).format(ratio);
}

const englishMonth = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" });

/** A month's name on its own (a heading, an option): "Dezembro", en: "December". */
export function monthLabel(key: MonthKey, locale: Locale = DEFAULT_LOCALE): string {
  return locale === "en" ? englishMonth.format(new Date(Date.UTC(2000, MONTH_KEYS.indexOf(key), 1))) : MONTH_NAMES[key];
}

/** The same name inside a sentence: Português writes it in lower case. */
export function monthInText(key: MonthKey, locale: Locale = DEFAULT_LOCALE): string {
  return locale === "en" ? monthLabel(key, locale) : MONTH_NAMES[key].toLowerCase();
}

/** The three letters of a month: "mar" (the sheet's tabs), en: "Mar". */
export function monthAbbr(key: MonthKey, locale: Locale = DEFAULT_LOCALE): string {
  return locale === "en" ? monthLabel(key, locale).slice(0, 3) : key;
}

const englishDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "2026-12-03" → "3 dez 2026" (month abbreviations match the sheet tabs); en: "3 Dec 2026". */
export function formatShortDate(iso: string, locale: Locale = DEFAULT_LOCALE): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (locale === "en") return englishDate.format(new Date(Date.UTC(year, month - 1, day)));
  return `${day} ${MONTH_KEYS[month - 1]} ${year}`;
}

/** A date as the table and the messages write it: "03/12/2026", en: "3 Dec 2026". */
export function formatDate(iso: string, locale: Locale = DEFAULT_LOCALE): string {
  return locale === "en" ? formatShortDate(iso, locale) : iso.split("-").reverse().join("/");
}

/** A day's heading in the list: "Qua, 16 dez", en: "Wed, 16 Dec"; with the year where the list spans years. */
export function formatDay(iso: string, locale: Locale = DEFAULT_LOCALE, withYear = false): string {
  const [year, month, day] = iso.split("-").map(Number);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, day))).replace(".", "");
  return `${weekday[0].toUpperCase()}${weekday.slice(1)}, ${day} ${monthAbbr(MONTH_KEYS[month - 1], locale)}${withYear ? ` ${year}` : ""}`;
}

/** Variação with its sign always shown: 4215 → "+€42,15", -1830 → "-€18,30", 0 → "+€0,00". */
export function formatVariance(cents: number, locale: Locale = DEFAULT_LOCALE): string {
  return cents < 0 ? formatEuro(cents, locale) : `+${formatEuro(cents, locale)}`;
}

const STEPS_EUR = [1000, 2000, 5000, 10000, 20000, 50000];
const MAX_TICKS = 6;

/**
 * Y axis ticks in cents from 0 past `maxCents`: €1k steps while that gives at
 * most 6 intervals, otherwise the next of €2k, €5k, €10k… (real months reach
 * €20k+, where €1k steps would be 20+ gridlines).
 */
export function axisTicks(maxCents: number): number[] {
  const max = Math.max(maxCents, 1) / 100;
  const step = STEPS_EUR.find((s) => Math.ceil(max / s) <= MAX_TICKS) ?? STEPS_EUR.at(-1)!;
  const count = Math.ceil(max / step);
  return Array.from({ length: count + 1 }, (_, i) => i * step * 100);
}
