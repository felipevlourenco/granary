"use client";

import { MonthLock } from "./month-lock";

import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";
import { useTransition } from "react";
import { Alert, Spinner, Table, Tag, TextField } from "tintora";
import { type InvestmentState, saveBalance } from "@/app/investimentos/actions";
import type { Locale } from "@/i18n/locales";
import type { InvestmentCell, InvestmentYear } from "@/lib/domain/investment-totals";
import { CURRENCY_SYMBOL } from "@/lib/currency";
import { AccountIcon } from "./account-icon";
import { MONTH_KEYS } from "@/lib/domain/reference-month";
import { formatAmountInput, formatPercent, formatSigned, monthLabel } from "@/lib/format";
import "./investment-grid.scss";

type Row = InvestmentYear["rows"][number];

/** One asset's month: click or Enter edits; Enter or leaving saves, Escape puts it back, empty removes the value. */
function ValueCell({ row, index, year, month, locked, onResult }: { locked: boolean; row: Row; index: number; year: number; month: string; onResult: (state: InvestmentState) => void }) {
  const t = useTranslations("investments");
  const locale = useLocale() as Locale;
  const cell = row.cells[index];
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, startTransition] = useTransition();
  const finished = useRef(false); // Enter, then the blur it causes: act once
  const shown = cell.cents === null ? "—" : formatAmountInput(cell.cents, locale);
  const label = t("cell", { asset: row.name, month });
  if (cell.closed) return <span className="investments-grid__muted">—</span>;
  if (locked) return <span title={t("monthClosed")}>{shown}</span>;
  // A carried value is not stored: the field starts empty, so leaving it saves nothing.
  const initial = cell.cents === null || cell.from ? "" : shown;

  if (editing) {
    const close = (value?: string) => {
      if (finished.current) return;
      finished.current = true;
      setEditing(false);
      if (value === undefined || value === initial) return;
      setTyped(value);
      startTransition(async () => onResult(await saveBalance(row.id, year, index + 1, value)));
    };
    return (
      <div className="investments-grid__editor">
        <TextField
          label={label}
          inputMode="decimal"
          autoComplete="off"
          defaultValue={initial}
          size="medium"
          autoFocus
          onBlur={(event) => close(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") close(event.currentTarget.value);
            if (event.key === "Escape") close();
          }}
        />
      </div>
    );
  }
  return (
    <button type="button" className="investments-grid__value" data-carried={(!pending && !!cell.from) || undefined} aria-busy={pending || undefined} onClick={() => {
      finished.current = false;
      setEditing(true);
    }}>
      <span className="visually-hidden">{label}: </span>
      <span className="investments-grid__value-text">{pending ? typed || "—" : shown}</span>
      {!pending && cell.from && <span className="visually-hidden">, {t("carried")}</span>}
      {pending && <Spinner size="small" color="current" aria-label={t("saving")} />}
    </button>
  );
}

export type Measure = "valor" | "aportes" | "rendimento" | "percent";

/** A read-only measure of one month: a dash when there is none; green and red for a gain and a loss, grey for an estimate. */
function MeasureCell({ cell, measure, locale }: { cell: InvestmentCell; measure: Exclude<Measure, "valor">; locale: Locale }) {
  const amount = measure === "aportes" ? cell.aportes : measure === "rendimento" ? cell.rendimento : cell.percent;
  if (cell.closed || amount === undefined) return <span className="investments-grid__muted">{"\u2014"}</span>;
  const text = measure === "percent" ? formatPercent(amount, locale) : formatSigned(amount, locale);
  const tone = measure === "aportes" || cell.from || amount === 0 ? undefined : amount > 0 ? "gain" : "loss";
  return (
    <span className="investments-grid__measure" data-tone={tone} data-carried={(measure !== "aportes" && !!cell.from) || undefined}>
      {text}
    </span>
  );
}

export function InvestmentGrid({ year, data, selector, measure, chips, closedMonths }: { closedMonths: number[]; year: number; data: InvestmentYear; selector: ReactNode; measure: Measure; chips: ReactNode }) {
  const t = useTranslations("investments");
  const close = useTranslations("monthClose");
  const locale = useLocale() as Locale;
  const [error, setError] = useState<string>();
  const onResult = (state: InvestmentState) => setError(state.ok ? undefined : state.error);
  const months = MONTH_KEYS.map((key) => monthLabel(key, locale));
  const total = (cell: InvestmentCell) => (cell.cents === null ? "\u2014" : formatAmountInput(cell.cents, locale));

  return (
    <div className="investments-grid">
      <div className="investments-grid__controls" data-tour="investments-measures">
        {selector}
        {chips}
      </div>
      <p className="investments-grid__muted">{t(measure === "valor" ? "help" : measure === "aportes" ? "helpAportes" : measure === "rendimento" ? "helpRendimento" : "helpPercent")}</p>
      {error && <Alert status="error">{error}</Alert>}

      {data.rows.length === 0 ? (
        <p>{t("empty")}</p>
      ) : (
        <Table density="compact" scrollLabel={t("scroll")}>
          <thead>
            <tr>
              <th scope="col">{t("account")}</th>
              {months.map((month, i) => (
                <th key={month} scope="col" data-align="end">
                  {month.slice(0, 3)}
                  {closedMonths.includes(i + 1) && <> <MonthLock label={close("closed")} /></>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <span className="investments-grid__name">
                    <AccountIcon name={row.name} bankIcon={row.bankIcon} glyph={row.glyph} />
                    <span>
                      {row.name} <span className="investments-grid__muted">{CURRENCY_SYMBOL[row.currency]}</span> {row.archived && <Tag size="small">{t("archivedTag")}</Tag>}
                    </span>
                  </span>
                </th>
                {months.map((month, i) => (
                  <td key={month} data-align="end">
                    {measure === "valor" ? <ValueCell locked={closedMonths.includes(i + 1)} row={row} index={i} year={year} month={month} onResult={onResult} /> : <MeasureCell cell={row.cells[i]} measure={measure} locale={locale} />}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {measure !== "percent" && (
            <tfoot>
              {data.totals.map(({ currency, cells }) => (
                <tr key={currency}>
                  <th scope="row">{t("total")} {CURRENCY_SYMBOL[currency]}</th>
                  {cells.map((cell, i) => (
                    <td key={months[i]} data-align="end" data-carried={(measure !== "aportes" && !!cell.from) || undefined}>
                      {measure === "valor" ? total(cell) : <MeasureCell cell={cell} measure={measure} locale={locale} />}
                    </td>
                  ))}
                </tr>
              ))}
            </tfoot>
          )}
        </Table>
      )}
    </div>
  );
}
