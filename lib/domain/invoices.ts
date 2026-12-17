import { and, asc, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { categories, documents, invoiceTransactions, invoices, transactions } from "../db/schema";
import { MAX_CENTS } from "../schemas/transaction.schema";
import { lockLedger } from "./closed-months";
import { normalizeOffsets, REMINDER_OFFSETS } from "./reminder-dates";
import { fail, type Outcome, type Refusal } from "./refusal";
import { ownedBy } from "./scope";

// T187: invoices and receipts, and what pays them. None of it is a transaction: an invoice never moves a balance, a budget or an
// actual. Every refusal is a key of "invoiceErrors" (messages/*.json): whoever shows it translates it.
//
// Every write that reads and then changes links, amounts or states holds the ledger lock, so two of them cannot both fit in what is
// left of one transaction or one invoice. Linking, unlinking and attaching a document are metadata: they change no ledger amount, so
// they are allowed in a closed month (the one open question of #388: confirm in the PR) and never unlock one.

export type InvoiceKind = "invoice" | "receipt";
export type InvoiceStatus = "unpaid" | "partial" | "paid" | "settled" | "cancelled" | "receipt";

/** The planned cell of the budget an invoice belongs to: a category in a month. It stays even when that cell is empty or zero. */
export interface Cell {
  categoryId: number;
  year: number;
  month: number;
}

export interface InvoiceInput {
  kind: InvoiceKind;
  title: string;
  reference?: string | null;
  issueDate?: string | null;
  dueDate?: string | null;
  expectedCents?: number | null; // EUR; required for an invoice
  notes?: string | null;
  cell?: Cell | null;
  /** T191: days before the due date to remind (see REMINDER_OFFSETS). Left out: a new invoice has none and an edit keeps what it had. */
  reminderOffsets?: number[];
}

/** Today in the person's time zone as "YYYY-MM-DD", from `appNow()`: a due date is a calendar date, compared as text. */
export const localIsoDate = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

// ---- status ----

type StateRow = Pick<typeof invoices.$inferSelect, "kind" | "expectedCents" | "dueDate" | "cancelledAt" | "settledAt">;

/**
 * Derived at read time, never stored: unpaid, partial or paid by what is allocated against the expected amount; settled on purpose
 * (nothing more owed, whatever was paid: the expected amount stays); cancelled; a receipt is proof, not an obligation. Overdue is a
 * separate fact: something is still owed and the local date is after the due date (due today is not overdue).
 */
export function invoiceState(row: StateRow, allocatedCents: number, today: string): { status: InvoiceStatus; outstandingCents: number; overdue: boolean } {
  if (row.cancelledAt) return { status: "cancelled", outstandingCents: 0, overdue: false };
  if (row.kind === "receipt") return { status: "receipt", outstandingCents: 0, overdue: false };
  if (row.settledAt) return { status: "settled", outstandingCents: 0, overdue: false };
  const outstandingCents = Math.max((row.expectedCents ?? 0) - allocatedCents, 0);
  const status = outstandingCents === 0 ? "paid" : allocatedCents > 0 ? "partial" : "unpaid";
  return { status, outstandingCents, overdue: outstandingCents > 0 && row.dueDate !== null && today > row.dueDate };
}

// ---- reading ----

export interface InvoiceView {
  id: number;
  kind: InvoiceKind;
  title: string;
  reference: string | null;
  issueDate: string | null;
  dueDate: string | null;
  expectedCents: number | null;
  notes: string | null;
  cell: Cell | null;
  reminderOffsets: number[];
  status: InvoiceStatus;
  overdue: boolean;
  allocatedCents: number;
  outstandingCents: number;
  /** Settled: expected minus what was paid (positive: paid less than expected); labelled in the UI. Null otherwise. */
  differenceCents: number | null;
  settledReason: string | null;
  linkedTransactions: number;
  documentCount: number;
  createdAt: Date;
}

/**
 * This person's invoices, due first (none last), then newest. Three queries whatever the count, and no document bytes.
 * `ids` and `year` (the planned cell's) narrow it; `today` is the person's local date.
 */
export async function getInvoices(db: Db, userId: UserId, today: string, filter: { ids?: number[]; year?: number } = {}): Promise<InvoiceView[]> {
  if (filter.ids && !filter.ids.length) return [];
  const where = and(ownedBy(invoices.userId, userId), filter.ids ? inArray(invoices.id, filter.ids) : undefined, filter.year === undefined ? undefined : eq(invoices.year, filter.year));
  const rows = await db.select().from(invoices).where(where).orderBy(sql`${invoices.dueDate} asc nulls last`, desc(invoices.id));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [paid, filed] = await Promise.all([
    db.select({ id: invoiceTransactions.invoiceId, cents: sql<number>`coalesce(sum(${invoiceTransactions.allocatedCents}), 0)::bigint`, n: count() }).from(invoiceTransactions)
      .where(and(ownedBy(invoiceTransactions.userId, userId), inArray(invoiceTransactions.invoiceId, ids))).groupBy(invoiceTransactions.invoiceId),
    db.select({ id: documents.invoiceId, n: count() }).from(documents)
      .where(and(ownedBy(documents.userId, userId), inArray(documents.invoiceId, ids))).groupBy(documents.invoiceId),
  ]);
  const allocated = new Map(paid.map((p) => [p.id, { cents: Number(p.cents), n: p.n }]));
  const documentCounts = new Map(filed.map((f) => [f.id, f.n]));
  return rows.map((r) => {
    const { cents, n } = allocated.get(r.id) ?? { cents: 0, n: 0 };
    const state = invoiceState(r, cents, today);
    return {
      id: r.id, kind: r.kind, title: r.title, reference: r.reference, issueDate: r.issueDate, dueDate: r.dueDate, expectedCents: r.expectedCents, notes: r.notes,
      cell: r.categoryId === null ? null : { categoryId: r.categoryId, year: r.year!, month: r.month! },
      reminderOffsets: r.reminderOffsets, ...state, allocatedCents: cents,
      differenceCents: state.status === "settled" ? (r.expectedCents ?? 0) - cents : null,
      settledReason: r.settledReason, linkedTransactions: n, documentCount: documentCounts.get(r.id) ?? 0, createdAt: r.createdAt,
    };
  });
}

export async function getInvoice(db: Db, userId: UserId, id: number, today: string): Promise<InvoiceView | null> {
  return (await getInvoices(db, userId, today, { ids: [id] }))[0] ?? null;
}

export interface TransactionInvoice {
  invoiceId: number;
  title: string;
  kind: InvoiceKind;
  allocatedCents: number;
}

/** Which invoices each of these transactions pays (for the launch list: one query, keyed by transaction id). */
export async function getTransactionInvoices(db: Db, userId: UserId, transactionIds: number[]): Promise<Map<number, TransactionInvoice[]>> {
  const found = new Map<number, TransactionInvoice[]>();
  if (!transactionIds.length) return found;
  const rows = await db
    .select({ transactionId: invoiceTransactions.transactionId, invoiceId: invoices.id, title: invoices.title, kind: invoices.kind, allocatedCents: invoiceTransactions.allocatedCents })
    .from(invoiceTransactions)
    .innerJoin(invoices, and(eq(invoices.id, invoiceTransactions.invoiceId), eq(invoices.userId, invoiceTransactions.userId)))
    .where(and(ownedBy(invoiceTransactions.userId, userId), inArray(invoiceTransactions.transactionId, transactionIds)))
    .orderBy(asc(invoices.id));
  for (const { transactionId, ...link } of rows) found.set(transactionId, [...(found.get(transactionId) ?? []), link]);
  return found;
}

// ---- writing an invoice ----

const date = z.iso.date();
const text = (value: string | null | undefined, max: number): string | null | "long" => {
  const trimmed = (value ?? "").trim();
  return trimmed.length > max ? "long" : trimmed || null;
};

interface Clean {
  title: string;
  reference: string | null;
  issueDate: string | null;
  dueDate: string | null;
  expectedCents: number | null;
  notes: string | null;
  cell: Cell | null;
  reminderOffsets?: number[];
}

/** The input as the table keeps it, or the refusal. Pure. */
export function cleanInvoice(input: InvoiceInput): Clean | Refusal {
  if (input.kind !== "invoice" && input.kind !== "receipt") return fail("invalidInvoice");
  const title = text(input.title, 200);
  if (title === null) return fail("titleRequired");
  const reference = text(input.reference, 100);
  const notes = text(input.notes, 2000);
  if (title === "long" || reference === "long" || notes === "long") return fail("textTooLong");
  const issueDate = input.issueDate || null;
  const dueDate = input.dueDate || null;
  if ([issueDate, dueDate].some((d) => d !== null && !date.safeParse(d).success)) return fail("invalidDate");
  if (issueDate && dueDate && dueDate < issueDate) return fail("dueBeforeIssue");
  const expectedCents = input.expectedCents ?? null;
  if (expectedCents === null ? input.kind === "invoice" : !Number.isSafeInteger(expectedCents) || expectedCents <= 0 || expectedCents > MAX_CENTS) return fail("invalidAmount");
  const cell = input.cell ?? null;
  if (cell && !(Number.isInteger(cell.categoryId) && cell.categoryId > 0 && Number.isInteger(cell.month) && cell.month >= 1 && cell.month <= 12 && Number.isInteger(cell.year) && cell.year >= 2000 && cell.year <= 2100)) return fail("invalidCell");
  if (input.reminderOffsets?.some((o) => !(REMINDER_OFFSETS as readonly number[]).includes(o))) return fail("invalidReminder");
  // Nothing is owed on a receipt and nothing is due without a date: no reminder either.
  const reminderOffsets = input.reminderOffsets && (input.kind === "invoice" && dueDate ? normalizeOffsets(input.reminderOffsets) : []);
  return { title, reference, issueDate, dueDate, expectedCents, notes, cell, ...(reminderOffsets && { reminderOffsets }) };
}

/** A planned cell takes an active expense category of the person's own (the app's own categories are not planned). */
async function cellRefusal(db: Db, userId: UserId, cell: Cell | null): Promise<Refusal | null> {
  if (!cell) return null;
  const [category] = await db.select({ kind: categories.kind, role: categories.role, archivedAt: categories.archivedAt }).from(categories)
    .where(and(eq(categories.id, cell.categoryId), ownedBy(categories.userId, userId)));
  return category && category.kind === "expense" && category.role === null && !category.archivedAt ? null : fail("categoryUnavailable");
}

const cellColumns = (cell: Cell | null) => ({ categoryId: cell?.categoryId ?? null, year: cell?.year ?? null, month: cell?.month ?? null });

export async function createInvoice(db: Db, userId: UserId, input: InvoiceInput, now = new Date()): Promise<{ ok: true; id: number } | Refusal> {
  const clean = cleanInvoice(input);
  if ("ok" in clean) return clean;
  const refusal = await cellRefusal(db, userId, clean.cell);
  if (refusal) return refusal;
  const { cell, ...values } = clean;
  const [row] = await db.insert(invoices).values({ ...values, ...cellColumns(cell), userId, kind: input.kind, createdAt: now, updatedAt: now }).returning({ id: invoices.id });
  return { ok: true, id: row.id };
}

const findInvoice = async (tx: Db, userId: UserId, id: number) =>
  (await tx.select().from(invoices).where(and(eq(invoices.id, id), ownedBy(invoices.userId, userId))))[0];

/** What is allocated against one invoice, leaving out one transaction's share. */
async function allocatedTo(tx: Db, userId: UserId, invoiceId: number, except?: number): Promise<number> {
  const [{ cents }] = await tx.select({ cents: sql<number>`coalesce(sum(${invoiceTransactions.allocatedCents}), 0)::bigint` }).from(invoiceTransactions)
    .where(and(ownedBy(invoiceTransactions.userId, userId), eq(invoiceTransactions.invoiceId, invoiceId), except === undefined ? undefined : ne(invoiceTransactions.transactionId, except)));
  return Number(cents);
}

/**
 * Edits an invoice. Its kind stays. Only a planned cell that is new is judged (an invoice planned in a category archived since keeps
 * working), and the expected amount cannot drop below what is already allocated.
 */
export async function updateInvoice(db: Db, userId: UserId, id: number, input: InvoiceInput, now = new Date()): Promise<Outcome> {
  const clean = cleanInvoice(input);
  if ("ok" in clean) return clean;
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    const old = await findInvoice(tx, userId, id);
    if (!old) return fail("invoiceNotFound");
    if (old.kind !== input.kind) return fail("kindLocked");
    const sameCell = clean.cell?.categoryId === old.categoryId && clean.cell?.year === old.year && clean.cell?.month === old.month && (clean.cell !== null || old.categoryId === null);
    const refusal = sameCell ? null : await cellRefusal(tx, userId, clean.cell);
    if (refusal) return refusal;
    if (old.kind === "invoice" && clean.expectedCents! < (await allocatedTo(tx, userId, id))) return fail("expectedBelowPaid");
    const { cell, ...values } = clean;
    await tx.update(invoices).set({ ...values, ...cellColumns(cell), updatedAt: now }).where(eq(invoices.id, id));
    return { ok: true };
  });
}

/** Cancelled: nothing is owed and no reminder. Idempotent; a settled invoice is reopened first. Its links and documents stay. */
export async function cancelInvoice(db: Db, userId: UserId, id: number, now = new Date()): Promise<Outcome> {
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    const row = await findInvoice(tx, userId, id);
    if (!row) return fail("invoiceNotFound");
    if (row.cancelledAt) return { ok: true };
    if (row.settledAt) return fail("invoiceSettled");
    await tx.update(invoices).set({ cancelledAt: now, updatedAt: now }).where(eq(invoices.id, id));
    return { ok: true };
  });
}

/**
 * Settled on purpose: nothing more is owed, whatever was paid (the expected amount stays; the difference is shown, not stored).
 * Only an invoice that still has something outstanding. It moves no balance: with no transaction it changes nothing in the ledger.
 */
export async function settleInvoice(db: Db, userId: UserId, id: number, reason: string | null, today: string, now = new Date()): Promise<Outcome> {
  const why = text(reason, 500);
  if (why === "long") return fail("textTooLong");
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    const row = await findInvoice(tx, userId, id);
    if (!row) return fail("invoiceNotFound");
    if (row.kind === "receipt") return fail("receiptNoSettle");
    if (row.cancelledAt) return fail("invoiceCancelled");
    if (row.settledAt) return { ok: true };
    if (invoiceState(row, await allocatedTo(tx, userId, id), today).outstandingCents === 0) return fail("nothingOwed");
    await tx.update(invoices).set({ settledAt: now, settledReason: why, updatedAt: now }).where(eq(invoices.id, id));
    return { ok: true };
  });
}

/** Undoes a cancel or a settlement; its status is derived again from what is allocated. Idempotent. */
export async function reopenInvoice(db: Db, userId: UserId, id: number, now = new Date()): Promise<Outcome> {
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    if (!(await findInvoice(tx, userId, id))) return fail("invoiceNotFound");
    await tx.update(invoices).set({ cancelledAt: null, settledAt: null, settledReason: null, updatedAt: now }).where(eq(invoices.id, id));
    return { ok: true };
  });
}

/** Deletes an invoice and its payment links. Never with documents on it: detach or delete them first, so none is lost in silence. */
export async function deleteInvoice(db: Db, userId: UserId, id: number): Promise<Outcome> {
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    if (!(await findInvoice(tx, userId, id))) return fail("invoiceNotFound");
    const [{ n }] = await tx.select({ n: count() }).from(documents).where(and(ownedBy(documents.userId, userId), eq(documents.invoiceId, id)));
    if (n > 0) return fail("invoiceHasDocuments");
    await tx.delete(invoices).where(eq(invoices.id, id)); // the links go with it
    return { ok: true };
  });
}

// ---- documents ----

/** Puts a ready document on an invoice (one document belongs to one invoice). Idempotent for the same invoice. */
export async function attachDocument(db: Db, userId: UserId, invoiceId: number, documentId: string): Promise<Outcome> {
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    if (!(await findInvoice(tx, userId, invoiceId))) return fail("invoiceNotFound");
    const [doc] = await tx.select({ state: documents.state, invoiceId: documents.invoiceId }).from(documents).where(and(eq(documents.id, documentId), ownedBy(documents.userId, userId)));
    if (!doc) return fail("documentNotFound");
    if (doc.invoiceId === invoiceId) return { ok: true };
    if (doc.invoiceId !== null) return fail("documentAttached");
    if (doc.state !== "ready") return fail("documentNotReady");
    await tx.update(documents).set({ invoiceId, updatedAt: new Date() }).where(eq(documents.id, documentId));
    return { ok: true };
  });
}

/** Takes a document off its invoice; the document stays (unfiled). Idempotent. */
export async function detachDocument(db: Db, userId: UserId, documentId: string): Promise<Outcome> {
  const done = await db.update(documents).set({ invoiceId: null, updatedAt: new Date() }).where(and(eq(documents.id, documentId), ownedBy(documents.userId, userId))).returning({ id: documents.id });
  return done.length ? { ok: true } : fail("documentNotFound");
}

// ---- payments ----

/** An expense that left the person's own money: not an income, a transfer, a card's bill payment, nor a refund. */
export const payable = (category: { kind: string; role: string | null }, amountCents: number) => category.kind === "expense" && category.role === null && amountCents > 0;

/**
 * Links a transaction to an invoice, paying `allocatedCents` of it (re-linking changes the allocation). A receipt links with none: it
 * is the proof. The total allocated never passes what the transaction cost, nor what the invoice still owes (edit its expected amount
 * first, or settle it, for a bill that came out different).
 */
export async function linkTransaction(db: Db, userId: UserId, invoiceId: number, transactionId: number, allocatedCents = 0): Promise<Outcome> {
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    return linkWithin(tx, userId, invoiceId, transactionId, allocatedCents);
  });
}

/** The body of linkTransaction, for a caller that already holds the ledger lock in its own database transaction (a payment created with its link). */
export async function linkWithin(tx: Db, userId: UserId, invoiceId: number, transactionId: number, allocatedCents: number, requestId: string | null = null): Promise<Outcome> {
  const invoice = await findInvoice(tx, userId, invoiceId);
  if (!invoice) return fail("invoiceNotFound");
  if (invoice.cancelledAt) return fail("invoiceCancelled");
  if (invoice.settledAt) return fail("invoiceSettled");
  const [paid] = await tx.select({ amountCents: transactions.amountCents, kind: categories.kind, role: categories.role }).from(transactions)
    .innerJoin(categories, and(eq(categories.id, transactions.categoryId), eq(categories.userId, transactions.userId)))
    .where(and(eq(transactions.id, transactionId), ownedBy(transactions.userId, userId)));
  if (!paid) return fail("transactionNotFound");
  if (!payable(paid, paid.amountCents)) return fail("transactionNotPayable");

  if (invoice.kind === "receipt") {
    if (allocatedCents !== 0) return fail("receiptNoAllocation");
  } else {
    if (!Number.isSafeInteger(allocatedCents) || allocatedCents <= 0) return fail("invalidAmount");
    if ((await allocatedTo(tx, userId, invoiceId, transactionId)) + allocatedCents > invoice.expectedCents!) return fail("overInvoice");
  }
  const [{ others }] = await tx.select({ others: sql<number>`coalesce(sum(${invoiceTransactions.allocatedCents}), 0)::bigint` }).from(invoiceTransactions)
    .where(and(ownedBy(invoiceTransactions.userId, userId), eq(invoiceTransactions.transactionId, transactionId), ne(invoiceTransactions.invoiceId, invoiceId)));
  if (Number(others) + allocatedCents > paid.amountCents) return fail("overTransaction");

  await tx.insert(invoiceTransactions).values({ userId, invoiceId, transactionId, allocatedCents, requestId })
    .onConflictDoUpdate({ target: [invoiceTransactions.invoiceId, invoiceTransactions.transactionId], set: { allocatedCents } });
  return { ok: true };
}

/** What an invoice still owes, for the payment made with it; null when it is not an invoice of this person's. */
export async function outstandingOf(tx: Db, userId: UserId, invoiceId: number): Promise<number | null> {
  const invoice = await findInvoice(tx, userId, invoiceId);
  if (!invoice || invoice.kind !== "invoice") return null;
  return Math.max(invoice.expectedCents! - (await allocatedTo(tx, userId, invoiceId)), 0);
}

/** Removes a link; the invoice is unpaid or partial again, by what is still allocated. Idempotent. */
export async function unlinkTransaction(db: Db, userId: UserId, invoiceId: number, transactionId: number): Promise<Outcome> {
  await db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    await tx.delete(invoiceTransactions).where(and(ownedBy(invoiceTransactions.userId, userId), eq(invoiceTransactions.invoiceId, invoiceId), eq(invoiceTransactions.transactionId, transactionId)));
  });
  return { ok: true };
}

/**
 * Called inside a transaction edit, with the ledger locked: a transaction that pays an invoice stays one that can (an expense) and keeps
 * at least what it pays. The key of "transactionErrors", or null.
 */
export async function linkedChangeRefusal(tx: Db, userId: UserId, transactionId: number, next: { categoryId: number; amountCents: number }): Promise<"invoiceLinkedKind" | "invoiceLinkedAmount" | null> {
  const [{ n, cents }] = await tx.select({ n: count(), cents: sql<number>`coalesce(sum(${invoiceTransactions.allocatedCents}), 0)::bigint` }).from(invoiceTransactions)
    .where(and(ownedBy(invoiceTransactions.userId, userId), eq(invoiceTransactions.transactionId, transactionId)));
  if (!n) return null;
  const [category] = await tx.select({ kind: categories.kind, role: categories.role }).from(categories).where(and(eq(categories.id, next.categoryId), ownedBy(categories.userId, userId)));
  if (!category || !payable(category, next.amountCents)) return "invoiceLinkedKind";
  return Number(cents) > next.amountCents ? "invoiceLinkedAmount" : null;
}

// ---- undo ----

export interface InvoiceLink {
  invoiceId: number;
  allocatedCents: number;
}

/** What a transaction pays, for the undo of its deletion (the links go with the row, and come back with it). */
export async function transactionInvoiceLinks(db: Db, userId: UserId, transactionId: number): Promise<InvoiceLink[]> {
  return db.select({ invoiceId: invoiceTransactions.invoiceId, allocatedCents: invoiceTransactions.allocatedCents }).from(invoiceTransactions)
    .where(and(ownedBy(invoiceTransactions.userId, userId), eq(invoiceTransactions.transactionId, transactionId))).orderBy(asc(invoiceTransactions.invoiceId));
}

/** Restoring a deleted transaction brings its links back only if each invoice is still there and still has room for its share. */
export async function linksStillFit(tx: Db, userId: UserId, transactionId: number, links: InvoiceLink[]): Promise<boolean> {
  for (const { invoiceId, allocatedCents } of links) {
    const invoice = await findInvoice(tx, userId, invoiceId);
    if (!invoice) return false;
    if (invoice.kind === "invoice" && (await allocatedTo(tx, userId, invoiceId, transactionId)) + allocatedCents > invoice.expectedCents!) return false;
  }
  return true;
}

export async function restoreLinks(tx: Db, userId: UserId, transactionId: number, links: InvoiceLink[]): Promise<void> {
  if (links.length) await tx.insert(invoiceTransactions).values(links.map((link) => ({ userId, transactionId, ...link })));
}
