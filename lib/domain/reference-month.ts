/** Monthly file names, as exported from the sheet tabs Jan…Dez. */
export const MONTH_KEYS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"] as const;
export type MonthKey = (typeof MONTH_KEYS)[number];

export interface ReferenceMonth {
  index: number; // 0 = Jan … 11 = Dez
  key: MonthKey; // "jan" … "dez"
  file: `${MonthKey}.csv`;
}

/**
 * The reference month is the current calendar month in the server's local
 * timezone (ADR-004), not the latest month that has data. `now` is injectable
 * for tests.
 */
export function referenceMonth(now: Date = new Date()): ReferenceMonth {
  const index = now.getMonth();
  const key = MONTH_KEYS[index];
  return { index, key, file: `${key}.csv` };
}

/** First and last ISO date of month `index` (0 = Jan); "-31" sorts after every real day of the month. */
export function monthDates(year: number, index: number): [from: string, to: string] {
  const month = `${year}-${String(index + 1).padStart(2, "0")}`;
  return [`${month}-01`, `${month}-31`];
}

export const MONTH_NAMES: Record<MonthKey, string> = {
  jan: "Janeiro",
  fev: "Fevereiro",
  mar: "Março",
  abr: "Abril",
  mai: "Maio",
  jun: "Junho",
  jul: "Julho",
  ago: "Agosto",
  set: "Setembro",
  out: "Outubro",
  nov: "Novembro",
  dez: "Dezembro",
};

/**
 * The month the month cards show: `?month=` when it names a month that has
 * transactions, otherwise the reference month.
 */
export function selectedMonth(param: unknown, available: readonly MonthKey[], now = new Date()): MonthKey {
  const month = available.find((key) => key === param);
  return month ?? referenceMonth(now).key;
}

/** The month `delta` months from `month` of `year`: December + 1 is January of the next year, January - 1 is December of the previous. */
export function stepMonth(year: number, month: MonthKey, delta: number): { year: number; month: MonthKey } {
  const index = year * 12 + MONTH_KEYS.indexOf(month) + delta;
  return { year: Math.floor(index / 12), month: MONTH_KEYS[((index % 12) + 12) % 12] };
}
