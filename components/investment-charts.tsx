"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, LineChart, Pie, PieChart, XAxis, YAxis } from "recharts";
import type { Locale } from "@/i18n/locales";
import { type Currency, CURRENCY_SYMBOL } from "@/lib/currency";
import type { ChartData } from "@/lib/domain/investment-charts";
import { MONTH_KEYS } from "@/lib/domain/reference-month";
import { formatEuro, formatMoney, monthLabel } from "@/lib/format";
import "./investment-charts.css";

// The chart tokens, in light and dark, one per account; Total is the ink.
const COLORS = ["var(--tintora-color-sleep)", "var(--tintora-color-accent-deep)", "var(--tintora-color-steps)", "var(--tintora-color-heart)", "var(--tintora-color-planned)", "var(--tintora-chart-axis)"];
const INK = "var(--tintora-color-ink)";
const TICK = { fill: "var(--tintora-chart-axis)", fontSize: 12 };

interface Props {
  data: ChartData;
  totals: { byCurrency: { currency: Currency; cents: number }[]; equivalent: { cents: number; missing: Currency[] } };
  range: ReactNode; // the 12 months / all switch
}

/** The Resumo tab: the totals, and the four charts that compare the accounts (T132). */
export function InvestmentOverview({ data, totals, range }: Props) {
  const t = useTranslations("investments");
  const locale = useLocale() as Locale;
  const compact = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", notation: "compact", maximumFractionDigits: 1 });
  const axis = (cents: number) => compact.format(cents / 100);
  const crossesYears = new Set(data.months.map((m) => m.slice(0, 4))).size > 1;
  const label = (m: string) => `${monthLabel(MONTH_KEYS[Number(m.slice(5)) - 1], locale).slice(0, 3)}${crossesYears ? ` ${m.slice(2, 4)}` : ""}`;
  const rows = data.months.map((m, i) => ({ month: label(m), i }));
  const name = (id: number | "others", fallback: string) => (id === "others" ? t("others") : fallback);
  const foreign = totals.byCurrency.some((c) => c.currency !== "EUR");

  /** "Name: from first to last (Jan to Dez), high X in Y, low Z in W": what the chart shows, in words. */
  const spoken = (title: string, values: (number | null)[]) => {
    const points = values.flatMap((v, i) => (v === null ? [] : [{ v, month: rows[i].month }]));
    if (points.length === 0) return title;
    const high = points.reduce((a, b) => (b.v > a.v ? b : a));
    const low = points.reduce((a, b) => (b.v < a.v ? b : a));
    return t("chartSummary", { title, first: formatEuro(points[0].v, locale), firstMonth: points[0].month, last: formatEuro(points.at(-1)!.v, locale), lastMonth: points.at(-1)!.month, high: formatEuro(high.v, locale), highMonth: high.month, low: formatEuro(low.v, locale), lowMonth: low.month });
  };

  // Total over time: each line is solid where typed and dashed where it is an estimate.
  const solid = (values: (number | null)[], est: boolean[]) => values.map((v, i) => (est[i] ? null : v));
  const dashed = (values: (number | null)[], est: boolean[]) => values.map((v, i) => (est[i] || est[i + 1] ? v : null));
  const totalData = rows.map((r) => ({
    month: r.month,
    total: solid(data.total, data.totalEstimated)[r.i],
    totalDashed: dashed(data.total, data.totalEstimated)[r.i],
    ...Object.fromEntries(data.lines.flatMap((l) => [[`a${l.id}`, solid(l.values, l.estimated)[r.i]], [`a${l.id}d`, dashed(l.values, l.estimated)[r.i]]])),
  }));
  const worthData = rows.map((r) => {
    const put = data.putIn[r.i];
    const worth = data.total[r.i];
    return { month: r.month, putIn: put, worth, gap: put === null || worth === null ? null : [Math.min(put, worth), Math.max(put, worth)] };
  });
  const flowData = rows.map((r) => ({ month: r.month, aportes: data.flows[r.i].aportes, rendimento: data.flows[r.i].rendimento }));

  return (
    <div className="investment-charts">
      <div className="investment-charts__totals" data-tour="investments-summary">
        <ul className="investment-charts__sums">
          {totals.byCurrency.map(({ currency, cents }) => (
            <li key={currency}>
              {formatMoney(cents, currency, locale)}
            </li>
          ))}
        </ul>
        {foreign && (
          <p className="investment-charts__equivalent">
            {totals.equivalent.missing.length < totals.byCurrency.length && (
              <>
                <strong>≈ {formatEuro(totals.equivalent.cents, locale)}</strong> {t("atRates")}
              </>
            )}{" "}
            {totals.equivalent.missing.length > 0 && (
              <Link href="/configuracoes" data-tour="investments-missing-rates">{t("missingRate", { currencies: totals.equivalent.missing.map((c) => CURRENCY_SYMBOL[c]).join(", ") })}</Link>
            )}
          </p>
        )}
        <p className="investments-grid__muted">{t("pastRates")}</p>
      </div>
      <div className="investment-charts__controls">{range}</div>

      {!data.enough ? (
        <p>{t("chartsNotEnough")}</p>
      ) : (
        <div className="investment-charts__grid">
          <section aria-labelledby="chart-total">
            <h3 id="chart-total">{t("chartTotal")}</h3>
            <ul className="investment-charts__legend">
              <li style={{ "--key": INK } as React.CSSProperties}>{t("total")}</li>
              {data.lines.map((l, i) => (
                <li key={l.id} style={{ "--key": COLORS[i % COLORS.length] } as React.CSSProperties}>
                  {l.name}
                </li>
              ))}
              <li className="investment-charts__dashed">{t("estimatedKey")}</li>
            </ul>
            <div role="img" aria-label={spoken(t("chartTotal"), data.total)}>
              <LineChart responsive data={totalData} style={{ width: "100%", height: 260 }} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--tintora-chart-grid)" />
                <XAxis dataKey="month" tickLine={false} axisLine={false} tick={TICK} minTickGap={12} />
                <YAxis tickFormatter={axis} domain={[0, "auto"]} tickLine={false} axisLine={false} width={56} tick={TICK} />
                {data.lines.map((l, i) => [
                  <Line key={l.id} dataKey={`a${l.id}`} stroke={COLORS[i % COLORS.length]} strokeWidth={1.5} dot={false} isAnimationActive={false} />,
                  <Line key={`${l.id}d`} dataKey={`a${l.id}d`} stroke={COLORS[i % COLORS.length]} strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />,
                ])}
                <Line dataKey="total" stroke={INK} strokeWidth={2.5} dot={false} isAnimationActive={false} />
                <Line dataKey="totalDashed" stroke={INK} strokeWidth={2.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
              </LineChart>
            </div>
          </section>

          <section aria-labelledby="chart-today">
            <h3 id="chart-today">{t("chartToday")}</h3>
            <div role="img" aria-label={t("todaySummary", { slices: data.today.map((s) => `${name(s.id, s.name)} ${Math.round(s.share * 100)}% ${formatEuro(s.cents, locale)}`).join(", ") })} className="investment-charts__pie">
              <PieChart responsive style={{ width: "100%", maxWidth: 220, height: 220 }}>
                <Pie data={data.today.map((s) => ({ ...s, name: name(s.id, s.name) }))} dataKey="cents" nameKey="name" innerRadius="55%" outerRadius="100%" stroke="var(--tintora-surface-card)" isAnimationActive={false}>
                  {data.today.map((s, i) => (
                    <Cell key={String(s.id)} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Pie>
              </PieChart>
            </div>
            <ul className="investment-charts__legend investment-charts__legend--list">
              {data.today.map((s, i) => (
                <li key={String(s.id)} style={{ "--key": COLORS[i % COLORS.length] } as React.CSSProperties}>
                  <span>{name(s.id, s.name)}</span>
                  <span>
                    {new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(s.share)} · {formatEuro(s.cents, locale)}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="chart-flows">
            <h3 id="chart-flows">{t("chartFlows")}</h3>
            <ul className="investment-charts__legend">
              <li style={{ "--key": "var(--tintora-color-sleep)" } as React.CSSProperties}>{t("measureAportes")}</li>
              <li style={{ "--key": "var(--tintora-color-steps)" } as React.CSSProperties}>{t("measureRendimento")}</li>
              <li className="investment-charts__loss">{t("lossKey")}</li>
            </ul>
            <div role="img" aria-label={t("flowsSummary", { aportes: formatEuro(flowData.reduce((s, f) => s + (f.aportes ?? 0), 0), locale), rendimento: formatEuro(flowData.reduce((s, f) => s + (f.rendimento ?? 0), 0), locale), months: flowData.length })}>
              <BarChart responsive data={flowData} style={{ width: "100%", height: 260 }} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--tintora-chart-grid)" />
                <XAxis dataKey="month" tickLine={false} axisLine={false} tick={TICK} minTickGap={12} />
                <YAxis tickFormatter={axis} tickLine={false} axisLine={false} width={56} tick={TICK} />
                <Bar dataKey="aportes" fill="var(--tintora-color-sleep)" isAnimationActive={false} />
                <Bar dataKey="rendimento" isAnimationActive={false} shape={<EarningsBar />}>
                  {flowData.map((f) => (
                    <Cell key={f.month} fill={(f.rendimento ?? 0) < 0 ? "var(--tintora-color-destructive)" : "var(--tintora-color-steps)"} />
                  ))}
                </Bar>
              </BarChart>
            </div>
          </section>

          <section aria-labelledby="chart-worth">
            <h3 id="chart-worth">{t("chartWorth")}</h3>
            <ul className="investment-charts__legend">
              <li style={{ "--key": "var(--tintora-color-sleep)" } as React.CSSProperties}>{t("putIn")}</li>
              <li style={{ "--key": INK } as React.CSSProperties}>{t("worth")}</li>
              <li className="investment-charts__gap">{t("earnedKey")}</li>
            </ul>
            <div role="img" aria-label={t("worthSummary", { putIn: formatEuro(data.putIn.findLast((v) => v !== null) ?? 0, locale), worth: formatEuro(data.total.findLast((v) => v !== null) ?? 0, locale) })}>
              <ComposedChart responsive data={worthData} style={{ width: "100%", height: 260 }} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--tintora-chart-grid)" />
                <XAxis dataKey="month" tickLine={false} axisLine={false} tick={TICK} minTickGap={12} />
                <YAxis tickFormatter={axis} domain={[0, "auto"]} tickLine={false} axisLine={false} width={56} tick={TICK} />
                <Area dataKey="gap" stroke="none" fill="var(--tintora-tint-steps)" fillOpacity={1} isAnimationActive={false} />
                <Line dataKey="putIn" stroke="var(--tintora-color-sleep)" strokeWidth={2} strokeDasharray="6 4" dot={false} isAnimationActive={false} />
                <Line dataKey="worth" stroke={INK} strokeWidth={2.5} dot={false} isAnimationActive={false} />
              </ComposedChart>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

/** A bar of Rendimento: a loss has a ▼ under it, so it never relies on its colour. */
function EarningsBar(props: { x?: number; y?: number; width?: number; height?: number; fill?: string; value?: number | number[] }) {
  const { x = 0, y = 0, width = 0, height = 0, fill, value } = props;
  const top = Math.min(y, y + height);
  const h = Math.abs(height);
  const loss = typeof value === "number" && value < 0;
  return (
    <g>
      <rect x={x} y={top} width={width} height={h} fill={fill} />
      {loss && (
        <text x={x + width / 2} y={top + h + 14} textAnchor="middle" fontSize={12} fill="var(--tintora-color-destructive)" aria-hidden="true">
          ▼
        </text>
      )}
    </g>
  );
}
