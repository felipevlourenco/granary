"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "../../lib/auth";
import { getDb } from "../../lib/db/client";
import { deleteDocument, documentsEnabled } from "../../lib/domain/documents";
import { getStorage } from "../../lib/storage";
import { isUuid } from "../../lib/documents-api";
import {
  attachDocument, cancelInvoice, createInvoice, deleteInvoice, detachDocument, type InvoiceInput, linkTransaction, localIsoDate, reopenInvoice, settleInvoice, unlinkTransaction, updateInvoice,
} from "../../lib/domain/invoices";
import { type CellInvoices, type CellRef, findPaymentCandidates, getCellInvoices, getInvoiceDetails, type PaymentCandidate } from "../../lib/domain/planned-invoices";
import { getCategoryOptions, getPaymentMethodOptions, getTransferAccounts } from "../../lib/domain/transactions";
import { appNow } from "../../lib/now";

// T190: what the budget's invoice dialog asks of the server. Everything is behind the documents flag, checked on every call (off: nothing
// is read or written). A refusal travels as the key of "invoiceErrors"; the dialog words it.

export type InvoiceResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const enabled = () => (documentsEnabled() ? getDb() : null);
const int = (value: unknown, min: number, max: number): value is number => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const validCell = (cell: CellRef) => !!cell && int(cell.categoryId, 1, 2_147_483_647) && int(cell.year, 2000, 2100) && int(cell.month, 1, 12);
const validId = (id: unknown): id is number => int(id, 1, 2_147_483_647);
const refresh = () => revalidatePath("/", "layout");
const bad = { ok: false, error: "invalidInvoice" } as const;
const today = async () => localIsoDate(await appNow());

/** The invoices planned in a cell, what pays them, and their PDFs, with today's date and the cell's planned amount. */
export async function loadCellInvoices(cell: CellRef): Promise<InvoiceResult<{ today: string; data: CellInvoices }>> {
  const userId = await requireUser();
  const db = enabled();
  if (!db) return { ok: false, error: "disabled" };
  if (!validCell(cell)) return bad;
  const now = await today();
  return { ok: true, today: now, data: await getCellInvoices(db, userId, cell, now) };
}

/** One invoice, wherever it is planned (or not), in the shape of a cell's list: the overview's dialog (T192). */
export async function loadInvoice(id: number): Promise<InvoiceResult<{ today: string; data: CellInvoices }>> {
  const userId = await requireUser();
  const db = enabled();
  if (!db) return { ok: false, error: "disabled" };
  if (!validId(id)) return bad;
  const now = await today();
  const invoices = await getInvoiceDetails(db, userId, [id], now);
  if (!invoices.length) return { ok: false, error: "invoiceNotFound" };
  const counted = invoices.filter((r) => r.status !== "cancelled");
  return { ok: true, today: now, data: { plannedCents: 0, invoices, expectedCents: counted.reduce((n, r) => n + (r.expectedCents ?? 0), 0), outstandingCents: counted.reduce((n, r) => n + r.outstandingCents, 0) } };
}

export interface InvoiceFields {
  reminderOffsets?: number[];
  title: string;
  reference: string;
  issueDate: string;
  dueDate: string;
  expectedCents: number;
  notes: string;
}

/** Makes an invoice planned in `cell` (id null; no cell: not planned yet) or edits one, and puts the uploaded PDFs on it. Its kind is always an invoice here. */
export async function saveCellInvoice(cell: CellRef | null, id: number | null, fields: InvoiceFields, documentIds: string[]): Promise<InvoiceResult<{ id: number; attachFailed: number }>> {
  const userId = await requireUser();
  const db = enabled();
  if (!db) return { ok: false, error: "disabled" };
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  if ((cell !== null && !validCell(cell)) || (id !== null && !validId(id)) || !fields || !Array.isArray(documentIds) || documentIds.length > 10 || !documentIds.every((d) => typeof d === "string" && isUuid(d)) || !Number.isSafeInteger(fields.expectedCents)) return bad;
  const input: InvoiceInput = { kind: "invoice", title: text(fields.title), reference: text(fields.reference), issueDate: text(fields.issueDate), dueDate: text(fields.dueDate), expectedCents: fields.expectedCents, notes: text(fields.notes), cell, reminderOffsets: Array.isArray(fields.reminderOffsets) ? fields.reminderOffsets : undefined };
  let invoiceId = id;
  if (id === null) {
    const made = await createInvoice(db, userId, input);
    if (!made.ok) return made;
    invoiceId = made.id;
  } else {
    const done = await updateInvoice(db, userId, id, input);
    if (!done.ok) return done;
  }
  let attachFailed = 0;
  for (const documentId of new Set(documentIds)) if (!(await attachDocument(db, userId, invoiceId!, documentId)).ok) attachFailed++;
  refresh();
  return { ok: true, id: invoiceId!, attachFailed };
}

export type InvoiceAction = "cancel" | "reopen" | "settle";

/** Cancel, reopen or settle (with a reason) an invoice. Idempotent. */
export async function changeInvoice(id: number, action: InvoiceAction, reason = ""): Promise<InvoiceResult> {
  const userId = await requireUser();
  const db = enabled();
  if (!db) return { ok: false, error: "disabled" };
  if (!validId(id) || typeof reason !== "string") return bad;
  const done = action === "cancel" ? await cancelInvoice(db, userId, id) : action === "reopen" ? await reopenInvoice(db, userId, id) : action === "settle" ? await settleInvoice(db, userId, id, reason, await today()) : bad;
  if (!done.ok) return done;
  refresh();
  return { ok: true };
}

/** Candidate payments for an invoice: nothing is linked by this. */
export async function searchPayments(invoiceId: number, query: string): Promise<InvoiceResult<{ candidates: PaymentCandidate[] }>> {
  const userId = await requireUser();
  const db = enabled();
  if (!db) return { ok: false, error: "disabled" };
  if (!validId(invoiceId) || typeof query !== "string") return bad;
  return { ok: true, candidates: await findPaymentCandidates(db, userId, invoiceId, query, await today()) };
}

/** Links an existing transaction to an invoice, paying `cents` of it. Re-linking changes the amount. */
export async function linkPayment(invoiceId: number, transactionId: number, cents: number): Promise<InvoiceResult> {
  const userId = await requireUser();
  const db = enabled();
  if (!db) return { ok: false, error: "disabled" };
  if (!validId(invoiceId) || !validId(transactionId) || !Number.isSafeInteger(cents)) return bad;
  const done = await linkTransaction(db, userId, invoiceId, transactionId, cents);
  if (!done.ok) return done;
  refresh();
  return { ok: true };
}

export async function unlinkPayment(invoiceId: number, transactionId: number): Promise<InvoiceResult> {
  const userId = await requireUser();
  const db = enabled();
  if (!db) return { ok: false, error: "disabled" };
  if (!validId(invoiceId) || !validId(transactionId)) return bad;
  await unlinkTransaction(db, userId, invoiceId, transactionId);
  refresh();
  return { ok: true };
}

/** Puts an uploaded PDF on an existing invoice. */
export async function attachInvoiceDocument(invoiceId: number, documentId: string): Promise<InvoiceResult> {
  const userId = await requireUser();
  const db = enabled();
  if (!db) return { ok: false, error: "disabled" };
  if (!validId(invoiceId) || typeof documentId !== "string" || !isUuid(documentId)) return bad;
  const done = await attachDocument(db, userId, invoiceId, documentId);
  if (!done.ok) return done;
  refresh();
  return { ok: true };
}

/** Takes a PDF off its invoice (before it is deleted for good, which the server refuses while an invoice holds it). */
export async function detachInvoiceDocument(documentId: string): Promise<InvoiceResult> {
  const userId = await requireUser();
  const db = enabled();
  if (!db) return { ok: false, error: "disabled" };
  if (typeof documentId !== "string" || !isUuid(documentId)) return bad;
  const done = await detachDocument(db, userId, documentId);
  if (!done.ok) return done;
  refresh();
  return { ok: true };
}

/** What the transaction form needs to open prefilled for a payment: fetched when the person asks for it, not with every page. */
export async function paymentFormOptions() {
  const userId = await requireUser();
  const db = enabled();
  if (!db) return null;
  const [categories, methods, accounts] = await Promise.all([getCategoryOptions(db, userId), getPaymentMethodOptions(db, userId), getTransferAccounts(db, userId)]);
  return { categories, methods, accounts, today: await today() };
}

/**
 * Deletes an invoice for good: its payment links go (the transactions stay), its PDFs are taken off it and deleted from storage, and
 * its reminders go with it. The dialog has shown what it holds and the person confirmed. Idempotent for one that is already gone.
 */
export async function removeInvoice(id: number): Promise<InvoiceResult> {
  const userId = await requireUser();
  const db = enabled();
  if (!db) return { ok: false, error: "disabled" };
  if (!validId(id)) return bad;
  const held = await getInvoiceDetails(db, userId, [id], await today());
  for (const doc of held[0]?.documents ?? []) await detachDocument(db, userId, doc.id);
  const done = await deleteInvoice(db, userId, id);
  if (!done.ok && done.error !== "invoiceNotFound") return done;
  const storage = getStorage();
  if (storage) for (const doc of held[0]?.documents ?? []) await deleteDocument(db, storage, userId, doc.id); // a storage failure is retried by the sweep
  refresh();
  return { ok: true };
}
