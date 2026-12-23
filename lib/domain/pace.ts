// The pace rule of the month in progress, shared by Análise and Orçamento's year grid.
// Pure and free of the database, so the grid (a client component) can use it.

/** A category counts as "ahead of pace" when its share of Previsto spent is this far past the share of the month gone. */
export const PACE_MARGIN = 0.1;
/** Before this day of the month, "where you would be by now" says nothing. */
export const PACE_FROM_DAY = 4;

export type PaceStatus = "over" | "ahead" | "ok" | "fixed" | "paid" | "unpaid" | "credit";

/** A planned refund (negative Previsto) that has not arrived yet. */
export const creditPending = (previstoCents: number, realCents: number) => previstoCents < 0 && realCents > previstoCents && realCents <= 0;

/** Fixed = the same, and not zero, in every month given (needs two): rent, internet. */
export const isFixed = (real: number[]) => real.length >= 2 && real[0] !== 0 && real.every((r) => r === real[0]);

/**
 * Where month `index` stands for one category, or for several summed (a group, the total).
 * "over" counts everything; "ahead" only what is not fixed, so a group isn't ahead because
 * its rent was paid on day 1. `elapsed` (share of the month gone) is null before PACE_FROM_DAY.
 * A `paidOnce` line is a bill: any payment pays it, whatever the amount, and it has no pace.
 */
export function paceStatus(lines: { previsto: number[]; real: number[]; paidOnce?: boolean }[], index: number, elapsed: number | null): PaceStatus {
  const sum = (set: typeof lines, side: "previsto" | "real") => set.reduce((s, l) => s + l[side][index], 0);
  const previsto = sum(lines, "previsto");
  const real = sum(lines, "real");
  if (creditPending(previsto, real)) return "credit";
  if (real > previsto) return "over";
  if (lines.every((l) => l.paidOnce)) {
    if (lines.some((l) => l.previsto[index] > 0 && l.real[index] <= 0)) return "unpaid";
    if (real > 0) return "paid";
  }
  const moving = lines.filter((l) => !l.paidOnce && !isFixed(l.real.slice(0, index)));
  if (moving.length === 0) return "fixed";
  const planned = sum(moving, "previsto");
  return elapsed !== null && planned > 0 && sum(moving, "real") / planned > elapsed + PACE_MARGIN ? "ahead" : "ok";
}
