"use client";

import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type CSSProperties, useId, useOptimistic, useRef } from "react";
import { Card } from "tintora";
import type { Locale } from "@/i18n/locales";
import type { HeatmapCell, HeatmapRow } from "@/lib/domain/analysis";
import { MONTH_KEYS, type MonthKey } from "@/lib/domain/reference-month";
import { formatEuro, formatVariance, monthAbbr, monthInText } from "@/lib/format";
import { SectionHeader } from "./section-header";
import { useQueryTransition } from "./use-query-transition";
import "./analysis-heatmap.scss";

/** Green under plan, neutral within 3%, red over. The middle reds are skipped: neither text colour reads on them. */
function shade(cell: HeatmapCell) {
  const over = cell.overPercent ?? (cell.realCents > 0 ? 100 : 0); // spent with nothing planned: the strongest
  if (Math.abs(over) <= 3) return { "data-heat": "neutral" };

  const intensity = Math.min(1, (Math.abs(over) - 3) / 57);
  const strong = over > 0 && intensity >= 0.55;
  const strength = over < 0 ? 16 + 69 * intensity : strong ? 82 + 13 * ((intensity - 0.55) / 0.45) : 16 + 49 * (intensity / 0.55);
  return { "data-heat": over < 0 ? "under" : strong ? "strong" : "over", style: { "--heatmap-strength": `${strength}%` } as CSSProperties };
}

interface Props {
  rows: HeatmapRow[]; // one per group (groupHeatmap)
  total: HeatmapRow | null;
  colors: Record<string, string>; // by group name (groupColors)
  year: number;
  month: MonthKey; // the one the page's detail shows
}

/**
 * "Month by month": the group × month grid, each cell how far the spending went past its plan, in %. A red row is a plan
 * that is wrong; a red column a bad month. A month's header picks it for the detail below (`?month=`).
 */
export function AnalysisHeatmap({ rows, total, colors, year, month }: Props) {
  const t = useTranslations("analysis");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const pathname = usePathname();
  const titleId = useId();
  const control = useRef<HTMLDivElement>(null);
  const startTransition = useQueryTransition(control);
  const [selected, setSelected] = useOptimistic(month);
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0, signDisplay: "exceptZero" });

  const select = (key: MonthKey) =>
    startTransition(() => {
      setSelected(key);
      router.push(`${pathname}?${new URLSearchParams({ year: String(year), month: key })}`, { scroll: false });
    });

  function row({ group, cells }: HeatmapRow, name: string, isTotal = false) {
    return (
      <tr key={name} data-total={isTotal || undefined}>
        <th scope="row" style={isTotal ? undefined : ({ "--group": colors[group] } as CSSProperties)}>
          {name}
        </th>
        {cells.map((cell, i) => {
          if (!cell) {
            return (
              <td key={MONTH_KEYS[i]} className="analysis-heatmap__cell" data-heat="open">
                —
              </td>
            );
          }
          const value = cell.overPercent !== null ? percent.format(cell.overPercent / 100) : cell.realCents > 0 ? t("noPlanShort") : percent.format(0);
          return (
            <td key={MONTH_KEYS[i]} className="analysis-heatmap__cell" {...shade(cell)}>
              <span aria-hidden="true">{value}</span>
              <span className="visually-hidden">
                {t("heatCell", {
                  category: name,
                  month: monthInText(MONTH_KEYS[i], locale),
                  actual: formatEuro(cell.realCents, locale),
                  planned: formatEuro(cell.previstoCents, locale),
                  variance: formatVariance(cell.varianceCents, locale),
                })}
                {` (${value})`}
              </span>
            </td>
          );
        })}
      </tr>
    );
  }

  return (
    <section className="analysis-heatmap" aria-labelledby={titleId} data-tour="analysis-heatmap">
      <SectionHeader id={titleId} title={t("months.title")} description={t("months.description")} />
      <Card className="section-card analysis-heatmap__card">
        <div ref={control} className="analysis-heatmap__scroll">
          <table className="analysis-heatmap__table" aria-labelledby={titleId}>
            <thead>
              <tr>
                <th scope="col">
                  <span className="visually-hidden">{t("category")}</span>
                </th>
                {MONTH_KEYS.map((m) => (
                  <th key={m} scope="col">
                    <button type="button" className="analysis-heatmap__month" aria-pressed={m === selected} aria-label={t("months.select", { month: monthInText(m, locale) })} onClick={() => select(m)}>
                      {monthAbbr(m, locale)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => row(r, r.group))}
              {total && row(total, t("months.total"), true)}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <p className="analysis-heatmap__note">{t("heatEmpty")}</p>}
        <div className="analysis-heatmap__legend">
          <p className="analysis-heatmap__scale">
            {t("months.less")}
            <span aria-hidden="true" />
            {t("months.more")}
          </p>
          <p className="analysis-heatmap__note">{t("months.formula")}</p>
        </div>
      </Card>
    </section>
  );
}
