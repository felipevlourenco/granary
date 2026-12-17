import { readFile } from "node:fs/promises";
import type { CategoryAmount } from "../types";
import { parseCategorySheet } from "./category-sheet";

/** Previsto sheet (previsto.csv) → one row per group and subgroup, in cents. */
export const parsePrevisto = (csv: string): CategoryAmount[] => parseCategorySheet(csv, "Previsto");

export async function readPrevistoFile(path: string): Promise<CategoryAmount[]> {
  return parsePrevisto(await readFile(path, "utf8"));
}
