import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";
import { Card } from "tintora";
import type { Locale } from "@/i18n/locales";
import { type MonthAnalysis, type Pace, PACE_FROM_DAY } from "@/lib/domain/analysis";
import { MONTH_KEYS, type MonthKey } from "@/lib/domain/reference-month";
import { formatEuro, monthInText, monthLabel } from "@/lib/format";
import { BudgetBar } from "./budget-bar";
import { DiffTag } from "./diff-tag";
import { PaceTag } from "./pace-tag";
import { SectionHeader } from "./section-header";
import "./month-detail.scss";

type Props = {
  month: MonthKey;
  year: number;
  colors: Record<string, string>; // by group name (groupColors)
} & (
  | { pace: Pace; day: number } // the month in progress
  | { analysis: MonthAnalysis; future: boolean } // a finished month, or one that has not started
);

/**
 * One month, subcategory by subcategory. In progress: spent so far against its plan (black tick) and against where an even
 * pace would be today (orange tick); spending is not even (groceries are weekly), so "ahead" is a hint, not a verdict.
 * Finished: how each one ended, the biggest overspend first. Not started: the planned amounts only.
 */
export function MonthDetail(props: Props) {
  const { month, year, colors } = props;
  const t = useTranslations("analysis");
  const legend = useTranslations("dashboard.categories");
  const locale = useLocale() as Locale;
  const titleId = useId();
  const money = (cents: number) => formatEuro(cents, locale);
  const of = (actual: number, planned: number) => t("detail.of", { actual: money(actual), planned: money(planned) });

  const pace = "pace" in props ? props.pace : null;
  const analysis = "analysis" in props ? props.analysis : null;
  const future = "future" in props && props.future;
  const rows = "pace" in props ? props.pace.rows : future ? props.analysis.rows.filter((r) => r.previstoCents !== 0).sort((a, b) => b.previstoCents - a.previstoCents) : props.analysis.rows;

  const title =
    "pace" in props
      ? t("detail.titleCurrent", { month: monthLabel(month, locale), day: props.day, days: new Date(year, MONTH_KEYS.indexOf(month) + 1, 0).getDate() })
      : t("detail.titleClosed", { month: monthLabel(month, locale), year: String(year) });
  const description = pace
    ? pace.elapsed === null
      ? t("detail.early", { day: PACE_FROM_DAY })
      : t("detail.descCurrent")
    : future
      ? t("detail.future", { month: monthLabel(month, locale) })
      : t("detail.descClosed");

  return (
    <section className={future ? "month-detail month-detail--future" : "month-detail"} aria-labelledby={titleId}>
      <div data-tour="analysis-pace">
        <SectionHeader id={titleId} title={title} description={description} />
      </div>
      <Card className="section-card month-detail__card">
        {rows.length === 0 ? (
          <p className="month-detail__note">{pace ? t("paceEmpty") : t("barsEmpty", { month: t("monthOfYear", { month: monthInText(month, locale), year: String(year) }) })}</p>
        ) : (
          <>
            <div role="table" aria-labelledby={titleId}>
              <div role="row" className="month-detail__row month-detail__row--head">
                <span role="columnheader">{t("detail.colSub")}</span>
                {future ? (
                  <span role="columnheader" className="month-detail__amount">
                    {t("planned")}
                  </span>
                ) : (
                  <>
                    <span role="columnheader">{t("detail.colBar")}</span>
                    <span role="columnheader">{t("detail.colAmount")}</span>
                    <span role="columnheader">{pace ? t("detail.colStatus") : t("detail.colDiff")}</span>
                  </>
                )}
              </div>
              {rows.map((r) => (
                <div role="row" key={r.categoryId} className="month-detail__row">
                  <span role="rowheader" className="month-detail__name">
                    <span className="month-detail__dot" style={{ background: colors[r.group] }} />
                    {r.subgroup}
                  </span>
                  {future ? (
                    <span role="cell" className="month-detail__amount">
                      {money(r.previstoCents)}
                    </span>
                  ) : (
                    <>
                      <span role="cell" className="month-detail__bar">
                        <BudgetBar
                          spentCents={r.realCents}
                          plannedCents={r.previstoCents}
                          scaleCents={Math.max(r.realCents, r.previstoCents)}
                          todayShare={"status" in r && !["fixed", "paid", "unpaid"].includes(r.status) ? (pace?.elapsed ?? undefined) : undefined}
                          size="row"
                        />
                      </span>
                      <span role="cell" className="month-detail__amount">
                        {of(r.realCents, r.previstoCents)}
                      </span>
                      <span role="cell" className="month-detail__status">
                        {"status" in r ? <PaceTag status={r.status} /> : r.creditPending ? <PaceTag status="credit" /> : <DiffTag cents={r.varianceCents} />}
                      </span>
                    </>
                  )}
                </div>
              ))}
              {analysis && (
                <div role="row" className="month-detail__row month-detail__row--total">
                  <span role="rowheader" className="month-detail__name">
                    {t("months.total")}
                  </span>
                  {future ? (
                    <span role="cell" className="month-detail__amount">
                      {money(analysis.total.previstoCents)}
                    </span>
                  ) : (
                    <>
                      <span role="cell" className="month-detail__bar" />
                      <span role="cell" className="month-detail__amount">
                        {of(analysis.total.realCents, analysis.total.previstoCents)}
                      </span>
                      <span role="cell" className="month-detail__status">
                        <DiffTag cents={analysis.total.varianceCents} />
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>
            {!future && (
              <ul className="month-detail__legend" aria-hidden="true">
                <li>{legend("legendSpent")}</li>
                <li data-key="planned">{legend("legendPlanned")}</li>
                {pace && pace.elapsed !== null && <li data-key="today">{t("detail.legendPace")}</li>}
              </ul>
            )}
          </>
        )}
      </Card>
    </section>
  );
}
