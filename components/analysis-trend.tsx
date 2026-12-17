"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Card, Switch, Tag } from "tintora";
import type { Locale } from "@/i18n/locales";
import type { MonthLow, RunningTotal } from "@/lib/domain/analysis";
import { MONTH_KEYS } from "@/lib/domain/reference-month";
import { formatEuro, formatEuroWhole, formatVariance, monthAbbr, monthInText, monthLabel } from "@/lib/format";
import { OverBudgetTag } from "./over-budget-tag";
import { SectionHeader } from "./section-header";
import "./analysis-trend.scss";

// The plot: W stretches with the card, H is in real pixels. PAD keeps a band above and below the data for the captions.
const W = 1000;
const H = 260;
const PAD = 44;

/** A round number at or above `x`: 1, 2, 2.5, 3 or 5 times a power of ten. */
function niceStep(x: number): number {
  const power = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 2.5, 3, 5, 10].find((k) => k * power >= x)! * power;
}

const xOf = (i: number) => ((i + 0.5) / 12) * W;
interface Props {
  total: RunningTotal;
  worst: MonthLow | null;
  lowest: MonthLow | null;
  year: number;
}

/**
 * "The year so far": the running sum of Previsto − Real over the closed months, above zero within plan and below it
 * over. The dashed tail carries the last three months' average to December (a switch hides it). The sentence and the
 * labels say in words what the shading shows.
 */
export function AnalysisTrend({ total, worst, lowest, year }: Props) {
  const t = useTranslations("analysis");
  const locale = useLocale() as Locale;
  const id = useId();
  const [showProjection, setShowProjection] = useState(true);
  const { through, cumulative, projection } = total;
  const titleId = `${id}-title`;

  if (through === 0) {
    return (
      <section className="analysis-trend" aria-labelledby={titleId}>
        <SectionHeader id={titleId} title={t("soFar.title")} />
        <Card className="section-card analysis-trend__card">
          <p className="analysis-trend__caption">{t("noClosed", { year: String(year) })}</p>
        </Card>
      </section>
    );
  }

  const money = (cents: number) => formatEuro(Math.abs(cents), locale);
  const last = cumulative[through - 1];
  const shown = showProjection ? projection : null;
  const step = niceStep(Math.max(...[...cumulative, shown ?? 0].map(Math.abs), 10000) / 2);
  const ticks = [2, 1, 0, -1, -2].map((n) => n * step);
  const yOf = (cents: number) => PAD + ((2 * step - cents) / (4 * step)) * (H - 2 * PAD);
  const zero = yOf(0);
  const line = cumulative.map((v, i) => `${i ? "L" : "M"}${xOf(i)} ${yOf(v)}`).join(" ");
  const area = `M${xOf(0)} ${zero} ${cumulative.map((v, i) => `L${xOf(i)} ${yOf(v)}`).join(" ")} L${xOf(through - 1)} ${zero} Z`;
  const sentence = [
    worst && t("soFar.worst", { month: monthLabel(MONTH_KEYS[worst.index], locale), amount: money(worst.cents) }),
    shown !== null && t(shown < 0 ? "soFar.projOver" : "soFar.projWithin", { amount: money(shown) }),
  ].filter(Boolean).join(" ");
  const lastMonth = monthInText(MONTH_KEYS[through - 1], locale);
  const chartLabel = [
    t("trendLabel", { month: lastMonth, total: formatVariance(last, locale) }),
    lowest && t("soFar.lowestSentence", { month: monthInText(MONTH_KEYS[lowest.index], locale), amount: money(lowest.cents) }),
    shown !== null && t("trendLabelProjection", { total: formatVariance(shown, locale) }),
  ].filter(Boolean).join(" ");

  return (
    <section className="analysis-trend" aria-labelledby={titleId}>
      <SectionHeader id={titleId} title={t("soFar.title")} description={t("soFar.description", { from: monthInText(MONTH_KEYS[0], locale), to: lastMonth })} />
      <Card className="section-card analysis-trend__card">
        <div className="analysis-trend__lead">
          <div>
            <p className="analysis-trend__caption">{t("soFar.total")}</p>
            <p className="analysis-trend__total">{formatVariance(last, locale)}</p>
            {last < 0 ? <OverBudgetTag>{t("soFar.over")}</OverBudgetTag> : <Tag variant="success" size="large">{t("soFar.within")}</Tag>}
            {sentence && <p className="analysis-trend__sentence">{sentence}</p>}
          </div>
          {projection !== null && (
            <div className="analysis-trend__switch">
              <Switch aria-label={t("soFar.switch")} checked={showProjection} onCheckedChange={setShowProjection} />
              <span aria-hidden="true">{t("soFar.switch")}</span>
            </div>
          )}
        </div>

        <div className="analysis-trend__scroll" role="group" aria-label={t("soFar.title")} tabIndex={0}>
          <div className="analysis-trend__chart">
            <div className="analysis-trend__axis" aria-hidden="true">
              {ticks.map((tick) => (
                <span key={tick} style={{ top: yOf(tick) }}>
                  {tick > 0 ? "+" : tick < 0 ? "−" : ""}
                  {formatEuroWhole(Math.abs(tick), locale)}
                </span>
              ))}
            </div>
            <div className="analysis-trend__plot">
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={chartLabel}>
                <clipPath id={`${id}-above`}>
                  <rect x="0" y="0" width={W} height={zero} />
                </clipPath>
                <clipPath id={`${id}-below`}>
                  <rect x="0" y={zero} width={W} height={H - zero} />
                </clipPath>
                {ticks.map((tick) => (
                  <line key={tick} x1="0" x2={W} y1={yOf(tick)} y2={yOf(tick)} className="analysis-trend__grid" data-zero={tick === 0 || undefined} />
                ))}
                <path d={area} className="analysis-trend__fill" data-tone="under" clipPath={`url(#${id}-above)`} />
                <path d={area} className="analysis-trend__fill" data-tone="over" clipPath={`url(#${id}-below)`} />
                {shown !== null && <path d={`M${xOf(through - 1)} ${yOf(last)} L${xOf(11)} ${yOf(shown)}`} className="analysis-trend__projection" />}
                <path d={line} className="analysis-trend__line" />
              </svg>
              {cumulative.map((v, i) => (
                <span key={i} aria-hidden="true" className="analysis-trend__dot" data-lowest={i === lowest?.index || undefined} style={{ left: `${xOf(i) / 10}%`, top: yOf(v) }} />
              ))}
              {shown !== null && <span aria-hidden="true" className="analysis-trend__dot" data-projection style={{ left: `${xOf(11) / 10}%`, top: yOf(shown) }} />}
              <p className="analysis-trend__zone" data-tone="under">{t("soFar.capWithin")}</p>
              <p className="analysis-trend__zone" data-tone="over">{t("soFar.capOver")}</p>
              {lowest && (
                // Below the lowest point there is never a line. Shifted by its own share of the width, so it stays inside the plot at both ends.
                <p className="analysis-trend__label" style={{ left: `${xOf(lowest.index) / 10}%`, top: yOf(lowest.cents) + 10, translate: `${-xOf(lowest.index) / 10}% 0` }}>
                  {t("soFar.lowest", { month: monthLabel(MONTH_KEYS[lowest.index], locale), amount: money(lowest.cents) })}
                </p>
              )}
              {shown !== null && (
                // In the band on its side of zero, where no line reaches.
                <p className="analysis-trend__label" style={shown < 0 ? { right: 0, bottom: 2 } : { right: 0, top: 2 }}>
                  {t(shown < 0 ? "soFar.projLabelOver" : "soFar.projLabelWithin", { amount: money(shown) })}
                </p>
              )}
            </div>
            <div className="analysis-trend__months" aria-hidden="true">
              {MONTH_KEYS.map((m) => (
                <span key={m}>{monthAbbr(m, locale)}</span>
              ))}
            </div>
          </div>
        </div>
      </Card>
    </section>
  );
}
