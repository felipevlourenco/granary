import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { type BudgetYearLine, getBudgetYear } from "./budget";
import { getRealByCategory } from "./category-amounts";
import { DIAGNOSIS, type Diagnosis, diagnose } from "./diagnosis";
import { creditPending, PACE_FROM_DAY, type PaceStatus, paceStatus } from "./pace";

export { creditPending, PACE_FROM_DAY, PACE_MARGIN, type PaceStatus } from "./pace";

/** An expense category's Previsto and Real for the 12 months of a year, in cents (Real: 0 where there is none). */
export interface AnalysisLine {
  categoryId: number;
  group: string;
  subgroup: string;
  previsto: number[];
  real: number[];
  paidOnce?: boolean;
}

/**
 * The year's expense categories (income reads backwards: earning less than planned is not "over
 * budget"), each with Previsto and Real per month. The analysis views (T49–T54) all start here.
 */
export function analysisLines(budget: BudgetYearLine[], real: Record<number, number[]>): AnalysisLine[] {
  return budget
    .filter((line) => line.kind === "expense")
    .map(({ categoryId, group, subgroup, months, paidOnce }) => ({
      categoryId,
      group,
      subgroup,
      previsto: months,
      real: real[categoryId] ?? Array<number>(12).fill(0),
      paidOnce,
    }));
}

export async function getAnalysisLines(db: Db, userId: UserId, year: number): Promise<AnalysisLine[]> {
  return (await getAnalysisYear(db, userId, year)).lines;
}

/** The year's income, summed over every income category: Previsto and Real per month, in cents. */
export interface AnalysisIncome {
  previsto: number[];
  real: number[];
}

export function analysisIncome(budget: BudgetYearLine[], real: Record<number, number[]>): AnalysisIncome {
  const sum = (pick: (l: BudgetYearLine) => number[]) => Array.from({ length: 12 }, (_, i) => budget.filter((l) => l.kind === "income").reduce((s, l) => s + pick(l)[i], 0));
  return { previsto: sum((l) => l.months), real: sum((l) => real[l.categoryId] ?? Array<number>(12).fill(0)) };
}

/** The expense lines and the income of `year`, from one read of the budget and the Real. */
export async function getAnalysisYear(db: Db, userId: UserId, year: number): Promise<{ lines: AnalysisLine[]; income: AnalysisIncome }> {
  const [budget, real] = await Promise.all([getBudgetYear(db, userId, year), getRealByCategory(db, userId, year)]);
  return { lines: analysisLines(budget, real), income: analysisIncome(budget, real) };
}

export interface MonthVariance {
  categoryId: number;
  group: string;
  subgroup: string;
  previstoCents: number;
  realCents: number;
  varianceCents: number; // Previsto − Real: negative = over budget (ADR-003)
  overPercent: number | null; // (Real − Previsto) ÷ Previsto; null when there is no Previsto (zero, or a negative one: a refund)
  creditPending: boolean; // a planned refund that has not arrived: shown neutral, ranked last
}

export interface MonthAnalysis {
  rows: MonthVariance[]; // biggest overspend first; categories with neither Previsto nor Real left out
  total: { previstoCents: number; realCents: number; varianceCents: number };
}

/** Variance of every expense category for month `index` (0 = Jan), the biggest overspend first. */
export function monthAnalysis(lines: AnalysisLine[], index: number): MonthAnalysis {
  const rows = lines
    .map((l): MonthVariance => {
      const previstoCents = l.previsto[index];
      const realCents = l.real[index];
      return {
        categoryId: l.categoryId,
        group: l.group,
        subgroup: l.subgroup,
        previstoCents,
        realCents,
        varianceCents: previstoCents - realCents,
        overPercent: previstoCents <= 0 ? null : ((realCents - previstoCents) / previstoCents) * 100,
        creditPending: creditPending(previstoCents, realCents),
      };
    })
    .filter((r) => r.previstoCents !== 0 || r.realCents !== 0)
    .sort((a, b) => Number(a.creditPending) - Number(b.creditPending) || a.varianceCents - b.varianceCents || a.subgroup.localeCompare(b.subgroup, "pt-BR"));
  const previstoCents = rows.reduce((s, r) => s + r.previstoCents, 0);
  const realCents = rows.reduce((s, r) => s + r.realCents, 0);
  return { rows, total: { previstoCents, realCents, varianceCents: previstoCents - realCents } };
}

/**
 * How many months of `year` the running total covers: the months already closed (the month in
 * progress has only part of its Real, so it would look under budget), and no further than the
 * last month that has any Real, since a month with none is not "all under budget".
 */
export function monthsThrough(lines: AnalysisLine[], year: number, now: Date): number {
  const closed = year < now.getFullYear() ? 12 : year === now.getFullYear() ? now.getMonth() : 0;
  let lastWithReal = 0;
  for (let i = 0; i < 12; i++) if (lines.some((l) => l.real[i] !== 0)) lastWithReal = i + 1;
  return Math.min(closed, lastWithReal);
}

export interface RunningTotal {
  through: number; // months covered (0 = none)
  cumulative: number[]; // Previsto − Real of all expenses, summed from January, for each covered month
  average3: number | null; // the last (up to) three months' Previsto − Real, per month
  projection: number | null; // the total in December if those months' average carries on; null with no month, or a full year
}

/** The running total of Previsto − Real over the first `through` months, and where it ends in December. */
export function runningTotal(lines: AnalysisLine[], through: number): RunningTotal {
  const monthly = Array.from({ length: through }, (_, i) => lines.reduce((s, l) => s + l.previsto[i] - l.real[i], 0));
  const cumulative = monthly.map((_, i) => monthly.slice(0, i + 1).reduce((a, b) => a + b, 0));
  if (through === 0) return { through, cumulative, average3: null, projection: null };
  const last = monthly.slice(-3);
  const average3 = Math.round(last.reduce((a, b) => a + b, 0) / last.length);
  return { through, cumulative, average3, projection: through < 12 ? cumulative[through - 1] + average3 * (12 - through) : null };
}

export interface MonthLow {
  index: number; // 0 = Jan
  cents: number; // Previsto − Real: always negative
}

// The lowest value and its (first) month, only when it is below zero, that is over plan.
function lowest(values: number[]): MonthLow | null {
  const cents = Math.min(0, ...values);
  return cents < 0 ? { index: values.indexOf(cents), cents } : null;
}

/** The single month furthest over plan among the first `through`; null when none went over. */
export function worstMonth(lines: AnalysisLine[], through: number): MonthLow | null {
  const { cumulative } = runningTotal(lines, through);
  return lowest(cumulative.map((total, i) => total - (cumulative[i - 1] ?? 0)));
}

/** Where the running total was furthest below zero; null when it never was. Not always the worst month. */
export function lowestPoint(lines: AnalysisLine[], through: number): MonthLow | null {
  return lowest(runningTotal(lines, through).cumulative);
}

export interface HeatmapCell {
  previstoCents: number;
  realCents: number;
  varianceCents: number; // Previsto − Real: negative = over budget
  overPercent: number | null; // (Real − Previsto) ÷ Previsto; null when there is no Previsto (zero, or a negative one: a refund)
}

export interface HeatmapRow {
  categoryId: number;
  group: string;
  subgroup: string;
  cells: (HeatmapCell | null)[]; // 12 months; null for a month not covered (still open, or without Real)
  monthsOver: number; // covered months where Real passed Previsto
  overCents: number; // the sum of those overspends: what the row is ranked by
}

/**
 * The category × month grid of overspend for the first `through` months (see monthsThrough), the
 * categories with the most overspending first. A category with neither Previsto nor Real in the
 * covered months is left out.
 */
export function heatmap(lines: AnalysisLine[], through: number): HeatmapRow[] {
  return lines
    .map((l): HeatmapRow => {
      const cells = l.previsto.map((previstoCents, i): HeatmapCell | null => {
        if (i >= through) return null;
        const realCents = l.real[i];
        return {
          previstoCents,
          realCents,
          varianceCents: previstoCents - realCents,
          overPercent: previstoCents <= 0 ? null : ((realCents - previstoCents) / previstoCents) * 100,
        };
      });
      const covered = cells.filter((c): c is HeatmapCell => c !== null);
      return {
        categoryId: l.categoryId,
        group: l.group,
        subgroup: l.subgroup,
        cells,
        monthsOver: covered.filter((c) => c.realCents > c.previstoCents).length,
        overCents: covered.reduce((s, c) => s + Math.max(0, c.realCents - c.previstoCents), 0),
      };
    })
    .filter((row) => row.cells.some((c) => c !== null && (c.previstoCents !== 0 || c.realCents !== 0)))
    .sort((a, b) => b.overCents - a.overCents || a.subgroup.localeCompare(b.subgroup, "pt-BR"));
}

// Several lines as one, named after their group: the cents are summed first, so a percentage is of the sums.
function sumLines(lines: AnalysisLine[], group: string): AnalysisLine {
  const sum = (key: "previsto" | "real") => Array.from({ length: 12 }, (_, i) => lines.reduce((s, l) => s + l[key][i], 0));
  return { categoryId: 0, group, subgroup: group, previsto: sum("previsto"), real: sum("real") };
}

/** The heatmap by group, and a Total row over every line (null when the covered months have nothing). */
export function groupHeatmap(lines: AnalysisLine[], through: number): { rows: HeatmapRow[]; total: HeatmapRow | null } {
  const groups = [...new Set(lines.map((l) => l.group))];
  return {
    rows: heatmap(groups.map((group) => sumLines(lines.filter((l) => l.group === group), group)), through),
    total: heatmap([sumLines(lines, "")], through)[0] ?? null,
  };
}

export interface PaceRow {
  categoryId: number;
  group: string;
  subgroup: string;
  previstoCents: number;
  realCents: number; // so far this month
  ratio: number | null; // Real ÷ Previsto; null when there is no Previsto (zero, or a negative one: a refund)
  status: PaceStatus; // over: past Previsto; ahead: past the even pace; fixed: the same every closed month, paid early; paid, unpaid: a paidOnce bill
}

export interface Pace {
  elapsed: number | null; // share of the month gone: day ÷ days in the month; null before PACE_FROM_DAY
  rows: PaceRow[]; // over first, then ahead, then the rest by share spent; bills and fixed last
}

const ORDER: Record<PaceStatus, number> = { over: 0, ahead: 1, ok: 2, fixed: 3, paid: 3, unpaid: 3, credit: 4 };

/**
 * Where the month in progress stands against an even pace. A category is fixed when its Real was
 * the same, and not zero, in every closed month (needs two): it is paid on its day, so an
 * even pace means nothing for it. Before PACE_FROM_DAY there is no pace yet: nothing is "ahead".
 */
export function paceOfMonth(lines: AnalysisLine[], now: Date): Pace {
  const day = now.getDate();
  const index = now.getMonth();
  const elapsed = day < PACE_FROM_DAY ? null : day / new Date(now.getFullYear(), index + 1, 0).getDate();
  const rows = lines
    .map((l): PaceRow | null => {
      const previstoCents = l.previsto[index];
      const realCents = l.real[index];
      if (previstoCents === 0 && realCents === 0) return null;
      const ratio = previstoCents <= 0 ? null : realCents / previstoCents;
      const status = paceStatus([l], index, elapsed);
      return { categoryId: l.categoryId, group: l.group, subgroup: l.subgroup, previstoCents, realCents, ratio, status };
    })
    .filter((r): r is PaceRow => r !== null)
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || (b.ratio ?? Infinity) - (a.ratio ?? Infinity) || a.subgroup.localeCompare(b.subgroup, "pt-BR"));
  return { elapsed, rows };
}

export interface DiagnosisRow {
  categoryId: number;
  group: string;
  subgroup: string;
  previstoAvgCents: number; // average Previsto per covered month
  diagnosis: Diagnosis;
  overCents: number; // the total overspend over the covered months: what the rows are ranked by
}

export interface DiagnosisReport {
  months: number; // covered months
  enough: boolean; // at least DIAGNOSIS.minMonths: fewer say nothing about a pattern
  rows: DiagnosisRow[]; // empty when not enough
}

/** The diagnosis of every expense category over the first `through` months. */
export function diagnosisReport(lines: AnalysisLine[], through: number): DiagnosisReport {
  const enough = through >= DIAGNOSIS.minMonths;
  if (!enough) return { months: through, enough, rows: [] };

  const rows = lines
    .map((l): DiagnosisRow => {
      const previsto = l.previsto.slice(0, through);
      const real = l.real.slice(0, through);
      return {
        categoryId: l.categoryId,
        group: l.group,
        subgroup: l.subgroup,
        previstoAvgCents: Math.round(previsto.reduce((a, b) => a + b, 0) / through),
        diagnosis: diagnose(previsto, real),
        overCents: real.reduce((s, r, i) => s + Math.max(0, r - previsto[i]), 0),
      };
    })
    .filter((_, i) => lines[i].previsto.slice(0, through).some((v) => v !== 0) || lines[i].real.slice(0, through).some((v) => v !== 0))
    .sort((a, b) => b.overCents - a.overCents || a.subgroup.localeCompare(b.subgroup, "pt-BR"));
  return { months: through, enough, rows };
}
