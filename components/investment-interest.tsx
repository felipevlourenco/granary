"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Table } from "tintora";
import type { Locale } from "@/i18n/locales";
import { CURRENCY_SYMBOL } from "@/lib/currency";
import type { InterestCell, InterestYear } from "@/lib/domain/investment-interest";
import { MONTH_KEYS } from "@/lib/domain/reference-month";
import { formatPercent, formatSigned, monthLabel } from "@/lib/format";
import { AccountIcon } from "./account-icon";
import "./investment-grid.scss";
import "./investment-interest.scss";

export type InterestView = "real" | "previsto" | "diferenca";
export type InterestUnit = "amount" | "percent";

/** One cell: what the view and the unit ask for, a dash when there is none. Diferença is green at or above, red below; an estimate is grey. */
function Figure({ cell, view, unit, locale }: { cell: InterestCell; view: InterestView; unit: InterestUnit; locale: Locale }) {
  const amount = view === "real" ? (unit === "amount" ? cell.real : cell.realPct) : view === "previsto" ? (unit === "amount" ? cell.expected : cell.expectedPct) : unit === "amount" ? cell.diff : cell.diffPct;
  if (amount === undefined) return <span className="investments-grid__muted">{"—"}</span>;
  const text = unit === "amount" ? formatSigned(amount, locale) : formatPercent(amount, locale);
  const tone = view === "diferenca" ? (amount >= 0 ? "gain" : "loss") : undefined;
  return (
    <span className="investments-grid__measure" data-tone={tone} data-carried={cell.estimated || undefined}>
      {text}
    </span>
  );
}

/** The Rendimento tab: Real, Previsto and Diferença by account and month, read only; a cell leads to Evolução, where the values are typed. */
export function InvestmentInterest({ year, data, view, unit, selector, chips }: { year: number; data: InterestYear; view: InterestView; unit: InterestUnit; selector: ReactNode; chips: ReactNode }) {
  const t = useTranslations("investments");
  const locale = useLocale() as Locale;
  const months = MONTH_KEYS.map((key) => monthLabel(key, locale));
  const edit = `/investimentos?tab=evolucao&year=${year}`;
  const cell = (c: InterestCell, label: string) => (
    <Link href={edit} className="investment-interest__cell" aria-label={`${label}: ${t("editInEvolution")}`}>
      <Figure cell={c} view={view} unit={unit} locale={locale} />
    </Link>
  );

  return (
    <div className="investments-grid">
      <div className="investments-grid__controls" data-tour="investments-interest-views">
        {selector}
        {chips}
      </div>
      <p className="investments-grid__muted">{t(view === "real" ? "interestHelpReal" : view === "previsto" ? "interestHelpExpected" : "interestHelpDiff")}</p>
      {data.rows.length === 0 ? (
        <p>{t("empty")}</p>
      ) : (
        <Table density="compact" scrollLabel={t("scrollInterest")}>
          <thead>
            <tr>
              <th scope="col">{t("account")}</th>
              {months.map((month) => (
                <th key={month} scope="col" data-align="end">
                  {month.slice(0, 3)}
                </th>
              ))}
              <th scope="col" data-align="end">
                {t("yearColumn")}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <span className="investments-grid__name">
                    <AccountIcon name={row.name} bankIcon={row.bankIcon} glyph={row.glyph} />
                    <span>
                      {row.name} <span className="investments-grid__muted">{CURRENCY_SYMBOL[row.currency]}</span>
                      <small className="investment-interest__rate">{row.expectedRate === null ? t("noRate") : t("rateYear", { rate: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(row.expectedRate) })}</small>
                    </span>
                  </span>
                </th>
                {row.cells.map((c, i) => (
                  <td key={months[i]} data-align="end">
                    {cell(c, `${row.name}, ${months[i]}`)}
                  </td>
                ))}
                <td data-align="end" className="investment-interest__year">
                  <Figure cell={row.year} view={view} unit={unit} locale={locale} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {data.totals.map(({ currency, cells, year: total }) => (
              <tr key={currency}>
                <th scope="row">
                  {t("total")} {CURRENCY_SYMBOL[currency]}
                </th>
                {cells.map((c, i) => (
                  <td key={months[i]} data-align="end">
                    <Figure cell={c} view={view} unit={unit} locale={locale} />
                  </td>
                ))}
                <td data-align="end" className="investment-interest__year">
                  <Figure cell={total} view={view} unit={unit} locale={locale} />
                </td>
              </tr>
            ))}
          </tfoot>
        </Table>
      )}
    </div>
  );
}
