import type { UserId } from "../auth";
import type { Currency } from "../currency";
import type { Db } from "../db/client";
import { notificationReads } from "../db/schema";
import { getAnalysisLines, paceOfMonth } from "./analysis";
import { dashboardAccounts, getAccountBalances, type AccountBalance } from "./balances";
import { getNextBills, monthOf, type DueBill } from "./cards";
import { MONTH_KEYS } from "./reference-month";
import { ownedBy } from "./scope";

type ItemBase = { id: string; name: string; href: string };
export type AttentionItem = ItemBase & (
  | { kind: "ahead" | "over"; cents: number }
  | { kind: "bill"; cents: number; currency: Currency; days: number }
  | { kind: "account"; cents: number; currency: Currency }
);

/** Current-month categories first (in pace order), then due dates and negative accounts. */
export async function getAttentionItems(
  db: Db, userId: UserId, now: Date, balances: AccountBalance[], bills: DueBill[],
): Promise<AttentionItem[]> {
  const year = now.getFullYear();
  const month = MONTH_KEYS[now.getMonth()];
  const pace = paceOfMonth(await getAnalysisLines(db, userId, year), now);
  const items: AttentionItem[] = [];

  for (const row of pace.elapsed === null ? [] : pace.rows) { // too early in the month to alert on a category
    if (row.status !== "over" && row.status !== "ahead") continue;
    items.push({
      id: `category-${row.categoryId}`,
      kind: row.status,
      name: row.subgroup,
      href: `/budget?year=${year}&month=${month}&view=real#categoria-${row.categoryId}`,
      cents: row.status === "over" ? row.realCents - row.previstoCents : row.realCents,
    });
  }

  for (const bill of bills.toSorted((a, b) => a.days - b.days)) {
    items.push({
      id: `bill-${bill.id}`,
      kind: "bill",
      name: bill.card,
      href: `/cartoes?card=${encodeURIComponent(bill.code)}#fatura-${bill.id}`,
      cents: bill.totalCents,
      currency: bill.currency,
      days: bill.days,
    });
  }

  for (const account of dashboardAccounts(balances)) {
    if (account.cents >= 0) continue;
    items.push({
      id: `account-${account.id}`,
      kind: "account",
      name: account.name,
      href: `/contas/${account.id}`,
      cents: account.cents,
      currency: account.currency,
    });
  }

  return items;
}

export type Alert = AttentionItem & { key: string; read: boolean };

/**
 * T194: the bell's alerts. A bill is one alert for good (its id is already per month); a category or an account that is still
 * in trouble is unread again the next month, and a category also when it goes from ahead of pace to over budget.
 */
export async function getAlerts(db: Db, userId: UserId, now: Date): Promise<Alert[]> {
  const [balances, bills, reads] = await Promise.all([
    getAccountBalances(db, userId, now),
    getNextBills(db, userId, now, { includeDueSoon: true }),
    db.select({ key: notificationReads.key }).from(notificationReads).where(ownedBy(notificationReads.userId, userId)),
  ]);
  const seen = new Set(reads.map((r) => r.key));
  const month = monthOf(now);
  return (await getAttentionItems(db, userId, now, balances, bills.dueSoon ?? [])).map((item) => {
    const key = item.kind === "bill" ? item.id : item.kind === "account" ? `${item.id}:${month}` : `${item.id}:${item.kind}:${month}`;
    return { ...item, key, read: seen.has(key) };
  });
}

/** Marks the unread alerts read, or only `key`: never one the person cannot currently see. */
export async function markAlertsRead(db: Db, userId: UserId, now: Date, key?: string): Promise<void> {
  const rows = (await getAlerts(db, userId, now))
    .filter((a) => !a.read && (key === undefined || a.key === key))
    .map((a) => ({ userId, key: a.key }));
  if (rows.length) await db.insert(notificationReads).values(rows).onConflictDoNothing();
}
