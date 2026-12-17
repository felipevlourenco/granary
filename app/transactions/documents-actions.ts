"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "../../lib/auth";
import { getDb } from "../../lib/db/client";
import { documentsEnabled } from "../../lib/domain/documents";
import { detachDocument } from "../../lib/domain/invoices";
import { attachDocumentToTransaction, type CellTransaction, getCellDocuments } from "../../lib/domain/transaction-documents";
import { isUuid } from "../../lib/documents-api";

// T189: what the transaction table and the budget's actual cells ask of the documents. The feature flag is checked on every call, as the
// routes do: with it off, nothing here reads or writes. Only the key of a refusal travels (the UI words it from "invoiceErrors").

const enabledDb = () => (documentsEnabled() ? getDb() : null);
const validId = (id: unknown): id is number => Number.isInteger(id) && (id as number) > 0 && (id as number) <= 2_147_483_647;

export type AttachState = { ok: true } | { ok: false; error: string };

/** Puts an uploaded PDF on a transaction. Idempotent. Allowed in a closed month: it changes no amount. */
export async function attachToTransaction(transactionId: number, documentId: string): Promise<AttachState> {
  const userId = await requireUser();
  const db = enabledDb();
  if (!db) return { ok: false, error: "disabled" };
  if (!validId(transactionId) || typeof documentId !== "string" || !isUuid(documentId)) return { ok: false, error: "invalid" };
  const result = await attachDocumentToTransaction(db, userId, transactionId, documentId);
  if (!result.ok) return { ok: false, error: result.error };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Takes a PDF off its transaction (and invoice); the file stays among the person's documents. Idempotent. */
export async function detachFromTransaction(documentId: string): Promise<AttachState> {
  const userId = await requireUser();
  const db = enabledDb();
  if (!db) return { ok: false, error: "disabled" };
  if (typeof documentId !== "string" || !isUuid(documentId)) return { ok: false, error: "invalid" };
  const result = await detachDocument(db, userId, documentId);
  if (!result.ok) return { ok: false, error: result.error };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** After a document is deleted for good elsewhere: refresh what shows it. */
export async function documentsChanged(): Promise<void> {
  await requireUser();
  revalidatePath("/", "layout");
}

/** The transactions and PDFs behind one actual cell of the budget (opened on demand: the grid carries only counts). */
export async function cellDocuments(categoryId: number, year: number, month: number): Promise<CellTransaction[]> {
  const userId = await requireUser();
  const db = enabledDb();
  if (!db || !validId(categoryId) || !Number.isInteger(year) || year < 1900 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) return [];
  return getCellDocuments(db, userId, categoryId, year, month);
}
