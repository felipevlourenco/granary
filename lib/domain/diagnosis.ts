/**
 * What is wrong with a category's budget, from its Previsto and Real over the closed months. It
 * only suggests: the verdict says whether the budget or the spending is the problem, never writes.
 * Every threshold is here, so they are easy to tune.
 */
export const DIAGNOSIS = {
  /** Fewer closed months with Real than this say nothing about a pattern. */
  minMonths: 6,
  /** "Em dia": the total overspend is at most this share of the Previsto. */
  okShare: 0.05,
  /** "Pico isolado": over in at most this many months... */
  spikeMaxMonths: 4,
  /** ...and one month is at least this share of all the overspend. */
  spikeShare: 0.55,
  /** "Varia no ano": the biggest and smallest of the months, apart from the single biggest, differ by this factor. */
  seasonSwing: 2,
  /** "Previsto baixo": over in at least this share of the months... */
  baseShare: 0.6,
  /** ...and at least this many. */
  baseMinMonths: 4,
  /** "Subiu há pouco": over in each of this many last months. */
  recentMonths: 3,
} as const;

export type Verdict = "ok" | "spike" | "season" | "base" | "recent" | "watch";

export interface Diagnosis {
  verdict: Verdict;
  monthsOver: number;
  medianCents: number; // the median Real of the months
  suggestionCents: number | null; // a number for a new Previsto (base, recent); null otherwise
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

/** Classifies one category from its covered months (`previsto` and `real` of the same length, at least DIAGNOSIS.minMonths). */
export function diagnose(previsto: number[], real: number[]): Diagnosis {
  const overs = real.map((r, i) => Math.max(0, r - previsto[i]));
  const monthsOver = overs.filter((o) => o > 0).length;
  const totalOver = overs.reduce((a, b) => a + b, 0);
  const biggestOver = Math.max(...overs);
  const previstoSum = previsto.reduce((a, b) => a + Math.max(0, b), 0);
  const medianCents = median(real);
  const result = (verdict: Verdict, suggestionCents: number | null = null): Diagnosis => ({ verdict, monthsOver, medianCents, suggestionCents });

  if (totalOver <= previstoSum * DIAGNOSIS.okShare) return result("ok");
  if (monthsOver <= DIAGNOSIS.spikeMaxMonths && biggestOver / totalOver >= DIAGNOSIS.spikeShare) return result("spike");

  const rest = [...real].sort((a, b) => b - a).slice(1); // without the single biggest month
  if (Math.max(...rest) / Math.max(1, Math.min(...rest)) >= DIAGNOSIS.seasonSwing) return result("season");

  if (monthsOver >= DIAGNOSIS.baseMinMonths && monthsOver / real.length >= DIAGNOSIS.baseShare) return result("base", medianCents);

  const recent = real.slice(-DIAGNOSIS.recentMonths);
  if (recent.every((r, i) => r > previsto[real.length - DIAGNOSIS.recentMonths + i])) return result("recent", median(recent));
  return result("watch");
}
