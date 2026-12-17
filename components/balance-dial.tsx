import { useLocale, useTranslations } from "next-intl";
import { SpeedDial, SpeedDialItem } from "tintora";
import { TileLabel, useBalanceTiles } from "@/components/balance-cards";
import type { Locale } from "@/i18n/locales";
import type { AccountBalance } from "@/lib/domain/balances";
import type { NextBills } from "@/lib/domain/cards";
import { formatMoney } from "@/lib/format";
import "./balance-dial.css";

/** The corner button of Orçamento and Lançamentos: Painel's balances as information cards, the total nearest the button. */
export function BalanceDial({ accounts, bills }: { accounts: AccountBalance[]; bills: NextBills }) {
  const t = useTranslations("dashboard");
  const locale = useLocale() as Locale;
  const tiles = useBalanceTiles(accounts, bills);
  return (
    <SpeedDial
      className="balance-dial"
      aria-label={t("balances")}
      icon={
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 7.5V18a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1V9.5a1 1 0 0 0-1-1H6a2 2 0 0 1-2-2 2 2 0 0 1 2-2h11" />
          <circle cx="16" cy="14.2" r="1.1" fill="currentColor" />
        </svg>
      }
    >
      {/* The first item sits nearest the button: reversed, they read top to bottom in Painel's order. */}
      {tiles.toReversed().map((tile) => (
        <SpeedDialItem
          key={tile.key}
          label={<TileLabel label={tile.label} icon={tile.icon} />}
          description={
            <>
              <span className="balance-dial__amount">{formatMoney(tile.cents, tile.currency, locale)}</span>
              {tile.notes.map((note) => (
                <span key={note} className="balance-dial__note">
                  {note}
                </span>
              ))}
            </>
          }
        />
      ))}
    </SpeedDial>
  );
}
