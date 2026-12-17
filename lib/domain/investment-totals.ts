import { lockLedger, touchesClosedMonth } from "./closed-months";
import { and, asc, eq } from "drizzle-orm";
import type { UserId } from "../auth";
import { CURRENCIES, type Currency } from "../currency";
import type { Db } from "../db/client";
import { accounts, investmentValues } from "../db/schema";
import { getContributionsByMonth } from "./contributions";
import { type Outcome, fail } from "./refusal";
import { ownedBy } from "./scope";

// T128: an investment is an account of the type "investment"; what it is worth is a value per month, typed by the person.

export interface AccountValue {
  id: number;
  name: string;
  currency: Currency;
  glyph: string | null;
  bankIcon: string | null;
  cents: number;
  asOf?: string; // "2026-11": the value is that month's, carried forward
}

export interface CurrencyTotal {
  currency: Currency;
  cents: number;
}

export interface InvestmentSummary {
  totals: CurrencyTotal[]; // one per currency present, never a mixed sum
  accounts: AccountValue[]; // zero values left out
}

/** The accounts with a value, and their total in each currency (EUR first). */
export function investmentSummary(values: AccountValue[]): InvestmentSummary {
  const shown = values.filter((a) => a.cents !== 0);
  return { totals: totalsOf(shown.map((a) => ({ currency: a.currency, cents: a.cents }))), accounts: shown };
}

/** Sums per currency, in the order of `CURRENCIES`, only the currencies present. */
export function totalsOf(amounts: CurrencyTotal[]): CurrencyTotal[] {
  return CURRENCIES.flatMap((currency) => {
    const of = amounts.filter((a) => a.currency === currency);
    return of.length === 0 ? [] : [{ currency, cents: of.reduce((sum, a) => sum + a.cents, 0) }];
  });
}

/** Months as one number, to compare them: year * 12 + month (0-11). */
const ordinal = (year: number, index: number) => year * 12 + index;
const ordinalOf = (date: Date) => ordinal(date.getFullYear(), date.getMonth());
const monthText = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;

interface Investment {
  id: number;
  name: string;
  currency: Currency;
  glyph: string | null;
  bankIcon: string | null;
  archivedAt: Date | null;
  expectedRate: number | null; // % a year (T131)
  values: Map<number, number>; // ordinal → cents
}

export interface InvestmentCell {
  cents: number | null; // Valor: null: nothing to show
  from?: string; // an estimate: the last typed value ("2026-11") carried forward, plus the month's aportes (T130)
  closed?: boolean; // archived by then: not editable
  aportes?: number; // T130: the month's transfers in minus out; left out when nothing moved
  rendimento?: number; // Valor − the month before − aportes; left out when there is no month before. 0 for an estimate
  percent?: number; // rendimento ÷ the month before, as a ratio (0.0123 = 1,23 %); left out under 1 in the currency
  before?: number; // the month before's Valor, with `rendimento` (T131)
}

/**
 * What an account shows in month `at`: its stored value; else, up to this month, the last one before it. Months ahead
 * show only what is stored. From the month it was archived on, nothing.
 */
function cell(account: Investment, at: number, now: number): InvestmentCell {
  if (account.archivedAt && at >= ordinalOf(account.archivedAt)) return { cents: null, closed: true };
  const stored = account.values.get(at);
  if (stored !== undefined) return { cents: stored };
  const before = at <= now ? [...account.values.keys()].filter((n) => n < at) : [];
  if (before.length === 0) return { cents: null };
  const last = Math.max(...before);
  return { cents: account.values.get(last)!, from: monthText(last) };
}

async function getInvestments(db: Db, userId: UserId): Promise<Investment[]> {
  const rows = await db
    .select({
      id: accounts.id,
      name: accounts.name,
      currency: accounts.currency,
      glyph: accounts.glyph,
      bankIcon: accounts.bankIcon,
      archivedAt: accounts.archivedAt,
      expectedRate: accounts.expectedRate,
      year: investmentValues.year,
      month: investmentValues.month,
      cents: investmentValues.balanceCents,
    })
    .from(accounts)
    .leftJoin(investmentValues, eq(investmentValues.accountId, accounts.id))
    .where(and(ownedBy(accounts.userId, userId), eq(accounts.type, "investment")))
    .orderBy(asc(accounts.sortOrder), asc(accounts.id));
  const found = new Map<number, Investment>();
  for (const { year, month, cents, expectedRate, ...account } of rows) {
    const investment = found.get(account.id) ?? found.set(account.id, { ...account, expectedRate: expectedRate === null ? null : Number(expectedRate), values: new Map() }).get(account.id)!;
    if (year !== null) investment.values.set(ordinal(year, month! - 1), cents!);
  }
  return [...found.values()];
}

/** Investments at the end of the reference month (ADR-004): each account's value, or the last one before it. Archived ones are out. */
export async function getInvestmentSummary(db: Db, userId: UserId, now = new Date()): Promise<InvestmentSummary> {
  const at = ordinalOf(now);
  return investmentSummary(
    (await getInvestments(db, userId))
      .filter((a) => !a.archivedAt)
      .flatMap(({ id, name, currency, glyph, bankIcon, ...a }) => {
        const { cents, from } = cell({ id, name, currency, glyph, bankIcon, ...a }, at, at);
        return cents === null ? [] : [{ id, name, currency, glyph, bankIcon, cents, ...(from ? { asOf: from } : {}) }];
      }),
  );
}

/** The value of each investment account today (the Contas list): null while it has none. */
export async function getInvestmentValues(db: Db, userId: UserId, now = new Date()): Promise<Map<number, { cents: number; asOf?: string } | null>> {
  const at = ordinalOf(now);
  const found = new Map<number, { cents: number; asOf?: string } | null>();
  for (const a of await getInvestments(db, userId)) {
    const { cents, from } = cell({ ...a, archivedAt: null }, at, at);
    found.set(a.id, cents === null ? null : { cents, ...(from ? { asOf: from } : {}) });
  }
  return found;
}

export interface InvestmentRow {
  id: number;
  name: string;
  currency: Currency;
  expectedRate: number | null; // % a year, for the interest view (T131)
  glyph: string | null;
  bankIcon: string | null;
  archived: boolean;
  cells: InvestmentCell[]; // 12 cells, Jan..Dez
}

export interface InvestmentYear {
  years: number[]; // with a value, plus this one
  rows: InvestmentRow[];
  totals: { currency: Currency; cells: InvestmentCell[] }[]; // from: set when every value in the month is carried
}

/**
 * One account's twelve months of `year` (T130). Valor is what was typed; an untyped month up to this one is the month before
 * plus its aportes (an estimate, `from`), so money that moved in but was not re-typed never reads as a loss. Rendimento is
 * Valor − the month before − aportes (0 for an estimate), left out without a month before; months ahead show only what is typed.
 */
function monthsOf(account: Investment, aportes: Map<number, number>, year: number, now: number): InvestmentCell[] {
  return monthsBetween(account, aportes, ordinal(year, 0), ordinal(year, 11), now);
}

/** The cells of months `from` to `to` (ordinals), by the rules of `monthsOf`. */
function monthsBetween(account: Investment, aportes: Map<number, number>, from: number, to: number, now: number): InvestmentCell[] {
  const typed = [...account.values.keys()];
  const first = typed.length ? Math.min(...typed) : Infinity;
  const closedAt = account.archivedAt ? ordinalOf(account.archivedAt) : Infinity;
  const cells: InvestmentCell[] = [];
  let before: number | null = null; // the month before's Valor, null when there is none
  let lastTyped = "";
  for (let at = Math.min(first, from); at <= to; at++) {
    let c: InvestmentCell;
    const moved = aportes.get(at) ?? 0;
    if (at >= closedAt) {
      before = null;
      c = { cents: null, closed: true };
    } else if (account.values.has(at)) {
      const stored = account.values.get(at)!;
      c = { cents: stored, ...(moved ? { aportes: moved } : {}), ...(before === null ? {} : { rendimento: stored - before - moved, before }) };
      lastTyped = monthText(at);
      before = stored;
    } else if (at <= now && before !== null) {
      const estimate: number = before + moved;
      c = { cents: estimate, from: lastTyped, ...(moved ? { aportes: moved } : {}), rendimento: 0, before };
      before = estimate;
    } else {
      c = { cents: null, ...(moved ? { aportes: moved } : {}) };
      before = null;
    }
    if (c.rendimento !== undefined && c.cents !== null) {
      const base: number = c.cents - c.rendimento - (c.aportes ?? 0);
      if (Math.abs(base) >= 100) c.percent = c.rendimento / base;
    }
    if (at >= from) cells.push(c);
  }
  return cells;
}

/** The Evolução table of `year`. An archived account has a row only in a year it still shows a value. */
export async function getInvestmentYear(db: Db, userId: UserId, year: number, now = new Date()): Promise<InvestmentYear> {
  const [all, aportes] = await Promise.all([getInvestments(db, userId), getContributionsByMonth(db, userId)]);
  const rows = all
    .map((a): InvestmentRow => ({ id: a.id, name: a.name, currency: a.currency, expectedRate: a.expectedRate, glyph: a.glyph, bankIcon: a.bankIcon, archived: !!a.archivedAt, cells: monthsOf(a, aportes.get(a.id) ?? new Map(), year, ordinalOf(now)) }))
    .filter((r) => !r.archived || r.cells.some((c) => c.cents !== null));
  const totals = CURRENCIES.flatMap((currency) => {
    const of = rows.filter((r) => r.currency === currency);
    if (of.length === 0) return [];
    const cells = Array.from({ length: 12 }, (_, i): InvestmentCell => {
      const here = of.map((r) => r.cells[i]);
      const shown = here.filter((c) => c.cents !== null);
      const sum = (pick: (c: InvestmentCell) => number | undefined) => {
        const values = here.map(pick).filter((v): v is number => v !== undefined);
        return values.length ? values.reduce((s, v) => s + v, 0) : undefined;
      };
      const [aportesSum, rendimentoSum] = [sum((c) => c.aportes), sum((c) => c.rendimento)];
      return {
        cents: shown.length === 0 ? null : shown.reduce((s, c) => s + c.cents!, 0),
        ...(shown.length > 0 && shown.every((c) => c.from) ? { from: shown[0].from } : {}),
        ...(aportesSum !== undefined ? { aportes: aportesSum } : {}),
        ...(rendimentoSum !== undefined ? { rendimento: rendimentoSum } : {}),
      };
    });
    return [{ currency, cells }];
  });
  const years = new Set([now.getFullYear(), ...all.flatMap((a) => [...a.values.keys()].map((n) => Math.floor(n / 12)))]);
  return { years: [...years].sort((a, b) => a - b), rows, totals };
}

/** One month's value; null removes it, so the month carries the one before again. Only an investment account of yours. */
export async function setInvestmentValue(db: Db, userId: UserId, id: number, year: number, month: number, cents: number | null): Promise<Outcome> {
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    const account = (await getInvestments(tx, userId)).find((a) => a.id === id);
    if (!account) return fail("notFound");
    if (account.archivedAt && ordinal(year, month - 1) >= ordinalOf(account.archivedAt)) return fail("archived");
    if (await touchesClosedMonth(tx, userId, [{ year, month }])) return fail("monthClosed");
    const at = and(eq(investmentValues.accountId, id), eq(investmentValues.year, year), eq(investmentValues.month, month));
    if (cents === null) await tx.delete(investmentValues).where(at);
    else
      await tx
        .insert(investmentValues)
        .values({ accountId: id, year, month, balanceCents: cents })
        .onConflictDoUpdate({ target: [investmentValues.accountId, investmentValues.year, investmentValues.month], set: { balanceCents: cents } });
    return { ok: true };
  });
}

/** One account in one month of the series (T132). */
export interface SeriesPoint {
  valor: number;
  estimated: boolean; // untyped: the month before plus its aportes
  aportes: number;
  rendimento: number | null; // null: no month before
  putIn: number; // what was put in so far: the first typed value plus the aportes after that month
}

export interface InvestmentSeries {
  months: string[]; // "2026-12", oldest first, the last one is the reference month
  accounts: { id: number; name: string; currency: Currency; glyph: string | null; bankIcon: string | null; archived: boolean; points: (SeriesPoint | null)[] }[];
}

/**
 * Every investment account month by month up to the reference month, for the charts: `range` "12" is the last twelve months,
 * "all" starts at the first value ever typed. A month before an account's first value has no point; an archived one stops.
 */
export async function getInvestmentSeries(db: Db, userId: UserId, now = new Date(), range: "12" | "all" = "12"): Promise<InvestmentSeries> {
  const [all, aportes] = await Promise.all([getInvestments(db, userId), getContributionsByMonth(db, userId)]);
  const end = ordinalOf(now);
  const firsts = all.flatMap((a) => (a.values.size ? [Math.min(...a.values.keys())] : []));
  const start = range === "12" || firsts.length === 0 ? end - 11 : Math.min(end, ...firsts);
  const accountsOut = all.map((a) => {
    const moves = aportes.get(a.id) ?? new Map<number, number>();
    const first = a.values.size ? Math.min(...a.values.keys()) : Infinity;
    const cells = monthsBetween(a, moves, start, end, end);
    let putIn = a.values.get(first) ?? 0;
    for (let at = first + 1; at < start; at++) putIn += moves.get(at) ?? 0;
    const points = cells.map((c, i): SeriesPoint | null => {
      const at = start + i;
      if (at > first && at >= start) putIn += moves.get(at) ?? 0;
      return c.cents === null ? null : { valor: c.cents, estimated: !!c.from, aportes: c.aportes ?? 0, rendimento: c.rendimento ?? null, putIn };
    });
    return { id: a.id, name: a.name, currency: a.currency, glyph: a.glyph, bankIcon: a.bankIcon, archived: !!a.archivedAt, points };
  }).filter((a) => a.points.some((p) => p !== null));
  return { months: Array.from({ length: end - start + 1 }, (_, i) => monthText(start + i)), accounts: accountsOut };
}

/** True when the person has an investment account that is not archived: the Painel card offers to create the first one when not. */
export async function hasInvestmentAccounts(db: Db, userId: UserId): Promise<boolean> {
  return (await getInvestments(db, userId)).some((a) => !a.archivedAt);
}
