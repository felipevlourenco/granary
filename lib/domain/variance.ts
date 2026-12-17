import type { UserId } from "../auth";
import type { Db } from "../db/client";
import type { CategoryAmount } from "../types";
import { getPrevistoAmounts, getRealAmounts } from "./category-amounts";
import { isIncome } from "./category-totals";
import { MONTH_KEYS, type MonthKey } from "./reference-month";

export interface VarianceAmounts {
  realCents: number;
  previstoCents: number;
  varianceCents: number; // Previsto − Real: positive = under budget (ADR-003)
}

export interface SubgroupVariance extends VarianceAmounts {
  subgroup: string;
}

export interface GroupVariance extends VarianceAmounts {
  group: string;
  income?: boolean; // from the category type; see CategoryAmount
  subgroups: SubgroupVariance[]; // amounts of the group = sum of these
}

export interface CategoryVariance {
  groups: GroupVariance[];
  total: VarianceAmounts; // "Total do mês": the expense groups (all but Receita)
}

const amounts = (realCents: number, previstoCents: number): VarianceAmounts => ({
  realCents,
  previstoCents,
  varianceCents: previstoCents - realCents,
});

const sum = (rows: VarianceAmounts[]) =>
  amounts(
    rows.reduce((s, r) => s + r.realCents, 0),
    rows.reduce((s, r) => s + r.previstoCents, 0),
  );

/**
 * Real vs. Previsto per Grupo/Subgrupo for month `index` (0 = Jan). Subgroups
 * zero on both sides are left out, and groups with none left. A subgroup only
 * one sheet lists counts as 0 on the other. Group amounts are the sum of their
 * subgroups, not the sheets' group rows.
 */
export function categoryVariance(real: CategoryAmount[], previsto: CategoryAmount[], index: number): CategoryVariance {
  const groups = new Map<string, Map<string, { real: number; previsto: number }>>();
  const incomeOf = new Map<string, boolean | undefined>();
  const add = (rows: CategoryAmount[], side: "real" | "previsto") => {
    for (const { group, income, subgroup, monthlyCents } of rows) {
      if (subgroup === null) continue;
      if (income !== undefined) incomeOf.set(group, income);
      const subs = groups.get(group) ?? groups.set(group, new Map()).get(group)!;
      const entry = subs.get(subgroup) ?? subs.set(subgroup, { real: 0, previsto: 0 }).get(subgroup)!;
      entry[side] += monthlyCents[index];
    }
  };
  add(real, "real");
  add(previsto, "previsto");

  const result: GroupVariance[] = [];
  for (const [group, subs] of groups) {
    const subgroups = [...subs]
      .filter(([, v]) => v.real !== 0 || v.previsto !== 0)
      .map(([subgroup, v]) => ({ subgroup, ...amounts(v.real, v.previsto) }));
    const income = incomeOf.get(group);
    if (subgroups.length > 0) result.push({ group, ...(income === undefined ? {} : { income }), ...sum(subgroups), subgroups });
  }
  return { groups: result, total: sum(result.filter((g) => !isIncome(g))) };
}

/** categoryVariance for a month of `year`: Real from the transactions, Previsto from the budget. */
export async function getCategoryVariance(db: Db, userId: UserId, year: number, month: MonthKey): Promise<CategoryVariance> {
  const [real, previsto] = await Promise.all([getRealAmounts(db, userId, year), getPrevistoAmounts(db, userId, year)]);
  return categoryVariance(real, previsto, MONTH_KEYS.indexOf(month));
}
