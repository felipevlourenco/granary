import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { getAccountBalances } from "../domain/balances";
import { getBudgetYear } from "../domain/budget";
import { getRealByCategory } from "../domain/category-amounts";
import { getInvestmentValues } from "../domain/investment-totals";
import { getInvoices } from "../domain/invoices";
import { InvalidBackup } from "./archive";

const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const transferSchema = z.object({
  dataset: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  ownerKey: hash,
  cutoff: z.iso.datetime(),
  day: z.iso.date(),
  months: z.array(z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), balances: hash, investments: hash, budget: hash })).min(1).max(2400),
  invoices: hash,
}).strict();

export type Transfer = z.infer<typeof transferSchema>;
const digest = (rows: unknown) => createHash("sha256").update(JSON.stringify(rows)).digest("hex");
const ordinal = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)) - 1;

export async function collectParity(db: Db, owner: UserId, day: string) {
  // Read the same finance queries that drive the app. Use the complete month range, including future installments.
  const dates = await db.select({
    first: sql<string>`least(min(periods.day), ${day})`,
    last: sql<string>`greatest(max(periods.day), ${day})`,
  }).from(sql`(
    SELECT opening_date AS day FROM accounts WHERE user_id = ${owner}
    UNION ALL SELECT date FROM transactions WHERE user_id = ${owner}
    UNION ALL SELECT date FROM real_entries WHERE user_id = ${owner}
    UNION ALL SELECT make_date(v.year, v.month, 1)::text FROM investment_values v
      JOIN accounts a ON a.id = v.account_id WHERE a.user_id = ${owner}
    UNION ALL SELECT make_date(year, month, 1)::text FROM budget_entries WHERE user_id = ${owner}
  ) AS periods`);
  const { first, last } = dates[0];
  const start = ordinal(first), end = ordinal(last);
  if (!z.iso.date().safeParse(first).success || !z.iso.date().safeParse(last).success || end < start || end - start >= 2400) {
    throw new InvalidBackup("Invalid finance history range");
  }

  const months = [];
  let previousYear: number | undefined;
  let planned: Awaited<ReturnType<typeof getBudgetYear>> = [];
  let actual: Awaited<ReturnType<typeof getRealByCategory>> = {};
  for (let period = start; period <= end; period++) {
    const year = Math.floor(period / 12), month = period % 12;
    const date = new Date(2000, month, 1, 12);
    date.setFullYear(year);
    if (year !== previousYear) {
      // Payment frequency does not enter the financial totals and may be absent on older web databases.
      planned = await getBudgetYear(db, owner, year, { includePaidOnce: false });
      actual = await getRealByCategory(db, owner, year);
      previousYear = year;
    }
    const balances = await getAccountBalances(db, owner, date);
    const investments = await getInvestmentValues(db, owner, date);
    months.push({
      month: `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}`,
      balances: digest(balances.map(({ id, currency, cents }) => [id, currency, cents]).sort(([a], [b]) => Number(a) - Number(b))),
      investments: digest([...investments].sort(([a], [b]) => a - b)),
      budget: digest([
        planned.map((line) => [line.categoryId, line.months[month]]).sort(([a], [b]) => a - b),
        Object.entries(actual).map(([id, values]) => [id, values[month]]),
      ]),
    });
  }
  const bills = await getInvoices(db, owner, day);
  return {
    months,
    invoices: digest(bills.map((invoice) => [
      invoice.id, invoice.allocatedCents, invoice.outstandingCents, invoice.status, invoice.overdue, invoice.linkedTransactions,
    ])),
  };
}

export async function verifyParity(db: Db, owner: UserId, expected: Transfer) {
  const actual = await collectParity(db, owner, expected.day);
  if (actual.invoices !== expected.invoices) throw new InvalidBackup("Invoice totals differ");
  if (actual.months.length !== expected.months.length) throw new InvalidBackup("Finance history range differs");
  for (const [index, month] of actual.months.entries()) {
    const source = expected.months[index];
    if (month.month !== source.month) throw new InvalidBackup("Finance history months differ");
    for (const area of ["balances", "investments", "budget"] as const) {
      if (month[area] !== source[area]) throw new InvalidBackup(`Transfer ${area} differ for ${month.month}`);
    }
  }
}
