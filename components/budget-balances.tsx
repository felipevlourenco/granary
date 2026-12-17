import { useLocale, useTranslations } from "next-intl";
import { TileLabel, useBalanceTiles } from "@/components/balance-cards";
import type { Locale } from "@/i18n/locales";
import type { AccountBalance } from "@/lib/domain/balances";
import type { NextBills } from "@/lib/domain/cards";
import { formatMoney } from "@/lib/format";

export function BudgetBalances({ accounts, bills }: { accounts: AccountBalance[]; bills: NextBills }) {
  const t = useTranslations("dashboard");
  const locale = useLocale() as Locale;
  const tiles = useBalanceTiles(accounts, bills);

  return (
    <details className="budget-balances">
      <summary className="budget-balances__toggle" data-tour="budget-balances">{t("balances")}</summary>
      <ul className="budget-balances__list" role="list">
        {tiles.map((tile) => (
          <li key={tile.key} className="budget-balances__item">
            <span className="budget-balances__label"><TileLabel label={tile.label} icon={tile.icon} /></span>
            <span className="budget-balances__amount">{formatMoney(tile.cents, tile.currency, locale)}</span>
            {tile.notes.map((note) => <span key={note} className="budget-balances__note">{note}</span>)}
          </li>
        ))}
      </ul>
    </details>
  );
}
