"use client";

import { useLocale, useTranslations } from "next-intl";
import { Fragment, useState } from "react";
import { Alert, Card } from "tintora";
import type { Locale } from "@/i18n/locales";
import { isIncome } from "@/lib/domain/category-totals";
import type { MonthKey } from "@/lib/domain/reference-month";
import type { CategoryVariance } from "@/lib/domain/variance";
import { formatEuro, monthLabel } from "@/lib/format";
import { BudgetBar } from "./budget-bar";
import { DiffTag } from "./diff-tag";
import { MonthEmptyAlert } from "./month-empty-alert";
import "./category-list.scss";

interface Props {
  variance: CategoryVariance | null; // null: the month has no transactions
  month: MonthKey;
  colors: Record<string, string>; // by group name (groupColors)
}

/**
 * What each expense group cost against its plan, biggest first, each opening to its subcategories. Groups over plan
 * start open; the page keys this by month, so another month starts from its own default.
 */
export function CategoryList({ variance, month, colors }: Props) {
  const t = useTranslations("dashboard");
  const locale = useLocale() as Locale;
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const groups = (variance?.groups ?? []).filter((g) => !isIncome(g)).sort((a, b) => b.realCents - a.realCents);
  const scaleCents = Math.max(0, ...groups.flatMap((g) => [g.realCents, g.previstoCents]));

  return (
    <Card as="section" className="section-card category-list" aria-labelledby="category-title">
      <header className="category-list__header">
        <div>
          <h2 id="category-title" className="section-card__title">
            {t("byCategory")}
          </h2>
          <p className="category-list__caption">{t("categories.description", { month: monthLabel(month, locale) })}</p>
        </div>
        <ul className="category-list__legend" aria-hidden="true">
          <li data-key="spent">{t("categories.legendSpent")}</li>
          <li data-key="planned">{t("categories.legendPlanned")}</li>
          <li data-key="over">{t("categories.legendOver")}</li>
        </ul>
      </header>
      {!variance ? (
        <MonthEmptyAlert month={month} />
      ) : groups.length === 0 ? (
        <Alert status="info">{t("spendingEmpty")}</Alert>
      ) : (
        <>
          <div role="table" aria-labelledby="category-title">
            <div role="row" className="category-list__row category-list__row--head">
              <span role="columnheader">{t("category")}</span>
              <span role="columnheader" className="category-list__bar">
                {t("categories.colBar")}
              </span>
              <span role="columnheader">{t("categories.colSpent")}</span>
              <span role="columnheader">{t("categories.colDiff")}</span>
            </div>
            {groups.map((g) => {
              const open = toggled[g.group] ?? g.realCents > g.previstoCents;
              const scale = Math.max(g.realCents, g.previstoCents);
              const name = (
                <>
                  <span className="category-list__dot" style={{ background: colors[g.group] }} />
                  {g.group}
                </>
              );
              return (
                <Fragment key={g.group}>
                  <div role="row" className="category-list__row">
                    <span role="rowheader" className="category-list__name">
                      {g.subgroups.length > 0 ? (
                        <button type="button" className="category-list__toggle" aria-expanded={open} aria-label={t("categories.toggle", { group: g.group })} onClick={() => setToggled({ ...toggled, [g.group]: !open })}>
                          <svg className="category-list__chevron" viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
                            <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                          {name}
                        </button>
                      ) : (
                        name
                      )}
                    </span>
                    <span role="cell" className="category-list__bar">
                      <BudgetBar spentCents={g.realCents} plannedCents={g.previstoCents} scaleCents={scaleCents} size="row" />
                    </span>
                    <span role="cell">{formatEuro(g.realCents, locale)}</span>
                    <span role="cell">
                      <DiffTag cents={g.varianceCents} />
                    </span>
                  </div>
                  {open &&
                    [...g.subgroups]
                      .sort((a, b) => b.realCents - a.realCents)
                      .map((sub) => (
                        <div role="row" key={sub.subgroup} className="category-list__row category-list__row--sub">
                          <span role="rowheader" className="category-list__name category-list__name--sub">
                            {sub.subgroup}
                          </span>
                          <span role="cell" className="category-list__bar">
                            <BudgetBar spentCents={sub.realCents} plannedCents={sub.previstoCents} scaleCents={scale} size="sub" />
                          </span>
                          <span role="cell">{formatEuro(sub.realCents, locale)}</span>
                          <span role="cell">
                            <DiffTag cents={sub.varianceCents} />
                          </span>
                        </div>
                      ))}
                </Fragment>
              );
            })}
            <div role="row" className="category-list__row category-list__row--total">
              <span role="rowheader">{t("monthTotal")}</span>
              <span role="cell" className="category-list__bar category-list__caption">
                {t("hero.plan", { amount: formatEuro(variance.total.previstoCents, locale) })}
              </span>
              <span role="cell">{formatEuro(variance.total.realCents, locale)}</span>
              <span role="cell">
                <DiffTag cents={variance.total.varianceCents} />
              </span>
            </div>
          </div>
          <p className="category-list__caption">{t("categories.footnote")}</p>
        </>
      )}
    </Card>
  );
}
