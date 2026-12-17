"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type CSSProperties } from "react";
import { Alert, Card, Table, Toggle, ToggleItem } from "tintora";
import type { Locale } from "@/i18n/locales";
import type { AnnualSeries, ResultSummary } from "@/lib/domain/annual-series";
import { MONTH_KEYS, type MonthKey } from "@/lib/domain/reference-month";
import { formatEuro, formatEuroWhole, formatVariance, monthAbbr, monthInText, monthLabel } from "@/lib/format";
import "./dashboard-annual-chart.scss";

type View = "monthlyNet" | "incomeExpenses";

export function DashboardAnnualChart({
  series,
  available,
  year,
  summary,
  current,
}: {
  series: AnnualSeries | null;
  available: MonthKey[];
  year: number;
  summary: ResultSummary | null; // the ended months; null when there is none
  current: MonthKey | null; // the month still running, when `year` is this year
}) {
  const t = useTranslations("dashboard");
  const locale = useLocale() as Locale;
  const [view, setView] = useState<View>("monthlyNet");
  const id = useId();
  const isNet = view === "monthlyNet";
  const months = MONTH_KEYS.map((month, index) => {
    if (!series || !available.includes(month)) return { month, amounts: null };
    const income = series.incomeCents[index];
    const expenses = series.expensesCents[index];
    return { month, amounts: { income, expenses, net: income - expenses } };
  });
  const values = months.flatMap(({ amounts }) => amounts ? (isNet ? [amounts.net] : [amounts.income, amounts.expenses]) : []);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const top = max || (min === 0 ? 1 : 0);
  const position = (cents: number) => 100 * (cents - min) / (top - min);
  const zero = position(0);
  const average = isNet ? summary?.averageCents : undefined;
  // Keep the zero label readable when refunds occupy only a sliver of the scale.
  const ticks = max === 0 && min === 0 ? [0] : [top, min].filter((tick) => Math.abs(position(tick) - zero) >= 12).concat(0);
  const netLabel = (cents: number) => cents === 0 ? formatEuro(0, locale) : formatVariance(cents, locale);
  const status = (cents: number) => t(cents > 0 ? "surplus" : cents < 0 ? "deficit" : "breakEven");
  const running = current !== null && available.includes(current) ? current : null;
  const averageLabel = summary && average !== undefined ? t("result.average", { month: monthInText(summary.through, locale), amount: formatEuroWhole(average, locale) }) : null;

  function column(month: MonthKey, cents: number, seriesName: string) {
    const end = position(cents);
    return (
      <span
        className="dashboard-annual__bar"
        data-series={seriesName}
        data-current={month === running || undefined}
        data-zero={cents === 0 || undefined}
        style={{ bottom: `${Math.min(zero, end)}%`, height: cents === 0 ? undefined : `${Math.abs(end - zero)}%` }}
      />
    );
  }

  return (
    <Card as="section" className="section-card dashboard-annual" aria-labelledby={`${id}-title`}>
      <header className="dashboard-annual__header">
        <div>
          <h2 id={`${id}-title`} className="section-card__title">{t("result.title", { year: String(year) })}</h2>
          {summary && (
            <p className="dashboard-annual__caption">
              {t(summary.totalCents < 0 ? "result.short" : "result.saved", {
                total: formatEuroWhole(Math.abs(summary.totalCents), locale),
                month: monthInText(summary.through, locale),
                average: formatEuroWhole(Math.abs(summary.averageCents), locale),
              })}
            </p>
          )}
        </div>
        <Toggle<View> aria-label={t("annualView")} value={view} onValueChange={setView} className="dashboard-annual__toggle">
          <ToggleItem value="monthlyNet" aria-controls={`${id}-panel`}>{t("monthlyNet")}</ToggleItem>
          <ToggleItem value="incomeExpenses" aria-controls={`${id}-panel`}>{t("incomeExpenses")}</ToggleItem>
        </Toggle>
      </header>
      <div id={`${id}-panel`} className="dashboard-annual__panel">
        {values.length === 0 ? (
          <Alert status="info">{t("annualEmpty")}</Alert>
        ) : (
          <>
            <div className="dashboard-annual__scroll" role="region" aria-label={t("annualPlot", { view: t(view) })} tabIndex={0}>
              <div className="dashboard-annual__plot" data-axis={!isNet || undefined} aria-hidden="true" style={{ "--zero": `${zero}%`, "--average": average === undefined ? undefined : `${position(average)}%` } as CSSProperties}>
                {!isNet && (
                  <div className="dashboard-annual__axis">
                    {ticks.map((tick) => (
                      <span key={tick} style={{ bottom: `${position(tick)}%` }}>{formatEuroWhole(tick, locale)}</span>
                    ))}
                  </div>
                )}
                {months.map(({ month, amounts }) => (
                  <div className="dashboard-annual__month" data-current={month === running || undefined} key={month}>
                    <div className="dashboard-annual__columns" data-average={average !== undefined || undefined}>
                      {amounts && (isNet
                        ? column(month, amounts.net, amounts.net < 0 ? "negative" : "positive")
                        : <>{column(month, amounts.income, "income")}{column(month, amounts.expenses, "expense")}</>)}
                      {amounts && isNet && (
                        // Above a bar that rises, below one that hangs.
                        <span className="dashboard-annual__value" style={amounts.net < 0 ? { top: `${100 - position(amounts.net)}%` } : { bottom: `${position(amounts.net)}%` }}>
                          {formatEuroWhole(amounts.net, locale)}
                        </span>
                      )}
                    </div>
                    <span className="dashboard-annual__month-name">{monthAbbr(month, locale)}</span>
                    {!amounts && <span className="dashboard-annual__missing">—</span>}
                  </div>
                ))}
              </div>
            </div>
            <ul className="dashboard-annual__legend" role="list">
              {isNet ? (
                <>
                  <li data-swatch="positive">{t("result.ended")}</li>
                  {min < 0 && <li data-swatch="negative">{t("deficit")}</li>}
                  {averageLabel && <li data-swatch="average">{averageLabel}</li>}
                </>
              ) : (
                <>
                  <li data-swatch="income">{t("incomeLeft")}</li>
                  <li data-swatch="expense">{t("expensesRight")}</li>
                </>
              )}
              {running && <li data-swatch="current">{t("result.inProgress", { month: monthLabel(running, locale) })}</li>}
              {months.some(({ amounts }) => !amounts) && <li><span aria-hidden="true">— </span>{t("noData")}</li>}
            </ul>
            <p className="dashboard-annual__scroll-hint">{t("scrollMonths")}</p>
            <details className="dashboard-annual__details">
              <summary>{t("monthlyAmounts")}</summary>
              <Table scrollLabel={t("monthlyAmounts")} density="compact">
                <thead>
                  <tr>
                    <th scope="col">{t("chartMonth")}</th>
                    <th scope="col" data-align="end">{t(isNet ? "monthlyNet" : "income")}</th>
                    <th scope="col" data-align="end">{t(isNet ? "chartStatus" : "expenses")}</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map(({ month, amounts }) => (
                    <tr key={month}>
                      <th scope="row">{monthLabel(month, locale)}</th>
                      {amounts ? (
                        <>
                          <td data-align="end">{isNet ? netLabel(amounts.net) : formatEuro(amounts.income, locale)}</td>
                          <td data-align="end">{isNet ? status(amounts.net) : formatEuro(amounts.expenses, locale)}</td>
                        </>
                      ) : (
                        <td colSpan={2} data-align="end">{t("noData")}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </Table>
            </details>
          </>
        )}
      </div>
    </Card>
  );
}
