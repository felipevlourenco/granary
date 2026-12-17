// The numbers behind Painel's cards, from what the page already reads. Pure and free of the database.
import { CURRENCIES, type Currency } from "../currency";
import type { AnalysisIncome, AnalysisLine } from "./analysis";
import { type AccountBalance, dashboardAccounts } from "./balances";
import type { NextBills } from "./cards";
import { type CategoryTotals, isIncome } from "./category-totals";
import { PACE_FROM_DAY, paceStatus } from "./pace";

export type MonthPhase = "past" | "current" | "future";
export type MonthVerdict = "noPlan" | "closedOver" | "closedUnder" | "over" | "tight" | "onPace";

export interface MonthSummary {
  spentCents: number;
  plannedCents: number;
  incomeCents: number;
  balanceCents: number; // income − spent
  remainingCents: number; // plan − spent: negative = over
  phase: MonthPhase;
  plannedToDateCents: number; // the plan spread evenly over the days: all of it once past, none before the month
  daysLeft: number; // after today
  verdict: MonthVerdict;
}

/** Month `monthIndex` (0 = Jan) of `year`: what was spent of the expense plan, and whether that is fine. */
export function monthSummary(lines: AnalysisLine[], income: AnalysisIncome, year: number, monthIndex: number, now: Date): MonthSummary {
  const spentCents = lines.reduce((sum, l) => sum + l.real[monthIndex], 0);
  const plannedCents = lines.reduce((sum, l) => sum + l.previsto[monthIndex], 0);
  const incomeCents = income.real[monthIndex];
  const months = year * 12 + monthIndex - (now.getFullYear() * 12 + now.getMonth());
  const phase: MonthPhase = months < 0 ? "past" : months > 0 ? "future" : "current";
  const days = new Date(year, monthIndex + 1, 0).getDate();
  const passed = phase === "past" ? days : phase === "future" ? 0 : now.getDate();

  const verdict = (): MonthVerdict => {
    if (plannedCents <= 0) return "noPlan";
    if (phase === "past") return spentCents > plannedCents ? "closedOver" : "closedUnder";
    if (spentCents > plannedCents) return "over";
    const elapsed = phase === "current" && passed >= PACE_FROM_DAY ? passed / days : null;
    return paceStatus(lines, monthIndex, elapsed) === "ahead" ? "tight" : "onPace";
  };

  return {
    spentCents,
    plannedCents,
    incomeCents,
    balanceCents: incomeCents - spentCents,
    remainingCents: plannedCents - spentCents,
    phase,
    plannedToDateCents: Math.round((plannedCents * passed) / days),
    daysLeft: days - passed,
    verdict: verdict(),
  };
}

export interface IncomeShares {
  incomeCents: number;
  groups: { group: string; cents: number; share: number | null }[]; // expense groups; share of income, null without income
  keptCents: number;
  deficitCents: number; // spent above income; one of the two is always 0
}

/** Where the month's income went, by expense group. A group with a net refund keeps its negative amount. */
export function incomeShares(totals: CategoryTotals): IncomeShares {
  const incomeCents = totals.groups.filter(isIncome).reduce((sum, g) => sum + g.totalCents, 0);
  const groups = totals.groups
    .filter((g) => !isIncome(g))
    .map((g) => ({ group: g.group, cents: g.totalCents, share: incomeCents > 0 ? g.totalCents / incomeCents : null }));
  const left = incomeCents - totals.totalCents;
  return { incomeCents, groups, keptCents: Math.max(left, 0), deficitCents: Math.max(-left, 0) };
}

export interface Available {
  currency: Currency;
  accountsCents: number;
  billsCents: number;
  availableCents: number;
}

/** Per currency, never added together: the accounts' balances minus the next card bills. Tracking-only accounts and their bills are out. */
export function availableByCurrency(accounts: AccountBalance[], bills: NextBills): Available[] {
  const counted = dashboardAccounts(accounts).filter((a) => !a.trackingOnly);
  const due = bills.totals.filter((t) => !t.tracked);
  return CURRENCIES.flatMap((currency) => {
    const own = counted.filter((a) => a.currency === currency);
    const owed = due.filter((t) => t.currency === currency);
    if (own.length === 0 && owed.length === 0) return [];
    const accountsCents = own.reduce((sum, a) => sum + a.cents, 0);
    const billsCents = owed.reduce((sum, t) => sum + t.totalCents, 0);
    return [{ currency, accountsCents, billsCents, availableCents: accountsCents - billsCents }];
  });
}
