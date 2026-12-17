"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Checkbox, DateInput, Select, Textarea, TextField } from "tintora";
import { useDateLocale } from "./use-date-locale";
import { REMINDER_OFFSETS } from "../lib/domain/reminder-dates";
import type { InvoiceFormErrors, InvoiceFormValues } from "../lib/invoice-form";
import "./invoice-details-form.scss";

interface Props {
  values: InvoiceFormValues;
  onChange: (values: InvoiceFormValues) => void;
  errors?: InvoiceFormErrors;
  /** The kind cannot change once an invoice exists. */
  kindLocked?: boolean;
  /** No type picker (the budget plans invoices only). */
  hideKind?: boolean;
  disabled?: boolean;
  /** More fields of the caller's (the planned category and month, T190), after the notes. */
  children?: ReactNode;
}

/**
 * T188: the fields of an invoice or a receipt, shared by the attachment flow (T189) and the planned one (T190). It holds no state:
 * the parent owns the values (so a failed upload or save never loses them) and shows the errors, which are keys of
 * "invoiceErrors". A receipt owes nothing, so its amount is optional and it has no due date.
 */
export function InvoiceDetailsForm({ values, onChange, errors = {}, kindLocked, hideKind, disabled, children }: Props) {
  const t = useTranslations("documents.form");
  const dateLocale = useDateLocale();
  const e = useTranslations("invoiceErrors");
  const set = <K extends keyof InvoiceFormValues>(key: K, value: InvoiceFormValues[K]) => onChange({ ...values, [key]: value });
  const error = (field: keyof InvoiceFormErrors) => (errors[field] ? e(errors[field] as never) : undefined);
  const receipt = values.kind === "receipt";

  return (
    <div className="invoice-details-form">
      {!hideKind && <Select
        className="wide"
        aria-label={t("kind")}
        value={values.kind}
        disabled={disabled || kindLocked}
        onValueChange={(kind) => onChange({ ...values, kind, dueDate: kind === "receipt" ? "" : values.dueDate })}
        options={[
          { value: "invoice", label: t("invoice") },
          { value: "receipt", label: t("receipt") },
        ]}
      />}
      <TextField className="wide" label={t("title")} hint={t("titleHint")} value={values.title} required disabled={disabled} maxLength={200} error={error("title")} onChange={(ev) => set("title", ev.target.value)} />
      <TextField label={t("amount")} hint={receipt ? t("amountOptional") : undefined} inputMode="decimal" value={values.amount} required={!receipt} disabled={disabled} error={error("amount")} onChange={(ev) => set("amount", ev.target.value)} />
      <DateInput label={t("issueDate")} locale={dateLocale} clearable value={values.issueDate || null} disabled={disabled} error={error("issueDate")} onChange={(v) => set("issueDate", v ?? "")} />
      {!receipt && <DateInput label={t("dueDate")} locale={dateLocale} clearable value={values.dueDate || null} disabled={disabled} error={error("dueDate")} onChange={(v) => set("dueDate", v ?? "")} />}
      {!receipt && values.dueDate && (
        <fieldset className="wide invoice-details-form__reminders" disabled={disabled}>
          <legend>{t("remind")}</legend>
          {REMINDER_OFFSETS.map((offset) => (
            <label key={offset}>
              <Checkbox
                aria-label={t(`remindOptions.${offset}` as never)}
                checked={values.reminders.includes(offset)}
                onCheckedChange={(on) => set("reminders", on ? [...values.reminders, offset] : values.reminders.filter((o) => o !== offset))}
              />
              {t(`remindOptions.${offset}` as never)}
            </label>
          ))}
          <small>{t("remindHint")}</small>
        </fieldset>
      )}
      <TextField label={t("reference")} value={values.reference} disabled={disabled} maxLength={100} onChange={(ev) => set("reference", ev.target.value)} />
      <Textarea className="wide" label={t("notes")} value={values.notes} disabled={disabled} maxLength={2000} rows={3} onChange={(ev) => set("notes", ev.target.value)} />
      {children}
    </div>
  );
}
