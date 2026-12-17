import { and, asc, between, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Currency } from "../currency";
import type { Db } from "../db/client";
import { accounts, cards, categories, categoryGroups, ledgerEntries, paymentMethods, transactions } from "../db/schema";
import { balanceWith, findAccount } from "./accounts";
import { MONTH_KEYS, type MonthKey, monthDates } from "./reference-month";
import { ownedBy } from "./scope";

// One account's month. For an account outside the budget (another currency, or only tracked) it is where its spending shows (T98).

export interface AccountView {
  account: { id: number; name: string; bankIcon: string | null; currency: Currency; trackingOnly: boolean; balanceCents: number };
  cards: string[]; // the cards paid from it: their purchases are part of its spending
  spent: { group: string; category: string; cents: number }[]; // the month's expenses, the biggest first
  spentCents: number;
  receivedCents: number; // the month's income
  entries: { transactionId: number; installment: number; installments: number; date: string; description: string; group: string; category: string; via: string; incoming: boolean; cents: number }[]; // the month's, newest first
}

/**
 * The month of one account and of the cards paid from it, counted as the budget counts (a parcela a month).
 * Money moved between accounts and bill payments is listed but not summed, as the Real sheet leaves transfers out.
 * Null for an unknown account, another person's, or a card's own (it shows under the account that pays it).
 */
export async function getAccountView(db: Db, userId: UserId, id: number, year: number, month: MonthKey, now = new Date()): Promise<AccountView | null> {
  const account = await findAccount(db, userId, id);
  if (!account || account.type === "card") return null;
  const paid = await db
    .select({ name: cards.name, accountId: cards.accountId })
    .from(cards)
    .innerJoin(paymentMethods, and(eq(paymentMethods.userId, cards.userId), eq(paymentMethods.code, cards.paysWith)))
    .where(and(ownedBy(cards.userId, userId), eq(paymentMethods.fromAccountId, id)))
    .orderBy(asc(cards.name));
  const ids = [id, ...paid.map((c) => c.accountId)];
  const [from, to] = monthDates(year, MONTH_KEYS.indexOf(month));
  const rows = await db
    .select({
      transactionId: ledgerEntries.transactionId,
      installment: ledgerEntries.installment,
      installments: transactions.installments,
      date: ledgerEntries.date,
      description: transactions.description,
      category: categories.name,
      group: categoryGroups.name,
      kind: categories.kind,
      accountId: ledgerEntries.accountId,
      via: accounts.name,
      cents: ledgerEntries.amountCents,
      arrivedCents: transactions.toAmountCents, // T129: what a transfer between currencies delivered
    })
    .from(ledgerEntries)
    .innerJoin(transactions, eq(transactions.id, ledgerEntries.transactionId))
    .innerJoin(categories, eq(categories.id, ledgerEntries.categoryId))
    .innerJoin(categoryGroups, eq(categoryGroups.id, categories.groupId))
    .innerJoin(accounts, eq(accounts.id, ledgerEntries.accountId))
    .where(and(eq(ledgerEntries.userId, userId), or(inArray(ledgerEntries.accountId, ids), inArray(ledgerEntries.toAccountId, ids)), between(ledgerEntries.date, from, to)))
    .orderBy(desc(sql`${ledgerEntries.date}`), desc(transactions.displayOrder), desc(ledgerEntries.transactionId));

  const own = rows.filter((r) => ids.includes(r.accountId));
  const spent = new Map<string, AccountView["spent"][number]>();
  for (const r of own.filter((r) => r.kind === "expense")) {
    const line = spent.get(`${r.group}/${r.category}`) ?? { group: r.group, category: r.category, cents: 0 };
    spent.set(`${r.group}/${r.category}`, { ...line, cents: line.cents + r.cents });
  }
  const total = (kind: "expense" | "income") => own.filter((r) => r.kind === kind).reduce((sum, r) => sum + r.cents, 0);
  return {
    account: { id, name: account.name, bankIcon: account.bankIcon, currency: account.currency, trackingOnly: account.trackingOnly, balanceCents: await balanceWith(db, id, account.openingBalanceCents, account.openingDate, now) },
    cards: paid.map((c) => c.name),
    spent: [...spent.values()].sort((a, b) => b.cents - a.cents || a.category.localeCompare(b.category, "pt-BR")),
    spentCents: total("expense"),
    receivedCents: total("income"),
    // Incoming: income, or money that arrives from an account that is not part of this view.
    entries: rows.map(({ accountId, kind, arrivedCents, ...r }) => {
      const incoming = kind === "income" || !ids.includes(accountId);
      return { ...r, incoming, cents: incoming && arrivedCents !== null ? arrivedCents : r.cents }; // the amount in this account's currency
    }),
  };
}
