"use client";

import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Alert, AttachmentIndicator, Button, Modal, Select, Spinner, Tag, TextField } from "tintora";
import { saveBudgetEntries } from "@/app/budget/actions";
import {
  changeInvoice, detachInvoiceDocument, linkPayment, loadCellInvoices, loadInvoice, paymentFormOptions, removeInvoice, saveCellInvoice, searchPayments, unlinkPayment,
} from "@/app/budget/invoice-actions";
import type { Locale } from "@/i18n/locales";
import { emptyInvoiceForm, type InvoiceFormErrors, type InvoiceFormValues, parseInvoiceForm } from "@/lib/invoice-form";
import type { CellInvoice, CellInvoices, CellRef, PaymentCandidate } from "@/lib/domain/planned-invoices";
import { formatDate, formatAmountInput, formatEuro } from "@/lib/format";
import { parseAmountCents } from "@/lib/schemas/transaction.schema";
import { AttachmentList } from "./attachment-list";
import { DocumentUploadField } from "./document-upload-field";
import { InvoiceDetailsForm } from "./invoice-details-form";
import { TransactionForm } from "./transaction-form";
import "./planned-invoices.scss";

type PaymentOptions = NonNullable<Awaited<ReturnType<typeof paymentFormOptions>>>;

type View =
  | { kind: "list" }
  | { kind: "form"; invoice: CellInvoice | null }
  | { kind: "cancel"; invoice: CellInvoice }
  | { kind: "settle"; invoice: CellInvoice }
  | { kind: "delete"; invoice: CellInvoice }
  | { kind: "pick"; invoice: CellInvoice }
  | { kind: "create"; invoice: CellInvoice; options: PaymentOptions };

export interface CategoryChoice {
  id: number;
  label: string;
}

interface Props {
  /** The budget cell whose invoices these are (T190). With none, the dialog is about `invoiceId` (T192), or a new invoice when that is missing too. */
  cell?: CellRef;
  invoiceId?: number;
  /** For an invoice that is not in a cell: the categories it can be planned in, if the person picks one. */
  categories?: CategoryChoice[];
  /** "Impostos, março": what the dialog is called. */
  subject: string;
  maxBytes: number;
  onClose: () => void;
}

const fromInvoice = (invoice: CellInvoice, locale: Locale): InvoiceFormValues => ({
  kind: "invoice", title: invoice.title, reference: invoice.reference ?? "", issueDate: invoice.issueDate ?? "", dueDate: invoice.dueDate ?? "",
  amount: formatAmountInput(invoice.expectedCents ?? 0, locale), notes: invoice.notes ?? "", reminders: invoice.reminderOffsets,
});

/**
 * T190: the invoices planned in one cell of the budget: list, add, edit, cancel, settle, link or create the payment. Opened from the
 * cell's menu or its count, never from a click on the value. It changes no amount by itself: the planned value moves only on its own
 * button (through the budget's save, with its closed-month lock), and paying creates or links a transaction only when confirmed.
 */
export function PlannedInvoicesDialog({ cell, invoiceId, categories = [], subject, maxBytes, onClose }: Props) {
  const t = useTranslations("documents.planned");
  const errors = useTranslations("invoiceErrors");
  const locale = useLocale() as Locale;
  const money = (cents: number) => formatEuro(cents, locale);
  const [loaded, setLoaded] = useState<{ today: string; data: CellInvoices } | null>(null);
  const fresh = !cell && invoiceId === undefined; // a new invoice from the overview: nothing to list, and done when it is saved
  const [view, setView] = useState<View>(fresh ? { kind: "form", invoice: null } : { kind: "list" });
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Closing unmounts the dialog, so the Modal cannot hand the focus back: remember what had it (none while rendering on the server).
  const [opener] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));
  const close = () => {
    onClose();
    requestAnimationFrame(() => {
      if (opener?.isConnected) opener.focus();
    });
  };
  const words = (key: string) => (errors.has(key as never) ? errors(key as never) : t("failed"));

  const fetchInvoices = useCallback(
    () => (cell ? loadCellInvoices({ categoryId: cell.categoryId, year: cell.year, month: cell.month }) : invoiceId !== undefined ? loadInvoice(invoiceId) : Promise.resolve(null)),
    [cell, invoiceId],
  );
  const reload = useCallback(async () => {
    const result = await fetchInvoices();
    if (!result) return;
    if (result.ok) setLoaded(result);
    else setProblem(t("loadFailed"));
  }, [fetchInvoices, t]);
  useEffect(() => {
    let live = true;
    fetchInvoices().then((result) => {
      if (!live || !result) return;
      if (result.ok) setLoaded(result);
      else setProblem(t("loadFailed"));
    });
    return () => {
      live = false;
    };
  }, [fetchInvoices, t]);

  /** Runs one change: a refusal shows under the title, a success reloads the list. */
  const run = async (work: Promise<{ ok: true } | { ok: false; error?: string; message?: string }>, then?: () => void) => {
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await work;
      if (!result.ok) return setProblem(result.message ?? words(result.error ?? ""));
      await reload();
      then?.();
    } catch {
      setProblem(t("failed"));
    } finally {
      setBusy(false);
    }
  };
  const back = () => {
    setProblem(undefined);
    setView({ kind: "list" });
  };

  const data = loaded?.data;
  const title = fresh || invoiceId !== undefined
    ? view.kind === "form" ? t(view.invoice ? "editTitle" : "newTitle", { cell: subject }) : subject
    : view.kind === "form" ? t(view.invoice ? "editTitle" : "newTitle", { cell: subject }) : t("title", { cell: subject });

  // ---- the views ----
  let body: ReactNode;
  let actions: ReactNode;
  if (view.kind === "form") {
    body = <InvoiceEditor key={view.invoice?.id ?? "new"} invoice={view.invoice} cell={cell ?? null} categories={categories} maxBytes={maxBytes} onSaved={async () => { if (fresh) return close(); await reload(); back(); }} onBack={fresh ? close : back} onProblem={setProblem} />;
  } else if (view.kind === "cancel") {
    const { invoice } = view;
    body = <p>{t("cancelText", { title: invoice.title })}</p>;
    actions = (
      <>
        <Button variant="secondary" onClick={back} data-autofocus>{t("keep")}</Button>
        <Button variant="primary" className="button--destructive" loading={busy} onClick={() => run(changeInvoice(invoice.id, "cancel"), back)}>{t("cancelGo")}</Button>
      </>
    );
  } else if (view.kind === "delete") {
    const { invoice } = view;
    body = <p>{t("deleteText", { title: invoice.title, payments: invoice.payments.length, documents: invoice.documents.length })}</p>;
    actions = (
      <>
        <Button variant="secondary" onClick={back} data-autofocus>{t("keep")}</Button>
        <Button variant="primary" className="button--destructive" loading={busy} onClick={() => run(removeInvoice(invoice.id), close)}>{t("deleteGo")}</Button>
      </>
    );
  } else if (view.kind === "settle") {
    body = <SettleForm invoice={view.invoice} busy={busy} onBack={back} onSettle={(reason) => run(changeInvoice(view.invoice.id, "settle", reason), back)} />;
  } else if (view.kind === "pick") {
    body = <PaymentPicker invoice={view.invoice} busy={busy} onBack={back} onLink={(transactionId, cents) => run(linkPayment(view.invoice.id, transactionId, cents), back)} />;
  } else {
    body = (
      <>
        {data && cell && (
          <dl className="planned-invoices__totals">
            <div><dt>{t("planned")}</dt><dd>{money(data.plannedCents)}</dd></div>
            <div><dt>{t("expected")}</dt><dd>{money(data.expectedCents)}</dd></div>
            <div><dt>{t("outstanding")}</dt><dd>{money(data.outstandingCents)}</dd></div>
          </dl>
        )}
        {data && cell && data.invoices.length > 0 && data.expectedCents !== data.plannedCents && (
          <p className="planned-invoices__set">
            <Button variant="secondary" size="small" loading={busy} onClick={() => run(saveBudgetEntries(cell.year, [{ categoryId: cell.categoryId, month: cell.month, cents: data.expectedCents }]))}>
              {t("setPlanned", { amount: money(data.expectedCents) })}
            </Button>
            <span>{t("setPlannedHint")}</span>
          </p>
        )}
        {!data && !problem && <Spinner aria-label={t("loading")} />}
        {data && data.invoices.length === 0 && <p>{t("empty")}</p>}
        <ul className="planned-invoices__list">
          {data?.invoices.map((invoice) => (
            <InvoiceRow
              key={invoice.id}
              invoice={invoice}
              money={money}
              locale={locale}
              busy={busy}
              onEdit={() => setView({ kind: "form", invoice })}
              onCancel={() => setView({ kind: "cancel", invoice })}
              onDelete={() => setView({ kind: "delete", invoice })}
              onSettle={() => setView({ kind: "settle", invoice })}
              onReopen={() => run(changeInvoice(invoice.id, "reopen"))}
              onLink={() => setView({ kind: "pick", invoice })}
              onCreate={() =>
                run((async () => {
                  const options = await paymentFormOptions();
                  if (!options) return { ok: false as const, error: "disabled" };
                  setView({ kind: "create", invoice, options });
                  return { ok: true as const };
                })())
              }
              onUnlink={(transactionId) => run(unlinkPayment(invoice.id, transactionId))}
              onDeleteDocument={async (id) => {
                // A document an invoice holds is taken off it first, then deleted from storage.
                const off = await detachInvoiceDocument(id);
                if (!off.ok) return setProblem(words(off.error));
                const gone = await fetch(`/api/documents/${id}`, { method: "DELETE" }).then((r) => r.ok, () => false);
                if (!gone) setProblem(t("failed"));
                await reload();
              }}
            />
          ))}
        </ul>
      </>
    );
    actions = (
      <>
        <Button variant="secondary" onClick={close}>{t("close")}</Button>
        {cell && <Button variant="primary" onClick={() => setView({ kind: "form", invoice: null })}>{t("add")}</Button>}
      </>
    );
  }

  return (
    <>
      <Modal open={view.kind !== "create"} onClose={close} title={title} closeLabel={t("close")} size="lg" actions={actions}>
        {problem && <Alert status="error">{problem}</Alert>}
        <div className="planned-invoices">{body}</div>
      </Modal>
      {view.kind === "create" && (
        <TransactionForm
          open
          defaultDate={view.options.today}
          categories={view.options.categories}
          methods={view.options.methods}
          accounts={view.options.accounts}
          invoicePayment={{
            invoiceId: view.invoice.id,
            title: view.invoice.title,
            description: view.invoice.title,
            amount: formatAmountInput(view.invoice.outstandingCents, locale),
            categoryId: String(view.invoice.cell?.categoryId ?? cell?.categoryId ?? ""),
          }}
          onClose={back}
          onSaved={async () => {
            await reload();
            back();
          }}
        />
      )}
    </>
  );
}

// ---- one invoice of the list ----

interface RowProps {
  invoice: CellInvoice;
  money: (cents: number) => string;
  locale: Locale;
  busy: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onDelete: () => void;
  onSettle: () => void;
  onReopen: () => void;
  onLink: () => void;
  onCreate: () => void;
  onUnlink: (transactionId: number) => void;
  onDeleteDocument: (id: string) => void | Promise<void>;
}

/** A status is always a word as well as a colour: "Unpaid", "Partly paid", "Paid", "Settled", "Cancelled", and "Overdue" beside it. */
function InvoiceRow({ invoice, money, locale, busy, onEdit, onCancel, onDelete, onSettle, onReopen, onLink, onCreate, onUnlink, onDeleteDocument }: RowProps) {
  const t = useTranslations("documents.planned");
  const open = invoice.status === "unpaid" || invoice.status === "partial";
  const variant = invoice.status === "paid" ? "success" : invoice.status === "unpaid" || invoice.status === "partial" ? "accent" : "neutral";
  return (
    <li className="planned-invoice" data-status={invoice.status}>
      <div className="planned-invoice__head">
        <strong>{invoice.title}</strong>
        <Tag size="small" variant={variant}>{t(`status.${invoice.status}`)}</Tag>
        {invoice.overdue && <Tag size="small" variant="accent">{t("status.overdue")}</Tag>}
      </div>
      <p className="planned-invoice__meta">
        {invoice.dueDate ? t("due", { date: formatDate(invoice.dueDate, locale) }) : t("noDue")}
        {invoice.reference ? ` · ${t("reference", { reference: invoice.reference })}` : ""}
        {` · ${t("expected")} ${money(invoice.expectedCents ?? 0)} · ${t("paid")} ${money(invoice.allocatedCents)} · ${t("outstanding")} ${money(invoice.outstandingCents)}`}
        {invoice.differenceCents ? ` · ${t("difference", { amount: money(Math.abs(invoice.differenceCents)) })}` : ""}
      </p>
      {invoice.settledReason && <p className="planned-invoice__meta">{invoice.settledReason}</p>}
      <h3 className="planned-invoices__section">{t("payments")}</h3>
      {invoice.payments.length === 0 ? (
        <p className="planned-invoice__meta">{t("noPayments")}</p>
      ) : (
        <ul className="planned-invoice__payments">
          {invoice.payments.map((p) => (
            <li key={p.transactionId}>
              <span>{p.description} · {formatDate(p.date, locale)} · {money(p.allocatedCents)}</span>
              <Button variant="ghost" size="small" disabled={busy} aria-label={t("unlink", { name: p.description })} onClick={() => onUnlink(p.transactionId)}>{t("unlinkShort")}</Button>
            </li>
          ))}
        </ul>
      )}
      {invoice.documents.length > 0 && (
        <>
          <h3 className="planned-invoices__section">{t("documents")}</h3>
          <AttachmentList documents={invoice.documents} onDelete={onDeleteDocument} disabled={busy} />
        </>
      )}
      <div className="planned-invoice__actions">
        {(open || invoice.status === "paid") && <Button variant="secondary" size="small" disabled={busy} onClick={onEdit}>{t("edit")}</Button>}
        {open && <Button variant="secondary" size="small" disabled={busy} onClick={onLink}>{t("linkPayment")}</Button>}
        {open && <Button variant="secondary" size="small" disabled={busy} onClick={onCreate}>{t("createPayment")}</Button>}
        {open && <Button variant="ghost" size="small" disabled={busy} onClick={onSettle}>{t("settle")}</Button>}
        {(invoice.status === "settled" || invoice.status === "cancelled") && <Button variant="secondary" size="small" disabled={busy} onClick={onReopen}>{t("reopen")}</Button>}
        {invoice.status !== "cancelled" && <Button variant="ghost" size="small" disabled={busy} onClick={onCancel}>{t("cancel")}</Button>}
        <Button variant="ghost" size="small" disabled={busy} onClick={onDelete}>{t("delete")}</Button>
      </div>
    </li>
  );
}

// ---- add or edit ----

interface EditorProps {
  invoice: CellInvoice | null;
  /** Fixed when the dialog is a budget cell's; null: the person may plan it in a category and month, or leave it unplanned. */
  cell: CellRef | null;
  categories: CategoryChoice[];
  maxBytes: number;
  onSaved: () => void | Promise<void>;
  onBack: () => void;
  onProblem: (message: string | undefined) => void;
}

/** The shared invoice form, with its PDFs: new ones are put on the invoice when it is saved. */
function InvoiceEditor({ invoice, cell, categories, maxBytes, onSaved, onBack, onProblem }: EditorProps) {
  const t = useTranslations("documents.planned");
  const errorWords = useTranslations("invoiceErrors");
  const locale = useLocale() as Locale;
  const [values, setValues] = useState<InvoiceFormValues>(() => (invoice ? fromInvoice(invoice, locale) : emptyInvoiceForm("invoice")));
  const [errors, setErrors] = useState<InvoiceFormErrors>({});
  const [uploaded, setUploaded] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [categoryId, setCategoryId] = useState(invoice?.cell ? String(invoice.cell.categoryId) : "");
  const [month, setMonth] = useState(invoice?.cell ? `${invoice.cell.year}-${String(invoice.cell.month).padStart(2, "0")}` : "");

  const save = async () => {
    const parsed = parseInvoiceForm(values);
    if (parsed.errors) return setErrors(parsed.errors);
    setErrors({});
    onProblem(undefined);
    if (!cell && !!categoryId !== /^\d{4}-\d{2}$/.test(month)) return onProblem(errorWords("invalidCell"));
    const planned = cell ?? (categoryId ? { categoryId: Number(categoryId), year: Number(month.slice(0, 4)), month: Number(month.slice(5)) } : null);
    setSaving(true);
    try {
      const { input } = parsed;
      const result = await saveCellInvoice(planned, invoice?.id ?? null, { title: input.title, reference: input.reference ?? "", issueDate: input.issueDate ?? "", dueDate: input.dueDate ?? "", expectedCents: input.expectedCents!, notes: input.notes ?? "", reminderOffsets: input.reminderOffsets ?? [] }, uploaded);
      if (!result.ok) {
        const field = ({ titleRequired: "title", invalidAmount: "amount", invalidDate: "dueDate", dueBeforeIssue: "dueDate", expectedBelowPaid: "amount" } as Record<string, keyof InvoiceFormErrors>)[result.error];
        return field ? setErrors({ [field]: result.error }) : onProblem(errorWords.has(result.error as never) ? errorWords(result.error as never) : t("failed"));
      }
      if (result.attachFailed) onProblem(t("failed"));
      await onSaved();
    } catch {
      onProblem(t("failed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="planned-invoices__editor">
      <InvoiceDetailsForm values={values} onChange={setValues} errors={errors} hideKind disabled={saving}>
        {!cell && categories.length > 0 && (
          <>
            <Select
              aria-label={t("category")}
              placeholder={t("category")}
              value={categoryId}
              disabled={saving}
              onValueChange={setCategoryId}
              options={[{ value: "", label: t("unplanned") }, ...categories.map((c) => ({ value: String(c.id), label: c.label }))]}
            />
            <TextField label={t("budgetMonth")} type="month" value={month} disabled={saving} hint={t("budgetMonthHint")} onChange={(ev) => setMonth(ev.target.value)} />
          </>
        )}
        <div className="wide planned-invoices__documents">
          <h3 className="planned-invoices__section">{t("documents")}</h3>
          {invoice && invoice.documents.length > 0 && <AttachmentList documents={invoice.documents} />}
          <DocumentUploadField
            maxBytes={maxBytes}
            attachLater
            disabled={saving}
            onBusyChange={setUploading}
            onUploaded={(id) => void setUploaded((list) => (list.includes(id) ? list : [...list, id]))}
            onRemoved={(id) => setUploaded((list) => list.filter((x) => x !== id))}
          />
        </div>
      </InvoiceDetailsForm>
      <div className="planned-invoices__buttons">
        <Button variant="secondary" disabled={saving} onClick={onBack}>{t("back")}</Button>
        <Button variant="primary" loading={saving} disabled={uploading} onClick={save}>{t("save")}</Button>
      </div>
    </div>
  );
}

// ---- settle ----

function SettleForm({ invoice, busy, onBack, onSettle }: { invoice: CellInvoice; busy: boolean; onBack: () => void; onSettle: (reason: string) => void }) {
  const t = useTranslations("documents.planned");
  const locale = useLocale() as Locale;
  const [reason, setReason] = useState("");
  return (
    <div className="planned-invoices__editor">
      <h3>{t("settleTitle", { title: invoice.title })}</h3>
      <p>{t("settleText", { amount: formatEuro(invoice.outstandingCents, locale) })}</p>
      <TextField label={t("reason")} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      <div className="planned-invoices__buttons">
        <Button variant="secondary" disabled={busy} onClick={onBack}>{t("back")}</Button>
        <Button variant="primary" loading={busy} onClick={() => onSettle(reason)}>{t("settleGo")}</Button>
      </div>
    </div>
  );
}

// ---- link an existing payment ----

function PaymentPicker({ invoice, busy, onBack, onLink }: { invoice: CellInvoice; busy: boolean; onBack: () => void; onLink: (transactionId: number, cents: number) => void }) {
  const t = useTranslations("documents.planned");
  const locale = useLocale() as Locale;
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<PaymentCandidate[] | null>(null);
  const [picked, setPicked] = useState<PaymentCandidate | null>(null);
  const [amount, setAmount] = useState("");
  const [amountError, setAmountError] = useState<string>();

  // Searches as the person types, a moment after the last key. The server links nothing.
  useEffect(() => {
    let current = true;
    const timer = setTimeout(async () => {
      const result = await searchPayments(invoice.id, query);
      if (current) setFound(result.ok ? result.candidates : []);
    }, query ? 250 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [invoice.id, query]);

  const choose = (candidate: PaymentCandidate) => {
    setPicked(candidate);
    setAmountError(undefined);
    setAmount(formatAmountInput(Math.min(candidate.availableCents, invoice.outstandingCents), locale));
  };
  const confirm = () => {
    const cents = parseAmountCents(amount);
    if (!picked || cents === null || cents <= 0) return setAmountError("invalidAmount");
    onLink(picked.id, cents);
  };
  const errors = useTranslations("invoiceErrors");

  return (
    <div className="planned-invoices__editor">
      <h3>{t("pickTitle", { title: invoice.title })}</h3>
      <TextField label={t("search")} hint={t("searchHint")} value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      {found !== null && found.length === 0 && <p>{t("noMatches")}</p>}
      <ul className="planned-invoices__candidates">
        {found?.map((c) => (
          <li key={c.id} data-picked={picked?.id === c.id || undefined}>
            <div>
              <strong>{c.description}</strong> {c.suggested && <Tag size="small" variant="accent">{t("suggested")}</Tag>}
              <p className="planned-invoice__meta">{formatDate(c.date, locale)} · {formatEuro(c.amountCents, locale)} · {t("available", { amount: formatEuro(c.availableCents, locale) })} · {c.category}</p>
            </div>
            <Button variant="secondary" size="small" disabled={busy} aria-pressed={picked?.id === c.id} onClick={() => choose(c)}>{t("pick")}</Button>
          </li>
        ))}
      </ul>
      {picked && (
        <TextField label={t("payAmount")} hint={t("chosen", { name: picked.description })} inputMode="decimal" value={amount} error={amountError && errors(amountError as never)} onChange={(e) => setAmount(e.target.value)} />
      )}
      <div className="planned-invoices__buttons">
        <Button variant="secondary" disabled={busy} onClick={onBack}>{t("back")}</Button>
        <Button variant="primary" loading={busy} disabled={!picked} onClick={confirm}>{t("linkGo")}</Button>
      </div>
    </div>
  );
}

// ---- the grid's way in ----

const InvoiceIcon = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
    <path d="M3.5 1.5h9v13l-2-1.2-2.5 1.2-2.5-1.2-2 1.2v-13zM6 5.5h4M6 8.5h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** The count of invoices planned in a cell, beside its value. A button of its own: it never takes the cell's click, edit or keys. */
export function PlannedInvoiceCount({ count, subject, onOpen }: { count: number; subject: string; onOpen: () => void }) {
  const t = useTranslations("documents.planned");
  return <AttachmentIndicator className="year-docs" icon={<InvoiceIcon />} count={count} size="small" variant="ghost" tabIndex={-1} label={() => t("count", { count, cell: subject })} onClick={onOpen} />;
}
