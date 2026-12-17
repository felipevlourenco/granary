// How strongly the difference view fills a cell. Pure, so the grid (a client component) and its test share it.

/** The most a fill ever covers, as a percentage of its colour: ink text keeps 4.5:1 over it (app/globals.scss). */
export const HEAT_FULL = 40;

/**
 * The fill of a difference cell, 0 to HEAT_FULL: the size of the gap over the size of the plan, so a 20% gap is half
 * as strong as the strongest. With nothing planned any gap is full, and no gap is no fill.
 */
export function heatPercent(plannedCents: number, gapCents: number): number {
  if (gapCents === 0) return 0;
  if (plannedCents === 0) return HEAT_FULL;
  return Math.min((Math.abs(gapCents) / Math.abs(plannedCents)) * 100, HEAT_FULL);
}
