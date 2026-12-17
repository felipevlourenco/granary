import { and, between, count, eq, exists, isNotNull, isNull, lte, notExists, or, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { accounts, billItems, cardBills, cards, categories, investmentValues, transactions } from "../db/schema";
import { getBudgetMonth } from "./budget";
import { getRealByCategory } from "./category-amounts";
import type { Month } from "./closed-months";
import { monthDates } from "./reference-month";
import { ownedBy } from "./scope";

export async function getMonthChecklist(db: Db, userId: UserId, { year, month }: Month) {
  const [from, to] = monthDates(year, month - 1);
  const [unpaid, [{ n: archived }], [{ n: investments }], budget, real] = await Promise.all([
    db.select({ id: cardBills.id, code: cards.paymentMethodCode, name: cards.name }).from(cardBills)
      .innerJoin(cards, eq(cards.id, cardBills.cardId))
      .where(and(ownedBy(cards.userId, userId), eq(cardBills.month, from.slice(0, 7)), isNull(cardBills.paidBy),
        exists(db.select().from(billItems).where(eq(billItems.billId, cardBills.id)))))
      .orderBy(cards.name, cardBills.id),
    db.select({ n: count() }).from(transactions).innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(and(ownedBy(transactions.userId, userId), isNotNull(categories.archivedAt), between(transactions.date, from, to))),
    db.select({ n: count() }).from(accounts)
      .where(and(ownedBy(accounts.userId, userId), eq(accounts.type, "investment"), lte(accounts.openingDate, to),
        or(isNull(accounts.archivedAt), sql`to_char(${accounts.archivedAt}, 'YYYY-MM') > ${from.slice(0, 7)}`),
        notExists(db.select().from(investmentValues).where(and(eq(investmentValues.accountId, accounts.id), eq(investmentValues.year, year), eq(investmentValues.month, month)))))),
    getBudgetMonth(db, userId, year, month),
    getRealByCategory(db, userId, year),
  ]);
  return { unpaid, archived, investments, unbudgeted: budget.filter(({ categoryId, cents }) => cents === 0 && !!real[categoryId]?.[month - 1]).length };
}
