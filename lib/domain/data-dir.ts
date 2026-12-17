import { access } from "node:fs/promises";
import { join } from "node:path";
import { MONTH_KEYS, type MonthKey } from "./reference-month";

/** Where the spreadsheet's CSV export sits for the one-time import (`pnpm db:import`). */
export const DATA_DIR = join(process.cwd(), "data");

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

/** The months that have a monthly CSV in the folder, Jan…Dez order. */
export async function getAvailableMonths(dataDir = DATA_DIR): Promise<MonthKey[]> {
  const found = await Promise.all(MONTH_KEYS.map((key) => exists(join(dataDir, `${key}.csv`))));
  return MONTH_KEYS.filter((_, i) => found[i]);
}
