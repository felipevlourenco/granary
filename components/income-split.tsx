import { useLocale, useTranslations } from "next-intl";
import { Alert, Card } from "tintora";
import type { Locale } from "@/i18n/locales";
import type { CategoryTotals } from "@/lib/domain/category-totals";
import { incomeShares } from "@/lib/domain/month-summary";
import type { MonthKey } from "@/lib/domain/reference-month";
import { formatEuro, monthInText } from "@/lib/format";
import { MonthEmptyAlert } from "./month-empty-alert";
import "./income-split.scss";

interface Props {
  totals: CategoryTotals | null; // null: the month has no transactions
  month: MonthKey;
  colors: Record<string, string>; // by group name (groupColors)
}

/** One bar: the month's income by expense group, and what was kept. Spending past the income splits the spending instead. */
export function IncomeSplit({ totals, month, colors }: Props) {
  const t = useTranslations("dashboard");
  const locale = useLocale() as Locale;
  const money = (cents: number) => formatEuro(cents, locale);
  const header = (
    <h2 id="income-split-title" className="section-card__title">
      {t("incomeSplit.title")}
    </h2>
  );
  const data = totals && incomeShares(totals);

  if (!data || data.incomeCents <= 0) {
    return (
      <Card as="section" className="section-card income-split" aria-labelledby="income-split-title">
        {header}
        {data ? <Alert status="info">{t("incomeSplit.empty")}</Alert> : <MonthEmptyAlert month={month} />}
      </Card>
    );
  }

  const { incomeCents, keptCents, deficitCents } = data;
  const groups = [...data.groups].sort((a, b) => b.cents - a.cents);
  // A net refund has no segment. Past the income, the bar is the spending, so each share is of that.
  const base = deficitCents > 0 ? groups.reduce((sum, g) => sum + Math.max(g.cents, 0), 0) : incomeCents;
  const rows = [
    ...groups.map((g) => ({ key: g.group, name: g.group, cents: g.cents, color: colors[g.group], kept: false })),
    ...(deficitCents > 0 ? [] : [{ key: "kept", name: t("incomeSplit.kept"), cents: keptCents, color: undefined, kept: true }]),
  ];
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const deficit = t("incomeSplit.deficit", { amount: money(deficitCents) });

  return (
    <Card as="section" className="section-card income-split" aria-labelledby="income-split-title">
      <div>
        {header}
        {deficitCents > 0 ? (
          <p className="income-split__deficit">{deficit}</p>
        ) : (
          <p className="income-split__caption">{t("incomeSplit.description", { income: money(incomeCents), month: monthInText(month, locale) })}</p>
        )}
      </div>
      <div className="income-split__bar" role="img" aria-label={deficitCents > 0 ? deficit : t("incomeSplit.barLabel", { income: money(incomeCents), spent: money(incomeCents - keptCents), kept: money(keptCents) })}>
        {rows
          .filter((r) => r.cents > 0)
          .map((r) => (
            <span key={r.key} className="income-split__segment" data-kept={r.kept || undefined} style={{ flexGrow: r.cents, background: r.color }} />
          ))}
      </div>
      <table className="income-split__legend" aria-label={t("incomeSplit.tableLabel")}>
        <thead className="visually-hidden">
          <tr>
            <th scope="col">{t("category")}</th>
            <th scope="col">{t("amount")}</th>
            <th scope="col">%</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">
                <span className="income-split__dot" data-kept={r.kept || undefined} style={{ background: r.color }} />
                {r.name}
              </th>
              <td>{money(r.cents)}</td>
              <td>{percent.format(base > 0 ? r.cents / base : 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
