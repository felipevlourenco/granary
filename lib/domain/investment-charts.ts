import type { Currency } from "../currency";
import { equivalentOf, type Rates, toEuro } from "../exchange";
import type { InvestmentSeries } from "./investment-totals";

// T132: what the four charts draw, in euros. Each account-month is converted and rounded once (half up), then added up; an account
// whose currency has no rate is left out of every figure here, and `missing` names those currencies.

export interface ChartLine {
  id: number;
  name: string;
  values: (number | null)[]; // euros; null: no point
  estimated: boolean[];
}

export interface Slice {
  id: number | "others";
  name: string;
  cents: number;
  share: number; // 0 to 1
}

export interface ChartData {
  months: string[];
  missing: Currency[];
  total: (number | null)[]; // the euro-equivalent Valor
  totalEstimated: boolean[]; // some account's value that month was not typed
  lines: ChartLine[]; // one per account
  today: Slice[]; // the reference month's share of each account, at most six and "Outros"
  todayTotal: number;
  flows: { aportes: number | null; rendimento: number | null }[]; // per month
  putIn: (number | null)[]; // what was put in, cumulative
  enough: boolean; // two months with a value at least: fewer, the charts have nothing to draw
}

const MAX_SLICES = 6;

export function chartData(series: InvestmentSeries, rates: Rates): ChartData {
  const used = series.accounts.filter((a) => toEuro(0, a.currency, rates) !== null);
  const missing = [...new Set(series.accounts.filter((a) => !used.includes(a)).map((a) => a.currency))];
  const n = series.months.length;
  const sum = (pick: (i: number) => (number | null)[]) =>
    Array.from({ length: n }, (_, i) => {
      const values = pick(i).filter((v): v is number => v !== null);
      return values.length ? values.reduce((s, v) => s + v, 0) : null;
    });
  const euro = (cents: number | null | undefined, currency: Currency) => (cents === null || cents === undefined ? null : toEuro(cents, currency, rates));

  const lines = used.map((a): ChartLine => ({ id: a.id, name: a.name, values: a.points.map((p) => euro(p?.valor, a.currency)), estimated: a.points.map((p) => !!p?.estimated) }));
  const total = sum((i) => lines.map((l) => l.values[i]));
  const totalEstimated = Array.from({ length: n }, (_, i) => lines.some((l) => l.estimated[i]));
  const aportes = sum((i) => used.map((a) => (a.points[i] ? euro(a.points[i]!.aportes, a.currency) : null)));
  const rendimento = sum((i) => used.map((a) => euro(a.points[i]?.rendimento, a.currency)));
  const flows = series.months.map((_, i) => ({ aportes: aportes[i], rendimento: rendimento[i] }));
  const putIn = sum((i) => used.map((a) => euro(a.points[i]?.putIn, a.currency)));

  const todayItems = lines.flatMap((l) => (l.values[n - 1] ? [{ id: l.id, name: l.name, cents: l.values[n - 1]! }] : [])).sort((a, b) => b.cents - a.cents);
  const todayTotal = todayItems.reduce((s, i) => s + i.cents, 0);
  const head = todayItems.length > MAX_SLICES ? todayItems.slice(0, MAX_SLICES - 1) : todayItems;
  const rest = todayItems.slice(head.length);
  const today = [...head.map((i) => ({ ...i })), ...(rest.length ? [{ id: "others" as const, name: "", cents: rest.reduce((s, i) => s + i.cents, 0) }] : [])].map(
    (s): Slice => ({ ...s, share: todayTotal ? s.cents / todayTotal : 0 }),
  );

  const withValue = Array.from({ length: n }, (_, i) => series.accounts.some((a) => a.points[i])).filter(Boolean).length;
  return { months: series.months, missing, total, totalEstimated, lines, today, todayTotal, flows, putIn, enough: withValue >= 2 };
}

/** What the page's totals say: each currency as it is, and the euro equivalent with the currencies that had no rate. */
export function seriesTotals(series: InvestmentSeries, rates: Rates) {
  const last = series.months.length - 1;
  const now = series.accounts.flatMap((a) => (a.points[last] ? [{ currency: a.currency, cents: a.points[last]!.valor }] : []));
  const byCurrency = (["EUR", "BRL", "USD"] as const).flatMap((currency) => {
    const of = now.filter((n) => n.currency === currency);
    return of.length ? [{ currency, cents: of.reduce((s, n) => s + n.cents, 0) }] : [];
  });
  return { byCurrency, equivalent: equivalentOf(now, rates) };
}
