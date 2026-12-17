"use server";

import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "../../i18n/locales";
import { requireUser, undoSigningKey, type UserId } from "../../lib/auth";
import { brokenCheck, type Db, getDb, isForeignKeyError } from "../../lib/db/client";
import { accounts, billItems, cardBills, cards, categories, paymentMethods, transactions } from "../../lib/db/schema";
import { getBillPaymentCategoryId, monthOf, paidBillFor, paidBillOf, syncBillItems } from "../../lib/domain/cards";
import { lockLedger, monthFromDate, touchesClosedMonth } from "../../lib/domain/closed-months";
import { checkUndoItems, sameUndoGraph, transactionBillGraph, undoReferences } from "../../lib/domain/deleted-transaction";
import { documentsEnabled } from "../../lib/domain/documents";
import { linkedChangeRefusal, linksStillFit, linkWithin, outstandingOf, payable, restoreLinks } from "../../lib/domain/invoices";
import { paymentForRequest } from "../../lib/domain/planned-invoices";
import { attachDocumentToTransaction } from "../../lib/domain/transaction-documents";
import { isUuid } from "../../lib/documents-api";
import { signUndo, verifyUndo } from "../../lib/domain/transaction-undo-token";
import { UNDO_SECONDS } from "../../lib/transaction-undo";
import { ownedBy } from "../../lib/domain/scope";
import { getTransferCategoryId, launchDiffers } from "../../lib/domain/transactions";
import { TRANSFER_METHOD } from "../../lib/schemas/payment-method.schema";
import { billMonthName, dueMonthName, monthName } from "../../lib/domain/parcelas";
import { formatDate } from "../../lib/format";
import { appNow } from "../../lib/now";
import { type FieldErrors, fieldErrors, type TransactionField, transactionFields, transactionSchema, translateErrors } from "../../lib/schemas/transaction.schema";

export type SaveState =
  | { ok: true; transactionId: number; attachFailed?: number; errors?: never; message?: never } // attachFailed: PDFs that did not reach the new transaction
  | { ok: false; errors?: FieldErrors; message?: string };

function db() {
  const db = getDb();
  if (!db) throw new Error("The local profile is unavailable");
  return db;
}

// The refusals in the person's language.
const messages = async () => ({ t: await getTranslations("transactionErrors"), locale: (await getLocale()) as Locale });

// Every page reads the transactions (balances, totals, the list): refresh them all.
const refreshPages = () => revalidatePath("/", "layout");

/**
 * Balances count each account from its own opening date on (a card's own account aside: its purchases follow the card's start), so a
 * launch dated before an account it moves would never reach it (T179). Its message, naming that account, or null.
 */
async function beforeOpening(userId: UserId, launch: { date: string; paymentMethodCode: string; fromAccountId?: number | null; toAccountId?: number | null }): Promise<string | null> {
  let legs = [launch.fromAccountId, launch.toAccountId];
  if (launch.paymentMethodCode !== TRANSFER_METHOD) {
    const [method] = await db().select({ from: paymentMethods.fromAccountId, to: paymentMethods.toAccountId }).from(paymentMethods).where(and(ownedBy(paymentMethods.userId, userId), eq(paymentMethods.code, launch.paymentMethodCode)));
    legs = [method?.from, method?.to];
  }
  const ids = legs.filter((id): id is number => id != null);
  if (!ids.length) return null;
  const [late] = await db()
    .select({ name: accounts.name, openingDate: accounts.openingDate })
    .from(accounts)
    .where(and(ownedBy(accounts.userId, userId), inArray(accounts.id, ids), ne(accounts.type, "card"), gt(accounts.openingDate, launch.date)))
    .orderBy(desc(accounts.openingDate))
    .limit(1);
  if (!late) return null;
  const { t, locale } = await messages();
  return t("beforeOpening", { date: formatDate(late.openingDate, locale), account: late.name });
}

const validId = (id: unknown): id is number => Number.isInteger(id) && (id as number) > 0;

// The database's checks on a transaction (ADR-018), as the key of the form's words.
const checkKey = (error: unknown) =>
  ({ transactions_amount_sign: "negativeOnlyOnCard", transactions_installments: "installmentsOnlyOnCard" })[brokenCheck(error) ?? ""];

type Change = Partial<typeof transactions.$inferInsert>;
const BILL_FIELDS = ["date", "amountCents", "installments", "paymentMethodCode"] as const; // what places a purchase on its bills
const PAYMENT_FIELDS = ["date", "amountCents", "paymentMethodCode", "categoryId"] as const; // what a bill's payment is made of (T176)
const withoutUndefined = (change: Change): Change => Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));

/** The month a bill ("YYYY-MM") is due: the one after. */
const dueMonthOf = (month: string) => monthOf(new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 1));

/**
 * T178: what the pickers leave out, the server refuses too. Only what is new or changed is checked, so old launches keep working:
 * an archived category or method, a transfer category on a method that is not a transfer (a bill's payment aside), and a Transferência
 * with an archived or a card's account. Its message, or null.
 */
async function badReference(tx: Db, userId: UserId, t: (key: string) => string, old: typeof transactions.$inferSelect | null, change: Change, paysBill: boolean): Promise<string | null> {
  const next = { ...old, ...withoutUndefined(change) } as typeof transactions.$inferSelect;
  const changed = (...fields: (keyof Change)[]) => old === null || fields.some((f) => change[f] !== undefined && change[f] !== old[f]);
  if (changed("paymentMethodCode", "categoryId")) {
    const [method] = await tx.select({ kind: paymentMethods.kind, archivedAt: paymentMethods.archivedAt }).from(paymentMethods).where(and(ownedBy(paymentMethods.userId, userId), eq(paymentMethods.code, next.paymentMethodCode)));
    if (changed("paymentMethodCode") && method?.archivedAt) return t("methodArchived");
    const [category] = await tx.select({ kind: categories.kind, role: categories.role, archivedAt: categories.archivedAt }).from(categories).where(and(ownedBy(categories.userId, userId), eq(categories.id, next.categoryId)));
    // Only a new category is judged against the method: a Transferência's method changed inline keeps the category it had.
    if (changed("categoryId")) {
      if (category?.archivedAt) return t("categoryArchived");
      if (method && category && !paysBill && ((category.kind === "transfer" && method.kind !== "transfer") || category.role !== null)) return t("categoryForTransfers");
    }
  }
  if (next.paymentMethodCode === TRANSFER_METHOD && changed("fromAccountId", "toAccountId")) {
    const ids = [next.fromAccountId, next.toAccountId].filter((id): id is number => id != null);
    const [bad] = await tx.select({ id: accounts.id }).from(accounts).where(and(ownedBy(accounts.userId, userId), inArray(accounts.id, ids), or(eq(accounts.type, "card"), sql`${accounts.archivedAt} IS NOT NULL`))).limit(1);
    if (bad) return t("transferAccountUnavailable");
  }
  return null;
}

/** Both new bill payments and restored ones must still match the bill. */
async function billPaymentRefusal(tx: Db, userId: UserId, billId: number, change: Change, t: Awaited<ReturnType<typeof messages>>["t"], locale: Locale) {
  const [bill] = await tx
    .select({ month: cardBills.month, paysWith: cards.paysWith, totalCents: sql<number>`coalesce(sum(${billItems.amountCents}), 0)::int` })
    .from(cardBills)
    .innerJoin(cards, eq(cards.id, cardBills.cardId))
    .leftJoin(billItems, eq(billItems.billId, cardBills.id))
    .where(and(eq(cardBills.id, billId), isNull(cardBills.paidBy), ownedBy(cards.userId, userId)))
    .groupBy(cardBills.id, cards.paysWith);
  if (!bill) return t("billAlreadyPaid");
  if (bill.month >= monthOf(await appNow())) {
    return t("billStillOpen", { month: monthName(bill.month, locale), due: dueMonthName(bill.month, locale) });
  }
  // T176: the form pre-fills these, but the server decides what pays a bill.
  if (change.amountCents !== bill.totalCents) return t("billPaymentAmount");
  if (change.categoryId !== (await getBillPaymentCategoryId(tx, userId))) return t("billPaymentCategory");
  if (change.paymentMethodCode !== bill.paysWith) return t("billPaymentMethod", { code: bill.paysWith });
  if (!change.date || change.date < `${dueMonthOf(bill.month)}-01`) return t("billPaymentDate", { month: monthName(bill.month, locale), due: dueMonthName(bill.month, locale) });
  return null;
}

/**
 * Inserts a transaction (no id) or changes one, with its card bill items, in one
 * database transaction. A new one with `billId` is that bill's payment (T39): the bill
 * is marked paid with it, once closed (an open one still takes this month's purchases). A purchase on a paid bill keeps its amount, date, parcelas
 * and method. Returns the saved ID or the reason the write was refused.
 */
/** T190: a payment made for an invoice. `requestId` is the form's: the same one never makes a second transaction. */
interface InvoicePayment {
  invoiceId: number;
  requestId: string;
}

/** Thrown inside the database transaction so the new transaction is rolled back with its refused link; `key` is a key of "invoiceErrors". */
class PaymentRefused extends Error {
  constructor(readonly key: string) {
    super(key);
  }
}

async function write(userId: UserId, id: number | null, change: Change, billId: number | null = null, pay: InvoicePayment | null = null): Promise<number | string> {
  const { t, locale } = await messages();
  return db().transaction(async (tx) => {
    await lockLedger(tx, userId);
    if (!id) {
      if (pay) {
        const prior = await paymentForRequest(tx, userId, pay.requestId);
        if (prior) return prior;
      }
      if (change.date && await touchesClosedMonth(tx, userId, [monthFromDate(change.date)])) return t("monthClosed");
      const bad = await badReference(tx, userId, t, null, change, billId !== null);
      if (bad) return bad;
      if (billId) {
        const refusal = await billPaymentRefusal(tx, userId, billId, change, t, locale);
        if (refusal) return refusal;
      } else if (change.date && change.amountCents !== undefined && change.paymentMethodCode) {
        // T175: a paid bill takes no new items.
        const paid = await paidBillFor(tx, userId, { date: change.date, amountCents: change.amountCents, installments: change.installments ?? 1, paymentMethodCode: change.paymentMethodCode });
        if (paid) return t("paidBillNoPurchases", { month: billMonthName(paid, locale) });
      }
      const [row] = await tx.insert(transactions).values({ ...change, userId } as typeof transactions.$inferInsert).returning({ id: transactions.id });
      await syncBillItems(tx, row.id);
      if (billId) await tx.update(cardBills).set({ paidBy: row.id }).where(eq(cardBills.id, billId));
      if (pay) {
        // It pays what the invoice still owes, at most what it cost (a partial payment is the transaction being smaller).
        const owed = await outstandingOf(tx, userId, pay.invoiceId);
        const linked = owed === null ? { ok: false as const, error: "invoiceNotFound" } : owed === 0 ? { ok: false as const, error: "nothingOwed" } : await linkWithin(tx, userId, pay.invoiceId, row.id, Math.min(change.amountCents!, owed), pay.requestId);
        if (!linked.ok) throw new PaymentRefused(linked.error);
      }
      return row.id;
    }
    const [old] = await tx.select().from(transactions).where(and(eq(transactions.id, id), ownedBy(transactions.userId, userId)));
    if (!old) return t("gone");
    if (await touchesClosedMonth(tx, userId, [monthFromDate(old.date), monthFromDate(change.date ?? old.date)])) return t("monthClosed");
    // A Transferência (T65) keeps its accounts and its category; another method has neither.
    if (change.paymentMethodCode !== undefined && change.paymentMethodCode !== old.paymentMethodCode) {
      if (change.paymentMethodCode === TRANSFER_METHOD) return t("useNewForTransfer");
      if (old.paymentMethodCode === TRANSFER_METHOD) Object.assign(change, { fromAccountId: null, toAccountId: null });
    }
    if (old.paymentMethodCode === TRANSFER_METHOD && change.categoryId !== undefined && change.paymentMethodCode === undefined) {
      return t("transferCategory");
    }
    const bad = await badReference(tx, userId, t, old, change, false);
    if (bad) return bad;
    // T129: a new method decides whether the launch has two amounts.
    if (change.paymentMethodCode !== undefined && change.paymentMethodCode !== old.paymentMethodCode) {
      const differs = await launchDiffers(tx as unknown as Db, userId, change.paymentMethodCode, null, null);
      if (differs) return t("toAmountRequired");
      change.toAmountCents = null;
    }
    // T187: a launch that pays an invoice stays an expense, and keeps at least what it pays.
    const linked = await linkedChangeRefusal(tx, userId, id, { ...old, ...withoutUndefined(change) });
    if (linked) return t(linked);
    const movesBills = BILL_FIELDS.some((f) => change[f] !== undefined && change[f] !== old[f]);
    const paid = movesBills && (await paidBillOf(tx, id));
    if (paid) return t("paidBillLocked", { month: billMonthName(paid, locale) });
    if (movesBills) {
      // T175: nor does moving a purchase onto one.
      const target = await paidBillFor(tx, userId, { ...old, ...withoutUndefined(change) });
      if (target) return t("paidBillNoPurchases", { month: billMonthName(target, locale) });
    }
    // T176: a bill's payment keeps what made it a payment; delete it to reopen the bill.
    const [pays] = await tx.select({ month: cardBills.month }).from(cardBills).where(eq(cardBills.paidBy, id));
    if (pays && PAYMENT_FIELDS.some((f) => change[f] !== undefined && change[f] !== old[f])) return t("billPaymentLocked", { month: billMonthName(pays.month, locale) });
    await tx.update(transactions).set(change).where(and(eq(transactions.id, id), ownedBy(transactions.userId, userId)));
    if (movesBills) await syncBillItems(tx, id);
    return id;
  }).catch(async (error: unknown) => {
    if (error instanceof PaymentRefused) return (await getTranslations("invoiceErrors"))(error.key as never);
    throw error;
  });
}

/** Creates a transaction, or updates the one named by the form's `id`; with `billId`, a new one pays that bill. */
export async function saveTransaction(_: SaveState, formData: FormData): Promise<SaveState> {
  const userId = await requireUser();
  const parsed = transactionSchema.safeParse(Object.fromEntries(formData));
  const { t } = await messages();
  if (!parsed.success) return { ok: false, errors: translateErrors(fieldErrors(parsed.error), t) };

  const dateError = await beforeOpening(userId, parsed.data);
  if (dateError) return { ok: false, errors: { date: dateError } };

  // No id → new transaction. A malformed one must not fall through to an insert.
  const rawId = formData.get("id");
  const id = rawId ? Number(rawId) : null;
  if (id !== null && !validId(id)) return { ok: false, message: t("invalid") };
  const rawBill = formData.get("billId");
  const billId = rawBill ? Number(rawBill) : null;
  if (billId !== null && (!validId(billId) || id !== null)) return { ok: false, message: t("invalidBill") };

  let change: Change;
  if (parsed.data.paymentMethodCode === TRANSFER_METHOD) {
    const categoryId = await getTransferCategoryId(db(), userId);
    if (!categoryId) return { ok: false, message: t("noTransferCategory") };
    change = { ...parsed.data, categoryId };
  } else {
    change = parsed.data as Change;
  }
  // T129: two amounts exactly when the accounts' currencies differ.
  const differs = await launchDiffers(db(), userId, parsed.data.paymentMethodCode, parsed.data.fromAccountId, parsed.data.toAccountId);
  if (differs && change.toAmountCents == null) return { ok: false, errors: { toAmount: t("toAmountRequired") } };
  if (!differs && change.toAmountCents != null) return { ok: false, errors: { toAmount: t("toAmountSame") } };

  // T189: PDFs uploaded in the form go on the new transaction once it is saved (a new one only, never a bill's payment).
  const documentIds = id === null && billId === null ? [...new Set(formData.getAll("documentId").filter((v): v is string => typeof v === "string"))] : [];
  if (documentIds.length) {
    if (!documentsEnabled() || documentIds.length > 10 || !documentIds.every(isUuid)) return { ok: false, message: t("invalid") };
    const [category] = await db().select({ kind: categories.kind, role: categories.role }).from(categories).where(and(eq(categories.id, change.categoryId as number), ownedBy(categories.userId, userId)));
    if (!category || !payable(category, change.amountCents as number)) return { ok: false, message: (await getTranslations("invoiceErrors"))("transactionNotPayable") };
  }

  // T190: a new transaction made to pay an invoice (the budget's "create payment"), linked in the same database transaction.
  const rawInvoice = formData.get("invoiceId");
  const rawRequest = formData.get("requestId");
  let pay: InvoicePayment | null = null;
  if (rawInvoice) {
    pay = { invoiceId: Number(rawInvoice), requestId: String(rawRequest ?? "") };
    if (!documentsEnabled() || id !== null || billId !== null || !validId(pay.invoiceId) || !isUuid(pay.requestId)) return { ok: false, message: t("invalid") };
  }

  let transactionId: number;
  try {
    const result = await write(userId, id, change, billId, pay);
    if (typeof result === "string") return { ok: false, message: result };
    transactionId = result;
  } catch (error) {
    if (isForeignKeyError(error)) return { ok: false, message: t("unknownCategoryOrMethod") };
    const check = checkKey(error);
    if (check === "negativeOnlyOnCard") return { ok: false, errors: { amount: t(check) } };
    if (check) return { ok: false, errors: { installments: t(check) } };
    throw error;
  }
  let attachFailed = 0;
  for (const documentId of documentIds) {
    if (!(await attachDocumentToTransaction(db(), userId, transactionId, documentId)).ok) attachFailed++;
  }
  refreshPages();
  return { ok: true, transactionId, ...(attachFailed ? { attachFailed } : {}) };
}

export type FieldState = { ok: true } | { ok: false; error?: string; message?: string }; // error: the field's, message: not tied to it

/**
 * Saves one field of a transaction (inline editing, T34), with the form's rules for that field.
 * The pages refresh with the change (revalidatePath), so nothing else comes back.
 */
export async function saveTransactionField(id: number, field: TransactionField, value: string): Promise<FieldState> {
  const userId = await requireUser();
  const { t } = await messages();
  if (!validId(id)) return { ok: false, message: t("invalid") };
  // `field` comes from the browser: only the form's fields, never id or another column.
  if (!Object.hasOwn(transactionFields.shape, field)) return { ok: false, message: t("invalidField") };

  const parsed = transactionFields.shape[field].safeParse(value);
  if (!parsed.success) return { ok: false, error: t(parsed.error.issues[0].message) };
  if (field === "date" || field === "paymentMethodCode") {
    const [row] = await db().select().from(transactions).where(and(eq(transactions.id, id), ownedBy(transactions.userId, userId)));
    const dateError = row && (await beforeOpening(userId, { ...row, [field]: parsed.data as string }));
    if (dateError) return { ok: false, error: dateError };
  }

  if (field === "toAmount") {
    const [row] = await db().select().from(transactions).where(and(eq(transactions.id, id), ownedBy(transactions.userId, userId)));
    if (!row || !(await launchDiffers(db(), userId, row.paymentMethodCode, row.fromAccountId, row.toAccountId))) return { ok: false, message: t("toAmountSame") };
  }
  const change = { [field === "amount" ? "amountCents" : field === "toAmount" ? "toAmountCents" : field]: parsed.data } as Change;
  try {
    const result = await write(userId, id, change);
    if (typeof result === "string") return { ok: false, message: result };
  } catch (error) {
    if (isForeignKeyError(error)) return { ok: false, error: t(field === "categoryId" ? "unknownCategory" : "unknownMethod") };
    const check = checkKey(error);
    if (check) return { ok: false, error: t(check) };
    throw error;
  }
  refreshPages();
  return { ok: true };
}

export type DeleteState = { ok: true; undoToken: string } | { ok: false; message: string };

/** Deletes a transaction and returns a short-lived offer after the deletion commits. */
export async function deleteTransaction(id: number): Promise<DeleteState> {
  const userId = await requireUser();
  const { t, locale } = await messages();
  if (!validId(id) || id > 2_147_483_647) return { ok: false, message: t("invalid") };

  const result = await db().transaction(async (tx): Promise<DeleteState> => {
    await lockLedger(tx, userId);
    const scope = and(eq(transactions.id, id), ownedBy(transactions.userId, userId));
    const [row] = await tx.select().from(transactions).where(scope).for("update");
    if (!row) return { ok: false, message: t("gone") };
    if (await touchesClosedMonth(tx, userId, [monthFromDate(row.date)])) return { ok: false, message: t("monthClosed") };
    const paid = await paidBillOf(tx, id);
    if (paid) return { ok: false, message: t("paidBillDelete", { month: billMonthName(paid, locale) }) };

    const references = await undoReferences(tx, userId, row);
    if (!references) return { ok: false, message: t("undoReferencesChanged") };
    const graph = await transactionBillGraph(tx, userId, id);
    const undoToken = signUndo({ row, graph, references }, UNDO_SECONDS, undoSigningKey());
    await tx.delete(transactions).where(scope);
    return { ok: true, undoToken };
  }).catch(() => {
    // Database errors can contain the captured values in their query parameters.
    throw new Error("Transaction deletion could not be confirmed");
  });
  if (result.ok) refreshPages();
  return result;
}

export type RestoreState = { ok: true; transactionId: number } | { ok: false; message: string };

export async function restoreTransaction(undoToken: unknown): Promise<RestoreState> {
  const requestTime = Date.now();
  const userId = await requireUser();
  const snapshot = verifyUndo(undoToken, userId, undoSigningKey(), requestTime);
  const { t, locale } = await messages();
  if (!snapshot) return { ok: false, message: t("undoUnavailable") };
  const { row, graph, references } = snapshot;
  const success = { ok: true, transactionId: row.id } as const;

  const result = await db().transaction(async (tx): Promise<RestoreState> => {
    await lockLedger(tx, userId);

    const restoreExisting = async (existing: typeof transactions.$inferSelect | undefined): Promise<RestoreState> =>
      existing && await sameUndoGraph(tx, userId, existing, snapshot) ? success : { ok: false, message: t("undoConflict") };
    const scope = and(eq(transactions.id, row.id), ownedBy(transactions.userId, userId));
    const [existing] = await tx.select().from(transactions).where(scope).for("update");
    if (existing) return restoreExisting(existing);

    if (await touchesClosedMonth(tx, userId, [monthFromDate(row.date)])) return { ok: false, message: t("monthClosed") };
    if (!isDeepStrictEqual(await undoReferences(tx, userId, row), references)) return { ok: false, message: t("undoReferencesChanged") };
    const itemProblem = await checkUndoItems(tx, userId, snapshot);
    if (itemProblem) return { ok: false, message: t(itemProblem === "paid" ? "undoPaidPurchase" : "undoCardChanged") };

    if (graph.payment) {
      const [bill] = await tx.select({ id: cardBills.id }).from(cardBills)
        .innerJoin(cards, eq(cards.id, cardBills.cardId))
        .where(and(eq(cardBills.id, graph.payment.id), eq(cardBills.cardId, graph.payment.cardId),
          eq(cardBills.month, graph.payment.month), ownedBy(cards.userId, userId)))
        .for("no key update", { of: [cardBills, cards] });
      if (!bill) return { ok: false, message: t("undoCardChanged") };
      const refusal = await billPaymentRefusal(tx, userId, bill.id, row, t, locale);
      if (refusal) return { ok: false, message: refusal };
    }

    if (!(await linksStillFit(tx, userId, row.id, graph.invoices))) return { ok: false, message: t("undoInvoicesChanged") };

    const [inserted] = await tx.insert(transactions).values(row)
      .onConflictDoNothing({ target: transactions.id }).returning({ id: transactions.id });
    if (!inserted) {
      const [conflicting] = await tx.select().from(transactions).where(scope).for("update");
      return restoreExisting(conflicting);
    }
    if (graph.items.length) {
      await tx.insert(billItems).values(graph.items.map(({ bill, installment, amountCents }) =>
        ({ transactionId: row.id, billId: bill.id, installment, amountCents })));
    }
    if (graph.payment) await tx.update(cardBills).set({ paidBy: row.id }).where(eq(cardBills.id, graph.payment.id));
    await restoreLinks(tx, userId, row.id, graph.invoices);
    return success;
  }).catch((error: unknown): RestoreState => {
    if (isForeignKeyError(error) || brokenCheck(error) !== null) return { ok: false, message: t("undoReferencesChanged") };
    throw new Error("Transaction restoration could not be confirmed");
  });
  if (result.ok) refreshPages();
  return result;
}
