import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/locales";
import type { NextBills } from "@/lib/domain/cards";
import { dueMonthName } from "@/lib/domain/parcelas";
import { CURRENCIES, type Currency } from "@/lib/currency";
import { formatMoney } from "@/lib/format";
import type { AccountBalance } from "@/lib/domain/balances";
import "./balance-cards.scss";

/**
 * An account's name after its bank's icon, or a plain bank when it has none (`icon` null): the Painel's balances, the corner
 * button's and the account's page. A tile that is not an account's (`icon` left out) is the name alone.
 */
export function TileLabel({ label, icon }: Pick<BalanceTile, "label" | "icon">) {
  return (
    <>
      {icon && <Image className="bank-icon" src={icon} alt="" width={20} height={20} unoptimized />}
      {icon === null && (
        <svg className="bank-icon" width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 9.5 12 4l9 5.5H3ZM5.5 12.5v5M10 12.5v5M14 12.5v5M18.5 12.5v5M3 20.5h18" />
        </svg>
      )}
      {label}
    </>
  );
}

/** What the bills due next month take from account `id`: the cards whose bill is paid from it. */
const dueFrom = (bills: NextBills, id: number) => bills.cards.filter((c) => c.payingAccountId === id).reduce((sum, c) => sum + c.totalCents, 0);

/** Each card's share of a bills tile, when more than one card makes it. */
function cardNotes(bills: NextBills, currency: Currency, tracked: boolean, locale: Locale): string[] {
  const group = bills.cards.filter((c) => c.currency === currency && c.tracked === tracked);
  return group.length > 1 ? group.map((c) => `${c.card}: ${formatMoney(c.totalCents, currency, locale)}`) : [];
}

export interface BalanceTile {
  key: string;
  label: string;
  icon?: string | null; // an account's: its bank's data: URL, or null without one; no other tile has it
  cents: number;
  currency: Currency;
  notes: string[];
  href?: string;
}

/**
 * The balances, as Orçamento's button shows them: a tile per account, in the user's order, then the bills,
 * then the total of the accounts (from two on). The card's tile is what its bills take next month (ADR-018), not the
 * card account's running total; the account that pays the bills adds its balance after them.
 * Currencies are never added together (T97): the bills and the total are one tile per currency. An account that is
 * only tracked has its tile but is not in the total, and its cards' bills are a tile of their own (T98). An account's
 * tile links to its own view.
 */
export function useBalanceTiles(accounts: AccountBalance[], bills: NextBills): BalanceTile[] {
  const t = useTranslations("dashboard");
  const locale = useLocale() as Locale;
  const money = (cents: number, currency: Currency) => formatMoney(cents, currency, locale);
  const notes = (list: (string | false)[]) => list.filter(Boolean) as string[];
  return [
    ...accounts.map((a) => ({
      key: `account-${a.id}`,
      label: a.name,
      href: `/contas/${a.id}`,
      icon: a.bankIcon,
      cents: a.cents,
      currency: a.currency,
      notes: notes([a.trackingOnly && t("trackingOnly"), dueFrom(bills, a.id) !== 0 && t("afterBills", { amount: money(a.cents - dueFrom(bills, a.id), a.currency) })]),
    })),
    ...bills.totals.map(({ currency, tracked, totalCents, laterCents }) => ({
      key: `bills-${currency}-${tracked}`,
      label: t("nextBills", { month: dueMonthName(bills.month, locale) }),
      cents: totalCents,
      currency,
      notes: notes([tracked && t("trackingOnly"), ...cardNotes(bills, currency, tracked, locale), laterCents !== 0 && t("later", { amount: money(laterCents, currency) })]),
    })),
    ...CURRENCIES.flatMap((currency) => {
      const counted = accounts.filter((a) => a.currency === currency && !a.trackingOnly);
      if (counted.length < 2) return [];
      return [{ key: `total-${currency}`, label: t("total"), cents: counted.reduce((sum, a) => sum + a.cents, 0), currency, notes: [] }];
    }),
  ];
}
