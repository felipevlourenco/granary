import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { accounts, billItems, cardBills, cards, categories, paymentMethods } from "../db/schema";
import { TRANSFER_METHOD } from "../schemas/payment-method.schema";
import { transactionInvoiceLinks } from "./invoices";
import { parcelas } from "./parcelas";
import { ownedBy } from "./scope";
import type { UndoSnapshot } from "./transaction-undo-token";

const billIdentity = { id: cardBills.id, cardId: cardBills.cardId, month: cardBills.month };

export async function transactionBillGraph(db: Db, userId: UserId, id: number): Promise<UndoSnapshot["graph"]> {
  const items = await db.select({ bill: billIdentity, installment: billItems.installment, amountCents: billItems.amountCents })
    .from(billItems)
    .innerJoin(cardBills, eq(cardBills.id, billItems.billId))
    .where(eq(billItems.transactionId, id))
    .orderBy(asc(billItems.installment));
  const [payment] = await db.select(billIdentity).from(cardBills)
    .innerJoin(cards, eq(cards.id, cardBills.cardId))
    .where(and(eq(cardBills.paidBy, id), ownedBy(cards.userId, userId)));
  return { items, payment: payment ?? null, invoices: await transactionInvoiceLinks(db, userId, id) };
}

export async function undoReferences(db: Db, userId: UserId, row: UndoSnapshot["row"]): Promise<UndoSnapshot["references"] | null> {
  const [category] = await db.select({ groupId: categories.groupId, kind: categories.kind, role: categories.role })
    .from(categories).where(and(eq(categories.id, row.categoryId), ownedBy(categories.userId, userId))).for("share");
  const [method] = await db.select({ kind: paymentMethods.kind, fromAccountId: paymentMethods.fromAccountId, toAccountId: paymentMethods.toAccountId })
    .from(paymentMethods)
    .where(and(eq(paymentMethods.code, row.paymentMethodCode), ownedBy(paymentMethods.userId, userId))).for("share");
  if (!category || !method) return null;
  const legs = row.paymentMethodCode === TRANSFER_METHOD ? row : method;
  const ids = [...new Set([legs.fromAccountId, legs.toAccountId].filter((id) => id !== null))];
  const references = ids.length ? await db.select({
    id: accounts.id, currency: accounts.currency, type: accounts.type, openingDate: accounts.openingDate, trackingOnly: accounts.trackingOnly,
  }).from(accounts).where(and(ownedBy(accounts.userId, userId), inArray(accounts.id, ids))).orderBy(asc(accounts.id)).for("share") : [];
  return references.length === ids.length ? { category, method, accounts: references } : null;
}

/** Check current placement while preserving the original cents in each installment. */
export async function checkUndoItems(db: Db, userId: UserId, { row, graph }: UndoSnapshot): Promise<"mapping" | "paid" | null> {
  const [card] = await db.select({ id: cards.id, startsOn: cards.startsOn }).from(cards)
    .where(and(eq(cards.paymentMethodCode, row.paymentMethodCode), ownedBy(cards.userId, userId))).for("share");
  const expected = card && row.date >= card.startsOn ? parcelas(row.date, row.amountCents, row.installments) : [];
  if (expected.length !== graph.items.length) return "mapping";
  if (!graph.items.length) return null;

  const bills = await db.select({ ...billIdentity, paidBy: cardBills.paidBy }).from(cardBills)
    .where(inArray(cardBills.id, graph.items.map((item) => item.bill.id))).orderBy(asc(cardBills.id)).for("update");
  for (const [index, item] of graph.items.entries()) {
    const current = bills.find((bill) => bill.id === item.bill.id);
    if (!current || current.cardId !== card?.id || current.cardId !== item.bill.cardId ||
        current.month !== item.bill.month || current.month !== expected[index].month ||
        item.installment !== expected[index].installment) return "mapping";
    if (current.paidBy !== null) return "paid";
  }
  return null;
}

export async function sameUndoGraph(db: Db, userId: UserId, row: UndoSnapshot["row"], snapshot: UndoSnapshot) {
  return isDeepStrictEqual(row, snapshot.row) &&
    isDeepStrictEqual(await transactionBillGraph(db, userId, row.id), snapshot.graph);
}
