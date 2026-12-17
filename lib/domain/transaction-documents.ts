import { and, asc, between, eq, inArray, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { categories, documents, invoiceTransactions, invoices, realEntries, transactions } from "../db/schema";
import { lockLedger } from "./closed-months";
import { payable } from "./invoices";
import { fail, type Outcome } from "./refusal";
import { ownedBy } from "./scope";

// T189: a PDF on a transaction is a receipt (T187) that the transaction pays with nothing allocated. A transaction gets one receipt, made
// on its first PDF and reused for the next, so "attached to a transaction" and "attached to an invoice" are one mechanism. None of it
// touches a ledger amount, so it is allowed in a closed month (and never unlocks one), like every link.

export interface TransactionDocument {
  id: string;
  name: string;
  sizeBytes: number;
}

const readyDocument = eq(documents.state, "ready");

/** The ready PDFs of each transaction (through the invoices it pays), one query, no bytes. A document shows once whatever its links. */
export async function getTransactionDocuments(db: Db, userId: UserId, transactionIds: number[]): Promise<Map<number, TransactionDocument[]>> {
  const found = new Map<number, TransactionDocument[]>();
  if (!transactionIds.length) return found;
  const rows = await db
    .selectDistinct({ transactionId: invoiceTransactions.transactionId, id: documents.id, name: documents.filename, sizeBytes: documents.byteSize, createdAt: documents.createdAt })
    .from(invoiceTransactions)
    .innerJoin(documents, and(eq(documents.invoiceId, invoiceTransactions.invoiceId), eq(documents.userId, invoiceTransactions.userId)))
    .where(and(ownedBy(invoiceTransactions.userId, userId), inArray(invoiceTransactions.transactionId, transactionIds), readyDocument))
    .orderBy(asc(documents.createdAt), asc(documents.filename), asc(documents.id));
  for (const { transactionId, ...doc } of rows) found.set(transactionId, [...(found.get(transactionId) ?? []), doc]);
  return found;
}

/** Which of these transactions can hold a receipt: an expense that left the person's own money (the same rule a payment follows). */
export async function getAttachableTransactions(db: Db, userId: UserId, transactionIds: number[]): Promise<Set<number>> {
  if (!transactionIds.length) return new Set();
  const rows = await db.select({ id: transactions.id, amountCents: transactions.amountCents, kind: categories.kind, role: categories.role }).from(transactions)
    .innerJoin(categories, and(eq(categories.id, transactions.categoryId), eq(categories.userId, transactions.userId)))
    .where(and(ownedBy(transactions.userId, userId), inArray(transactions.id, transactionIds)));
  return new Set(rows.filter((r) => payable(r, r.amountCents)).map((r) => r.id));
}

/**
 * Puts a ready document on a transaction, as a receipt it pays. Idempotent for the same transaction; a document already on something
 * else is refused (detach it there first), as is an unready one. The receipt is the transaction's description, and is made on demand.
 */
export async function attachDocumentToTransaction(db: Db, userId: UserId, transactionId: number, documentId: string, now = new Date()): Promise<Outcome> {
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    const [paid] = await tx.select({ description: transactions.description, amountCents: transactions.amountCents, kind: categories.kind, role: categories.role }).from(transactions)
      .innerJoin(categories, and(eq(categories.id, transactions.categoryId), eq(categories.userId, transactions.userId)))
      .where(and(eq(transactions.id, transactionId), ownedBy(transactions.userId, userId)));
    if (!paid) return fail("transactionNotFound");
    if (!payable(paid, paid.amountCents)) return fail("transactionNotPayable");
    const [doc] = await tx.select({ state: documents.state, invoiceId: documents.invoiceId }).from(documents).where(and(eq(documents.id, documentId), ownedBy(documents.userId, userId)));
    if (!doc) return fail("documentNotFound");

    const [receipt] = await tx.select({ id: invoices.id }).from(invoiceTransactions)
      .innerJoin(invoices, and(eq(invoices.id, invoiceTransactions.invoiceId), eq(invoices.userId, invoiceTransactions.userId)))
      .where(and(ownedBy(invoiceTransactions.userId, userId), eq(invoiceTransactions.transactionId, transactionId), eq(invoices.kind, "receipt")))
      .orderBy(asc(invoices.id)).limit(1);
    if (doc.invoiceId !== null) return receipt?.id === doc.invoiceId ? { ok: true } : fail("documentAttached");
    if (doc.state !== "ready") return fail("documentNotReady");

    let invoiceId = receipt?.id;
    if (invoiceId === undefined) {
      [{ id: invoiceId }] = await tx.insert(invoices).values({ userId, kind: "receipt", title: paid.description.slice(0, 200), createdAt: now, updatedAt: now }).returning({ id: invoices.id });
      await tx.insert(invoiceTransactions).values({ userId, invoiceId, transactionId, allocatedCents: 0 });
    }
    await tx.update(documents).set({ invoiceId, updatedAt: now }).where(eq(documents.id, documentId));
    return { ok: true };
  });
}

// ---- the budget's actual cells ----

/** How many ready documents each actual holds: category id → 12 months (Jan..Dez). Read from the real_entries view, so a card purchase counts in each parcela's month. */
export async function getActualDocumentCounts(db: Db, userId: UserId, year: number): Promise<Record<number, number[]>> {
  const month = sql<number>`cast(substr(${realEntries.date}, 6, 2) as integer)`;
  const rows = await db
    .select({ categoryId: realEntries.categoryId, month, n: sql<number>`count(distinct ${documents.id})::int` })
    .from(realEntries)
    .innerJoin(invoiceTransactions, and(eq(invoiceTransactions.transactionId, realEntries.transactionId), eq(invoiceTransactions.userId, realEntries.userId)))
    .innerJoin(documents, and(eq(documents.invoiceId, invoiceTransactions.invoiceId), eq(documents.userId, invoiceTransactions.userId)))
    .where(and(ownedBy(realEntries.userId, userId), between(realEntries.date, `${year}-01-01`, `${year}-12-31`), readyDocument))
    .groupBy(realEntries.categoryId, month);
  const counts: Record<number, number[]> = {};
  for (const { categoryId, month: m, n } of rows) (counts[categoryId] ??= Array(12).fill(0))[m - 1] = n;
  return counts;
}

export interface CellTransaction {
  transactionId: number;
  description: string;
  date: string;
  amountCents: number;
  documents: TransactionDocument[];
}

/** What stands behind one actual cell that has documents: its transactions (a parcela at its own amount and month), each with its documents. */
export async function getCellDocuments(db: Db, userId: UserId, categoryId: number, year: number, month: number): Promise<CellTransaction[]> {
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const to = `${year}-${String(month).padStart(2, "0")}-31`;
  const entries = await db
    .select({ transactionId: realEntries.transactionId, date: realEntries.date, amountCents: realEntries.amountCents, description: transactions.description })
    .from(realEntries)
    .innerJoin(transactions, and(eq(transactions.id, realEntries.transactionId), eq(transactions.userId, realEntries.userId)))
    .where(and(ownedBy(realEntries.userId, userId), eq(realEntries.categoryId, categoryId), between(realEntries.date, from, to)))
    .orderBy(asc(realEntries.date), asc(realEntries.transactionId));
  const byTransaction = await getTransactionDocuments(db, userId, [...new Set(entries.map((e) => e.transactionId))]);
  return entries.filter((e) => byTransaction.has(e.transactionId)).map((e) => ({ ...e, documents: byTransaction.get(e.transactionId)! }));
}
