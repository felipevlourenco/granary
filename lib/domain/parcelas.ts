import { DEFAULT_LOCALE, type Locale } from "@/i18n/locales";
import type { Currency } from "../currency";
import { formatDate, formatMoney, monthAbbr, monthInText } from "../format";
import { MONTH_KEYS } from "./reference-month";

// A card purchase's parcelas and the bills they land on (ADR-018). No database here:
// Novo lançamento runs it in the browser.

export interface Parcela {
  installment: number; // k, from 1
  month: string; // "YYYY-MM" of the bill
  amountCents: number;
}

/** A purchase's parcelas: equal parts, the leftover cents on the first; parcela k on the bill of its month + k − 1. */
export function parcelas(date: string, amountCents: number, installments: number): Parcela[] {
  const part = Math.trunc(amountCents / installments);
  const first = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1; // months since year 0
  return Array.from({ length: installments }, (_, i) => ({
    installment: i + 1,
    month: `${Math.floor((first + i) / 12)}-${String(((first + i) % 12) + 1).padStart(2, "0")}`,
    amountCents: i === 0 ? amountCents - part * (installments - 1) : part,
  }));
}

const keyOf = (month: string) => MONTH_KEYS[Number(month.slice(5)) - 1];

/** "dezembro" (en: "December") for "2026-12". */
export const monthName = (month: string, locale: Locale = DEFAULT_LOCALE) => monthInText(keyOf(month), locale);

/** "janeiro" (en: "January") for the bill of "2026-12": it's due the month after. */
export const dueMonthName = (month: string, locale: Locale = DEFAULT_LOCALE) => monthInText(MONTH_KEYS[Number(month.slice(5)) % 12], locale);

/** "janeiro de 2027" (en: "January 2027") for "2027-01". */
export const billMonthName = (month: string, locale: Locale = DEFAULT_LOCALE) => `${monthName(month, locale)}${locale === "en" ? "" : " de"} ${month.slice(0, 4)}`;

/** "jan/27" (en: "Jan/27") for "2027-01". */
export const shortBillMonth = (month: string, locale: Locale = DEFAULT_LOCALE) => `${monthAbbr(keyOf(month), locale)}/${month.slice(2, 4)}`;

/**
 * What Novo lançamento says under Parcelas: "3 × €300,00 nas faturas de jan/27, fev/27 e mar/27.",
 * past three bills "… de mar/27 a fev/28.", or that a purchase before the card's start has no bill.
 * `t` reads the "transactions" messages of `locale`.
 */
export function billsLine(
  t: (key: string, values?: Record<string, string>) => string,
  locale: Locale,
  date: string,
  amountCents: number,
  installments: number,
  startsOn: string,
  currency: Currency = "EUR",
): string {
  if (date < startsOn) return t("billsBefore", { date: formatDate(startsOn, locale) });
  const list = parcelas(date, amountCents, installments);
  const months = list.map((p) => shortBillMonth(p.month, locale));
  if (list.length === 1) return t("billsOne", { month: months[0] });
  const money = (cents: number) => formatMoney(cents, currency, locale);
  const [first, rest] = [list[0].amountCents, list[1].amountCents];
  const amounts = first === rest ? `${list.length} × ${money(rest)}` : `${money(first)} + ${list.length - 1} × ${money(rest)}`;
  if (list.length > 3) return t("billsRange", { amounts, first: months[0], last: months.at(-1)! });
  return t("billsList", { amounts, months: new Intl.ListFormat(locale).format(months) });
}
