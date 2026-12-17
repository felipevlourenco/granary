import { and, asc, desc, eq, ilike, inArray, notExists, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { budgetEntries, categories, categoryGroups, documents, invoiceTransactions, invoices, transactions } from "../db/schema";
import { getInvoices, type InvoiceView } from "./invoices";
import { ownedBy } from "./scope";
import type { TransactionDocument } from "./transaction-documents";

// T190: what the budget's planned cells show of the invoices planned in them. An invoice belongs to a cell (category, year, month) for
// good: paying it in another month moves the actual there, never the plan. Reads only; the writes are in invoices.ts.

export interface CellRef {
  categoryId: number;
  year: number;
  month: number; // 1-12
}

export interface InvoicePayment {
  transactionId: number;
  description: string;
  date: string;
  allocatedCents: number;
}

export interface CellInvoice extends InvoiceView {
  payments: InvoicePayment[];
  documents: TransactionDocument[];
}

export interface CellInvoices {
  plannedCents: number;
  invoices: CellInvoice[];
  /** Expected, and still owed, over the invoices that count (not cancelled; a settled one owes nothing). */
  expectedCents: number;
  outstandingCents: number;
}

/** The invoices planned in one cell, with what pays them and their PDFs: five queries however many there are. */
export async function getCellInvoices(db: Db, userId: UserId, cell: CellRef, today: string): Promise<CellInvoices> {
  const [planned] = await db.select({ cents: budgetEntries.amountCents }).from(budgetEntries)
    .where(and(ownedBy(budgetEntries.userId, userId), eq(budgetEntries.categoryId, cell.categoryId), eq(budgetEntries.year, cell.year), eq(budgetEntries.month, cell.month)));
  const found = await db.select({ id: invoices.id }).from(invoices)
    .where(and(ownedBy(invoices.userId, userId), eq(invoices.kind, "invoice"), eq(invoices.categoryId, cell.categoryId), eq(invoices.year, cell.year), eq(invoices.month, cell.month)));
  const rows = await getInvoiceDetails(db, userId, found.map((r) => r.id), today);
  const counted = rows.filter((r) => r.status !== "cancelled");
  return {
    plannedCents: planned?.cents ?? 0,
    invoices: rows,
    expectedCents: counted.reduce((sum, r) => sum + (r.expectedCents ?? 0), 0),
    outstandingCents: counted.reduce((sum, r) => sum + r.outstandingCents, 0),
  };
}

/** These invoices (the person's own), due first, each with what pays it and its PDFs: a few queries however many there are. */
export async function getInvoiceDetails(db: Db, userId: UserId, ids: number[], today: string): Promise<CellInvoice[]> {
  const views = await getInvoices(db, userId, today, { ids });
  if (!views.length) return [];
  const viewIds = views.map((v) => v.id);
  const [pays, docs] = await Promise.all([
    db.select({ invoiceId: invoiceTransactions.invoiceId, transactionId: transactions.id, description: transactions.description, date: transactions.date, allocatedCents: invoiceTransactions.allocatedCents })
      .from(invoiceTransactions)
      .innerJoin(transactions, and(eq(transactions.id, invoiceTransactions.transactionId), eq(transactions.userId, invoiceTransactions.userId)))
      .where(and(ownedBy(invoiceTransactions.userId, userId), inArray(invoiceTransactions.invoiceId, viewIds)))
      .orderBy(asc(transactions.date), asc(transactions.id)),
    db.select({ invoiceId: documents.invoiceId, id: documents.id, name: documents.filename, sizeBytes: documents.byteSize })
      .from(documents)
      .where(and(ownedBy(documents.userId, userId), inArray(documents.invoiceId, viewIds), eq(documents.state, "ready")))
      .orderBy(asc(documents.createdAt), asc(documents.filename), asc(documents.id)),
  ]);
  return views.map((v): CellInvoice => ({
    ...v,
    payments: pays.filter((p) => p.invoiceId === v.id).map(({ transactionId, description, date, allocatedCents }) => ({ transactionId, description, date, allocatedCents })),
    documents: docs.filter((d) => d.invoiceId === v.id).map(({ id, name, sizeBytes }) => ({ id, name, sizeBytes })),
  }));
}

/** How many invoices that are still alive (not cancelled) are planned in each cell of `year`: category id → 12 months. For the grid's indicator. */
export async function getInvoiceCellCounts(db: Db, userId: UserId, year: number): Promise<Record<number, number[]>> {
  const rows = await db.select({ categoryId: invoices.categoryId, month: invoices.month, n: sql<number>`count(*)::int` }).from(invoices)
    .where(and(ownedBy(invoices.userId, userId), eq(invoices.kind, "invoice"), eq(invoices.year, year), sql`${invoices.cancelledAt} IS NULL`))
    .groupBy(invoices.categoryId, invoices.month);
  const counts: Record<number, number[]> = {};
  for (const { categoryId, month, n } of rows) if (categoryId !== null && month !== null) (counts[categoryId] ??= Array(12).fill(0))[month - 1] = n;
  return counts;
}

export interface PaymentCandidate {
  id: number;
  description: string;
  date: string;
  amountCents: number;
  /** What no invoice has taken yet: the most this transaction can still pay. */
  availableCents: number;
  category: string;
  /** Same category, or it fits what is owed, or it is close to the due date: offered first, never linked without a confirmation. */
  suggested: boolean;
}

const dayNumber = (iso: string) => Math.floor(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000);

/**
 * Expenses that can still pay some of an invoice (an expense of the person's own money with something no invoice has taken), the newest
 * 200 matching `query` (description), the likelier first: same category, then what fits the outstanding amount, then near the due date.
 */
export async function findPaymentCandidates(db: Db, userId: UserId, invoiceId: number, query: string, today: string): Promise<PaymentCandidate[]> {
  const [invoice] = await db.select().from(invoices).where(and(eq(invoices.id, invoiceId), ownedBy(invoices.userId, userId), eq(invoices.kind, "invoice")));
  if (!invoice) return [];
  const [{ cents }] = await db.select({ cents: sql<number>`coalesce(sum(${invoiceTransactions.allocatedCents}), 0)::bigint` }).from(invoiceTransactions)
    .where(and(ownedBy(invoiceTransactions.userId, userId), eq(invoiceTransactions.invoiceId, invoiceId)));
  const owed = Math.max((invoice.expectedCents ?? 0) - Number(cents), 0);
  const taken = sql<number>`coalesce((select sum(${invoiceTransactions.allocatedCents}) from ${invoiceTransactions} where ${invoiceTransactions.userId} = ${transactions.userId} and ${invoiceTransactions.transactionId} = ${transactions.id}), 0)::bigint`;
  const text = query.trim().slice(0, 120).replace(/[\\%_]/g, "\\$&");
  const rows = await db
    .select({ id: transactions.id, description: transactions.description, date: transactions.date, amountCents: transactions.amountCents, categoryId: transactions.categoryId, category: categories.name, group: categoryGroups.name, taken })
    .from(transactions)
    .innerJoin(categories, and(eq(categories.id, transactions.categoryId), eq(categories.userId, transactions.userId)))
    .innerJoin(categoryGroups, eq(categoryGroups.id, categories.groupId))
    .where(and(
      ownedBy(transactions.userId, userId),
      eq(categories.kind, "expense"),
      sql`${categories.role} IS NULL`,
      sql`${transactions.amountCents} > 0`,
      text ? ilike(transactions.description, `%${text}%`) : undefined,
      notExists(db.select({ one: sql`1` }).from(invoiceTransactions).where(and(eq(invoiceTransactions.userId, transactions.userId), eq(invoiceTransactions.transactionId, transactions.id), eq(invoiceTransactions.invoiceId, invoiceId)))),
    ))
    .orderBy(desc(transactions.date), desc(transactions.id))
    .limit(200);
  const anchor = dayNumber(invoice.dueDate ?? invoice.issueDate ?? today);
  return rows
    .map((r) => ({ r, available: r.amountCents - Number(r.taken) }))
    .filter(({ available }) => available > 0)
    .map(({ r, available }) => {
      const score = (r.categoryId === invoice.categoryId ? 4 : 0) + (available >= owed && owed > 0 && r.amountCents <= owed * 2 ? 2 : 0) + (Math.abs(dayNumber(r.date) - anchor) <= 45 ? 1 : 0);
      return { score, candidate: { id: r.id, description: r.description, date: r.date, amountCents: r.amountCents, availableCents: available, category: `${r.group} › ${r.category}`, suggested: score >= 4 } };
    })
    .sort((a, b) => b.score - a.score || b.candidate.date.localeCompare(a.candidate.date) || b.candidate.id - a.candidate.id)
    .slice(0, 15)
    .map(({ candidate }) => candidate);
}

/** The transaction a payment form already made for this key, if any: a repeated submit gets it back instead of a second one. */
export async function paymentForRequest(db: Db, userId: UserId, requestId: string): Promise<number | null> {
  const [row] = await db.select({ id: invoiceTransactions.transactionId }).from(invoiceTransactions)
    .where(and(ownedBy(invoiceTransactions.userId, userId), eq(invoiceTransactions.requestId, requestId)));
  return row?.id ?? null;
}
