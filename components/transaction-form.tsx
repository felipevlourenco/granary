"use client";

import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/locales";
import { useActionState, useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Alert, Button, Chip, Combobox, DateInput, Modal, TextField } from "tintora";
import { useDateLocale } from "./use-date-locale";
import { CategoryCombobox } from "./category-combobox";
import { DocumentUploadField } from "./document-upload-field";
import { discardDocument } from "@/lib/documents-upload";
import { type SaveState, saveTransaction } from "@/app/transactions/actions";
import { CURRENCY_SYMBOL, type Currency } from "@/lib/currency";
import { billsLine } from "@/lib/domain/parcelas";
import { methodsFor, pickableCategories, pickedAfterSwitch, TRANSACTION_TYPES, type TransactionType } from "@/lib/domain/transaction-type";
import type { CategoryOption, MethodOption } from "@/lib/domain/transactions";
import { TRANSFER_METHOD } from "@/lib/schemas/payment-method.schema";
import { fieldErrors, parseAmountCents, transactionSchema, translateErrors } from "@/lib/schemas/transaction.schema";
import "./transaction-form.scss";

interface Props {
  open: boolean;
  defaultDate: string;
  categories: CategoryOption[];
  methods: MethodOption[];
  accounts?: { value: string; label: string; currency: Currency }[]; // for a Transferência (T65): without any, TR is not offered
  onClose: () => void;
  onSaved?: (id: number, attachFailed?: number) => void;
  /** Set when PDFs are on (T189): the new transaction can take receipts, attached when it is saved. */
  documents?: { maxBytes: number };
  payment?: BillPayment; // opened by "Registrar pagamento": pre-filled, and saving pays the bill
  invoicePayment?: InvoicePaymentPrefill; // opened from the budget's invoices (T190): pre-filled, and saving pays the invoice
}

/** A payment made for a planned invoice: the form opens with these, and what is saved is linked to the invoice in the same step. */
export interface InvoicePaymentPrefill {
  invoiceId: number;
  title: string;
  description: string;
  amount: string; // as typed: what is still owed
  categoryId: string;
}

/** A card bill's payment, as Novo lançamento opens it (T39). */
export interface BillPayment {
  billId: number;
  description: string;
  amount: string; // as typed: "1.234,56"
  categoryId: string;
  paymentMethodCode: string;
}

const TYPE_LABEL = { expense: "formTypeExpense", income: "formTypeIncome", transfer: "formTypeTransfer" } as const;

/**
 * "Novo lançamento" in a modal (editing happens in the table, T34). The shared zod schema
 * checks the fields before anything is sent; the server action checks them
 * again and writes. Mount it with a fresh `key` per opening for a clean form.
 */
export function TransactionForm({ open, defaultDate, categories, methods, accounts = [], onClose, onSaved, payment, invoicePayment, documents }: Props) {
  const t = useTranslations("transactions");
  const errorWords = useTranslations("transactionErrors");
  const docWords = useTranslations("documents.transaction");
  const locale = useLocale() as Locale;
  const dateLocale = useDateLocale();
  const [method, setMethod] = useState<string | null>(payment?.paymentMethodCode ?? null);
  const [category, setCategory] = useState<string | null>(payment?.categoryId ?? invoicePayment?.categoryId ?? null);
  // TX-V13: Despesa, Receita or Transferência filters the categories and the methods; a bill's or an invoice's payment has no switch.
  const switchable = !payment && !invoicePayment;
  const [type, setType] = useState<TransactionType>("expense");
  const offered = switchable ? type : null;
  // Date, amount and parcelas are followed as typed, for the line naming the card bills.
  const [date, setDate] = useState(defaultDate);
  const [amount, setAmount] = useState(payment?.amount ?? invoicePayment?.amount ?? "");
  // One key per opening: a second submit of the same form gets the transaction back, never a second one (T190).
  const [requestId] = useState(() => crypto.randomUUID());
  const [installments, setInstallments] = useState("1");
  const transfer = method === TRANSFER_METHOD;
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const chosen = methods.find((m) => m.value === method);
  const card = chosen?.startsOn;
  // Under Meio: the accounts it moves money out of and into.
  const effect = transfer ? t("chooseAccounts") : [chosen?.from && t("moneyOut", { account: chosen.from }), chosen?.to && t("moneyIn", { account: chosen.to })].filter(Boolean).join(" ");
  // The amount is in the currency of the method's account; a Transferência's, of the account it takes from. One currency per launch.
  const currency: Currency = (transfer ? accounts.find((a) => a.value === from)?.currency : methods.find((m) => m.value === method)?.currency) ?? "EUR";
  // T129: a transfer between currencies takes a second amount, in the currency of the account that receives.
  const [toAmount, setToAmount] = useState("");
  const toCurrency: Currency | null = transfer ? (accounts.find((a) => a.value === to)?.currency ?? null) : (chosen?.toCurrency ?? null);
  const twoAmounts = toCurrency !== null && !!currency && (transfer ? !!from && !!to : chosen?.kind === "transfer") && toCurrency !== currency;
  const cents = parseAmountCents(amount);
  const arrived = parseAmountCents(toAmount);
  const rate = twoAmounts && cents && arrived && cents > 0 && arrived > 0 ? arrived / cents : null; // information only
  const count = Number(installments);
  const bills =
    card && cents && Number.isInteger(count) && count >= 1 && count <= 48 && date ? billsLine(t, locale, date, cents, count, card, currency) : t("atOnce");
  // T189: PDFs the server has checked, held until Save; leaving without saving takes them off again.
  const [uploaded, setUploaded] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const onBusyChange = useCallback((busy: boolean) => setUploading(busy), []);
  const dismiss = () => {
    uploaded.forEach((id) => void discardDocument(id));
    onClose();
  };
  const [, startTransition] = useTransition();
  const [state, submit, pending] = useActionState(async (previous: SaveState, formData: FormData): Promise<SaveState> => {
    const parsed = transactionSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { ok: false, errors: translateErrors(fieldErrors(parsed.error), errorWords) };
    const result = await saveTransaction(previous, formData);
    if (result.ok) {
      onClose();
      onSaved?.(result.transactionId, result.attachFailed);
    }
    return result;
  }, { ok: false });
  // A field's error goes away once it's edited, and comes back only from the next submit.
  const [edited, setEdited] = useState<string[]>([]);
  const markEdited = (name: string) => setEdited((names) => (names.includes(name) ? names : [...names, name]));
  const errors = Object.fromEntries(Object.entries(state.errors ?? {}).filter(([name]) => !edited.includes(name)));
  // A refused save puts the cursor on the first marked field, in the order drawn.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.errors) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state]);
  // What no longer fits the new type goes; Transferência opens on TR.
  const switchTo = (next: TransactionType) => {
    const kept = pickedAfterSwitch(next, { category, method }, categories, methods, accounts.length > 0);
    setType(next);
    setCategory(kept.category);
    setMethod(kept.method);
    markEdited("categoryId");
    markEdited("paymentMethodCode");
  };

  return (
    <Modal
      open={open}
      onClose={dismiss}
      title={payment ? t("pay") : invoicePayment ? t("payInvoice", { title: invoicePayment.title }) : t("new")}
      closeLabel={t("close")}
      actions={
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t("cancel")}
          </Button>
          <Button variant="primary" type="submit" form="transaction-form" loading={pending} disabled={uploading}>
            {t("save")}
          </Button>
        </>
      }
    >
      {/* onSubmit, not action=: a form action resets the fields, which would wipe them on an error. */}
      <form
        id="transaction-form"
        ref={form}
        className="transaction-form"
        noValidate
        onChange={(event) => markEdited((event.target as { name: string }).name)}
        onSubmit={(event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          setEdited([]);
          startTransition(() => submit(formData));
        }}
      >
        {state.message && <Alert status="error">{state.message}</Alert>}
        {payment && <input type="hidden" name="billId" value={payment.billId} />}
        {invoicePayment && (
          <>
            <input type="hidden" name="invoiceId" value={invoicePayment.invoiceId} />
            <input type="hidden" name="requestId" value={requestId} />
          </>
        )}
        {uploaded.map((id) => <input key={id} type="hidden" name="documentId" value={id} />)}
        {switchable && (
          <div role="group" aria-label={t("formType")} className="transaction-form__type">
            {TRANSACTION_TYPES.map((value) => (
              <Chip key={value} selected={value === type} onClick={() => value !== type && switchTo(value)}>
                {t(TYPE_LABEL[value])}
              </Chip>
            ))}
          </div>
        )}
        <TextField
          className="transaction-form__amount"
          label={t("amountIn", { symbol: CURRENCY_SYMBOL[currency] })}
          name="amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="decimal"
          autoComplete="off"
          hint={t("amountHint")}
          error={errors.amount}
          data-autofocus
        />
        {twoAmounts && toCurrency && (
          <TextField
            className="transaction-form__amount"
            label={t("arrivesIn", { symbol: CURRENCY_SYMBOL[toCurrency] })}
            name="toAmount"
            value={toAmount}
            onChange={(e) => setToAmount(e.target.value)}
            inputMode="decimal"
            autoComplete="off"
            hint={rate ? t("rate", { from: CURRENCY_SYMBOL[currency], rate: new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(rate), to: CURRENCY_SYMBOL[toCurrency] }) : t("amountHint")}
            error={errors.toAmount}
          />
        )}
        <TextField label={t("description")} name="description" defaultValue={payment?.description ?? invoicePayment?.description} error={errors.description} />
        <div className="transaction-form__grid">
          {!transfer && (
            <CategoryCombobox
              label={t("category")}
              name="categoryId"
              options={pickableCategories(categories, payment?.categoryId)}
              type={offered}
              value={category}
              onValueChange={(next, createdKind) => {
                // A category saved as the other kind: the switch follows (and the pick below is kept).
                if (switchable && createdKind && createdKind !== type) switchTo(createdKind);
                setCategory(next);
                markEdited("categoryId");
              }}
              hint={t("searchHint")}
              emptyLabel={t("noCategory")}
              error={errors.categoryId}
            />
          )}
          <Combobox
            label={t("paymentMethod")}
            name="paymentMethodCode"
            options={methodsFor(offered, methods, accounts.length > 0)}
            value={method}
            onValueChange={(next) => {
              setMethod(next);
              markEdited("paymentMethodCode");
            }}
            hint={effect || undefined}
            emptyLabel={t("noMethod")}
            error={errors.paymentMethodCode}
          />
          <DateInput label={t("date")} name="date" locale={dateLocale} value={date || null} onChange={(v) => setDate(v ?? "")} error={errors.date} />
          {card && (
            <TextField
              label={t("installments")}
              name="installments"
              type="number"
              inputMode="numeric"
              min={1}
              max={48}
              value={installments}
              onChange={(e) => setInstallments(e.target.value)}
              hint={bills}
              error={errors.installments}
            />
          )}
        </div>
        {transfer && (
          <div className="transaction-form__grid">
            <Combobox
              label={t("from")}
              name="fromAccountId"
              options={accounts}
              value={from}
              onValueChange={(next) => {
                setFrom(next);
                markEdited("fromAccountId");
              }}
              emptyLabel={t("noAccount")}
              error={errors.fromAccountId}
            />
            <Combobox
              label={t("to")}
              name="toAccountId"
              options={accounts.filter((a) => a.value !== from)}
              value={to}
              onValueChange={(next) => {
                setTo(next);
                markEdited("toAccountId");
              }}
              emptyLabel={t("noAccount")}
              error={errors.toAccountId}
            />
          </div>
        )}
        {documents && !payment && !transfer && (
          <fieldset className="transaction-form__documents">
            <legend>{docWords("formTitle")}</legend>
            <p>{docWords("formHint")}</p>
            <DocumentUploadField
              maxBytes={documents.maxBytes}
              attachLater
              onBusyChange={onBusyChange}
              onUploaded={(id) => void setUploaded((list) => (list.includes(id) ? list : [...list, id]))}
              onRemoved={(id) => setUploaded((list) => list.filter((x) => x !== id))}
            />
          </fieldset>
        )}
      </form>
    </Modal>
  );
}
