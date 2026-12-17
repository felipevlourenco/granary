import { useLocale, useTranslations } from "next-intl";
import { Card } from "tintora";
import type { Locale } from "@/i18n/locales";
import type { MonthSummary } from "@/lib/domain/month-summary";
import type { MonthKey } from "@/lib/domain/reference-month";
import { formatEuro, formatVariance, monthAbbr, monthInText } from "@/lib/format";
import { BudgetBar, barSegments } from "./budget-bar";
import { MonthEmptyAlert } from "./month-empty-alert";
import "./month-hero.scss";

interface Props {
  summary: MonthSummary | null; // null: the month has no transactions
  month: MonthKey;
  today: number; // day of the month, read only when the month is the current one
}

/** How much of the month's plan is spent, and whether that is fine. */
export function MonthHero({ summary, month, today }: Props) {
  const t = useTranslations("dashboard.hero");
  const locale = useLocale() as Locale;
  const money = (cents: number) => formatEuro(cents, locale);
  const monthText = monthInText(month, locale);
  const title = (
    <h2 id="month-hero-title" className="month-hero__caption">
      {t("spentIn", { month: monthText })}
    </h2>
  );

  if (!summary) {
    return (
      <Card as="section" className="section-card month-hero month-hero--empty" aria-labelledby="month-hero-title">
        {title}
        <MonthEmptyAlert month={month} />
      </Card>
    );
  }

  const { spentCents, plannedCents, incomeCents, balanceCents, remainingCents, phase, plannedToDateCents, daysLeft, verdict } = summary;
  const hasPlan = verdict !== "noPlan";
  const scaleCents = Math.max(spentCents, plannedCents);
  const todayShare = hasPlan && phase === "current" ? plannedToDateCents / plannedCents : undefined;
  const todayAt = barSegments(spentCents, plannedCents, scaleCents, todayShare).today;
  const over = remainingCents < 0;

  return (
    <Card as="section" className="section-card month-hero" aria-labelledby="month-hero-title">
      <div className="month-hero__lead">
        <div>
          {title}
          <p className="month-hero__spent">{money(spentCents)}</p>
          {hasPlan && <p className="month-hero__caption">{t("ofPlanned", { planned: money(plannedCents) })}</p>}
        </div>
        <p className="month-hero__verdict" data-verdict={verdict}>
          {t(`verdict.${verdict}`)}
        </p>
      </div>
      <div className="month-hero__detail">
        {hasPlan ? (
          <div>
            {todayAt !== null && (
              // Its own % point sits on the tick's, so it stays inside the card at both ends.
              <p className="month-hero__today" style={{ marginLeft: `${todayAt}%`, translate: `${-todayAt}% 0` }}>
                <strong>{t("today", { date: `${today} ${monthAbbr(month, locale)}` })}</strong> {t("plannedToDate", { amount: money(plannedToDateCents) })}
              </p>
            )}
            <BudgetBar
              spentCents={spentCents}
              plannedCents={plannedCents}
              scaleCents={scaleCents}
              todayShare={todayShare}
              size="hero"
              label={t("barLabel", { percent: new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(spentCents / plannedCents), month: monthText })}
            />
            <p className="month-hero__ends month-hero__caption">
              <span>{money(0)}</span>
              <span>{t("plan", { amount: money(plannedCents) })}</span>
            </p>
          </div>
        ) : null}
        <dl className="month-hero__stats">
          <div>
            <dt>{t("income", { month: monthText })}</dt>
            <dd>{money(incomeCents)}</dd>
          </div>
          <div>
            <dt>{t(phase === "current" ? "balanceSoFar" : "balance")}</dt>
            <dd data-tone={balanceCents < 0 ? "over" : "under"}>{formatVariance(balanceCents, locale)}</dd>
          </div>
          {hasPlan && (
            <div>
              <dt>{t(over ? "overBy" : "remaining")}</dt>
              <dd>{money(Math.abs(remainingCents))}</dd>
              {phase === "current" && !over && <dd className="month-hero__note">{t("daysLeft", { count: Math.max(daysLeft, 1) })}</dd>}
            </div>
          )}
        </dl>
      </div>
    </Card>
  );
}
