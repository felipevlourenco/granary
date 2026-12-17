import { readFile } from "node:fs/promises";
import type { CategoryAmount } from "../types";
import { parseCategorySheet } from "./category-sheet";

/** Real sheet (real.csv) → one row per group and subgroup, in cents. */
export const parseReal = (csv: string): CategoryAmount[] => parseCategorySheet(csv, "Real");

export async function readRealFile(path: string): Promise<CategoryAmount[]> {
  return parseReal(await readFile(path, "utf8"));
}
