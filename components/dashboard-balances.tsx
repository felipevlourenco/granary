import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Card } from "tintora";
import type { Locale } from "@/i18n/locales";
import { CURRENCY_SYMBOL } from "@/lib/currency";
import type { AccountBalance } from "@/lib/domain/balances";
import type { NextBills } from "@/lib/domain/cards";
import type { InvestmentSummary } from "@/lib/domain/investment-totals";
import { availableByCurrency } from "@/lib/domain/month-summary";
import { dueMonthName } from "@/lib/domain/parcelas";
import { equivalentOf, type Rates } from "@/lib/exchange";
import { formatMoney } from "@/lib/format";
import { TileLabel } from "./balance-cards";
import "./dashboard-balances.scss";

interface Props {
  accounts: AccountBalance[]; // dashboardAccounts
  bills: NextBills;
  children?: ReactNode; // the investments row, in its own error boundary
}

/** Money at hand today: what is left after the next card bills, each account, then investments. Currencies are never added. */
export function DashboardBalances({ accounts, bills, children }: Props) {
  const t = useTranslations("dashboard");
  const locale = useLocale() as Locale;
  return (
    <Card as="section" className="section-card balances" aria-labelledby="balances-title">
      <header className="balances__header">
        <h2 id="balances-title" className="section-card__title">
          {t("balances")}
        </h2>
        <Link href="/cadastros" className="balances__link">{t("balancesCard.viewAccounts")}</Link>
      </header>
      <div>
        {availableByCurrency(accounts, bills).map(({ currency, availableCents }) => (
          <p key={currency} className="balances__available" data-negative={availableCents < 0 || undefined}>
            {formatMoney(availableCents, currency, locale)}
          </p>
        ))}
        <p className="balances__caption">{t("balancesCard.available")}</p>
      </div>
      <ul className="balances__list" aria-label={t("balances")}>
        {accounts.map((a) => (
          <li key={a.id}>
            <span>
              <Link href={`/contas/${a.id}`} className="balances__account">
                <TileLabel label={a.name} icon={a.bankIcon} />
              </Link>
              {a.trackingOnly && <small className="balances__caption">{t("trackingOnly")}</small>}
            </span>
            <span className="balances__value" data-negative={a.cents < 0 || undefined}>
              {formatMoney(a.cents, a.currency, locale)}
            </span>
          </li>
        ))}
        {bills.totals.map(({ currency, tracked, totalCents, laterCents }) => {
          const group = bills.cards.filter((c) => c.currency === currency && c.tracked === tracked);
          const notes = [
            tracked && t("trackingOnly"),
            ...(group.length > 1 ? group.map((c) => `${c.card}: ${formatMoney(c.totalCents, currency, locale)}`) : []),
            laterCents !== 0 && t("later", { amount: formatMoney(laterCents, currency, locale) }),
          ].filter(Boolean) as string[];
          return (
            <li key={`bills-${currency}-${tracked}`}>
              <span>
                {t("nextBills", { month: dueMonthName(bills.month, locale) })}
                {notes.map((note) => (
                  <small key={note} className="balances__caption">
                    {note}
                  </small>
                ))}
              </span>
              <span className="balances__value" data-negative={totalCents > 0 || undefined}>
                {formatMoney(-totalCents, currency, locale)}
              </span>
            </li>
          );
        })}
      </ul>
      {children}
    </Card>
  );
}

/** Investments in one row: how many, the total per currency, and the way to the page. */
export function BalancesInvestments({ summary, rates, hasAccounts }: { summary: InvestmentSummary; rates: Rates; hasAccounts: boolean }) {
  const t = useTranslations("dashboard");
  const locale = useLocale() as Locale;
  // T132: with accounts in more than one currency, the total in euros at the rates of Configurações; a currency with none is named, not summed.
  const mixed = summary.accounts.some((a) => a.currency !== "EUR");
  const equivalent = equivalentOf(summary.accounts, rates);
  const totals = summary.totals.length ? summary.totals : [{ currency: "EUR" as const, cents: 0 }];
  return (
    <section className="balances__investments" aria-labelledby="investments-title">
      <div>
        <h3 id="investments-title">{t("investments")}</h3>
        <p className="balances__caption">{hasAccounts ? t("balancesCard.assets", { count: summary.accounts.length }) : t("investmentsEmpty")}</p>
      </div>
      <div className="balances__end">
        {hasAccounts ? (
          <>
            {totals.map(({ currency, cents }) => (
              <p key={currency} className="balances__total">
                {formatMoney(cents, currency, locale)}
              </p>
            ))}
            {mixed && equivalent.missing.length < summary.totals.length && (
              <p className="balances__caption">
                <strong>≈ {formatMoney(equivalent.cents, "EUR", locale)}</strong> {t("investmentsAtRates")}
              </p>
            )}
            {mixed && equivalent.missing.length > 0 && (
              <p className="balances__caption">
                {t("investmentsMissingRate", { currencies: equivalent.missing.map((c) => CURRENCY_SYMBOL[c]).join(", ") })}
              </p>
            )}
          </>
        ) : null}
        <Link href="/investimentos" className="balances__link">{t("balancesCard.viewSummary")}</Link>
      </div>
    </section>
  );
}
