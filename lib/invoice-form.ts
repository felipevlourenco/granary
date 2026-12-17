import type { InvoiceInput, InvoiceKind } from "./domain/invoices";
import { DEFAULT_REMINDER_OFFSETS } from "./domain/reminder-dates";
import { parseAmountCents } from "./schemas/transaction.schema";

/** The invoice form as typed: every field text, as inputs give it. The server checks again (cleanInvoice). */
export interface InvoiceFormValues {
  kind: InvoiceKind;
  title: string;
  reference: string;
  issueDate: string;
  dueDate: string;
  amount: string; // "49,90"
  notes: string;
  reminders: number[]; // days before the due date to remind (T191); only an invoice with a due date has any
}

export const emptyInvoiceForm = (kind: InvoiceKind = "invoice"): InvoiceFormValues => ({ kind, title: "", reference: "", issueDate: "", dueDate: "", amount: "", notes: "", reminders: kind === "invoice" ? DEFAULT_REMINDER_OFFSETS : [] });

export type InvoiceFormField = "title" | "issueDate" | "dueDate" | "amount";
/** An error is a key of "invoiceErrors" (messages/*.json). */
export type InvoiceFormErrors = Partial<Record<InvoiceFormField, string>>;

/** Turns what was typed into the domain's input, or the errors by field. Nothing here is trusted by the server. */
export function parseInvoiceForm(values: InvoiceFormValues): { input: InvoiceInput; errors?: never } | { input?: never; errors: InvoiceFormErrors } {
  const errors: InvoiceFormErrors = {};
  if (!values.title.trim()) errors.title = "titleRequired";
  const amount = values.amount.trim() ? parseAmountCents(values.amount) : null;
  if (values.amount.trim() ? amount === null || amount <= 0 : values.kind === "invoice") errors.amount = "invalidAmount";
  if (values.issueDate && values.dueDate && values.dueDate < values.issueDate) errors.dueDate = "dueBeforeIssue";
  if (Object.keys(errors).length) return { errors };
  return {
    input: {
      kind: values.kind, title: values.title, reference: values.reference, issueDate: values.issueDate || null, dueDate: values.dueDate || null,
      expectedCents: amount, notes: values.notes, reminderOffsets: values.kind === "invoice" ? values.reminders : [],
    },
  };
}
