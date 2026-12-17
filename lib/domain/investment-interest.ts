import { CURRENCIES, type Currency } from "../currency";
import type { InvestmentCell, InvestmentRow, InvestmentYear } from "./investment-totals";

// T131: the interest view, as Orçamento's Real, Previsto and Diferença. Real is Rendimento (T130); Previsto is the month before's
// Valor × the expected rate ÷ 12, flat (no compounding); Diferença is Real − Previsto, for months that were typed.

/** One month (or the year, or a total) of the view: amounts in cents, ratios for the % unit; left out where there is none. */
export interface InterestCell {
  real?: number;
  expected?: number;
  diff?: number;
  realPct?: number; // real ÷ the Valor the months started from; left out under 1 in the currency
  expectedPct?: number;
  diffPct?: number;
  estimated?: boolean; // an untyped month: Real is 0 and grey, with no Diferença
}

export interface InterestRow {
  id: number;
  name: string;
  currency: Currency;
  glyph: string | null;
  bankIcon: string | null;
  archived: boolean;
  expectedRate: number | null;
  cells: InterestCell[]; // 12
  year: InterestCell;
}

export interface InterestYear {
  rows: InterestRow[];
  totals: { currency: Currency; cells: InterestCell[]; year: InterestCell }[];
}

/** What one account made in one month, before it is added up. */
interface Part {
  real: number;
  expected?: number;
  base: number; // the Valor the month started from
  estimated: boolean;
}

const partOf = (cell: InvestmentCell, rate: number | null): Part | null =>
  cell.rendimento === undefined || cell.before === undefined
    ? null
    : { real: cell.rendimento, base: cell.before, estimated: !!cell.from, ...(rate === null ? {} : { expected: Math.round((cell.before * rate) / 1200) }) };

/** Adds parts up. An estimated one counts for nothing but its colour: the cell is `estimated` only when every part is. */
function sum(parts: (Part | null)[]): InterestCell {
  const here = parts.filter((p): p is Part => p !== null);
  const counted = here.filter((p) => !p.estimated);
  if (here.length === 0) return {};
  if (counted.length === 0) return { estimated: true, real: 0, ...(here.some((p) => p.expected !== undefined) ? { expected: here.reduce((s, p) => s + (p.expected ?? 0), 0) } : {}) };
  const ratio = (amount: number, base: number) => (Math.abs(base) >= 100 ? amount / base : undefined);
  const withExpected = counted.filter((p) => p.expected !== undefined);
  const real = counted.reduce((s, p) => s + p.real, 0);
  const realBase = counted.reduce((s, p) => s + p.base, 0);
  const cell: InterestCell = { real, realPct: ratio(real, realBase) };
  if (withExpected.length > 0) {
    const expected = withExpected.reduce((s, p) => s + p.expected!, 0);
    const diff = withExpected.reduce((s, p) => s + p.real - p.expected!, 0);
    const base = withExpected.reduce((s, p) => s + p.base, 0);
    Object.assign(cell, { expected, diff, expectedPct: ratio(expected, base), diffPct: ratio(diff, base) });
  }
  return Object.fromEntries(Object.entries(cell).filter(([, v]) => v !== undefined));
}

/** The interest view of a year of Evolução: one row per account, a year column, and a total per currency. */
export function interestYear(data: InvestmentYear): InterestYear {
  const parts = (row: InvestmentRow) => row.cells.map((c) => partOf(c, row.expectedRate));
  const all = data.rows.map((row) => ({ row, parts: parts(row) }));
  const rows = all.map(({ row, parts }): InterestRow => ({
    id: row.id,
    name: row.name,
    currency: row.currency,
    glyph: row.glyph,
    bankIcon: row.bankIcon,
    archived: row.archived,
    expectedRate: row.expectedRate,
    cells: parts.map((p) => sum([p])),
    year: sum(parts),
  }));
  const totals = CURRENCIES.flatMap((currency) => {
    const of = all.filter((a) => a.row.currency === currency);
    if (of.length === 0) return [];
    return [{ currency, cells: Array.from({ length: 12 }, (_, i) => sum(of.map((a) => a.parts[i]))), year: sum(of.flatMap((a) => a.parts)) }];
  });
  return { rows, totals };
}
