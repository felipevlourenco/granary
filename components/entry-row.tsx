"use client";

import { useTranslations } from "next-intl";
import { type KeyboardEvent, useRef, useState, useTransition } from "react";
import { Combobox, DateInput, IconButton, TextField } from "tintora";
import { useDateLocale } from "./use-date-locale";
import { CategoryCombobox } from "./category-combobox";
import { pickableCategories } from "@/lib/domain/transaction-type";
import { saveTransaction } from "@/app/transactions/actions";
import { CURRENCY_SYMBOL } from "@/lib/currency";
import type { CategoryOption, DescriptionSuggestion, MethodOption } from "@/lib/domain/transactions";
import { type FieldErrors, fieldErrors, transactionSchema, translateErrors } from "@/lib/schemas/transaction.schema";
import "./entry-row.scss";

const PlusIcon = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
    <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

const FIELDS = ["date", "description", "amount", "toAmount", "categoryId", "paymentMethodCode", "installments"] as const;

interface Props {
  defaultDate: string;
  categories: CategoryOption[];
  methods: MethodOption[];
  suggestions: DescriptionSuggestion[]; // most recently used first
  onSaved: (id: number) => void;
  newestCell: (field: string) => HTMLElement | null | undefined; // the newest transaction's cell in that column, for ↓
}

/**
 * The dashed box above the list, always ready for the next transaction (wide screens): Tab across,
 * Enter saves. It clears but keeps the date and the payment method, and the cursor goes
 * back to Descrição. Parcelas and Chegou show only when the method asks, on a second line. Mount it with a `key` per month.
 */
export function EntryRow({ defaultDate, categories, methods, suggestions, onSaved, newestCell }: Props) {
  const t = useTranslations("transactions");
  const dateLocale = useDateLocale();
  const errorWords = useTranslations("transactionErrors");
  const [date, setDate] = useState(defaultDate);
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [method, setMethod] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [installments, setInstallments] = useState("1");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, start] = useTransition();
  const form = useRef<HTMLFormElement>(null);
  // Set by hand for this transaction: a suggestion never overwrites them (a Meio kept from the last one is not).
  const [picked, setPicked] = useState({ category: false, method: false });
  const chosen = methods.find((m) => m.value === method);
  const card = chosen?.startsOn;
  // T129: a transfer method between two currencies takes the amount that left and the amount that arrived.
  const toCurrency = chosen?.kind === "transfer" && chosen.currency && chosen.toCurrency !== chosen.currency ? chosen.toCurrency : null;
  const [toAmount, setToAmount] = useState("");

  const focus = (field: string) => form.current?.querySelector<HTMLElement>(`[data-cell="new:${field}"]`)?.focus();
  const refused = (found: FieldErrors) => {
    setErrors(found);
    const first = FIELDS.find((field) => found[field]);
    if (first) focus(first);
  };
  const edited = (field: keyof FieldErrors) => setErrors((found) => ({ ...found, [field]: undefined }));

  // What was typed starts a description used before (the latest one): offered, and Tab accepts it.
  const typed = description.trim().toLowerCase();
  const suggestion =
    typed.length >= 2 && !errors.description
      ? suggestions.find((s) => s.description.toLowerCase().startsWith(typed) && methods.some((m) => m.value === s.paymentMethodCode && !m.retired))
      : undefined;
  const accept = (s: DescriptionSuggestion) => {
    setDescription(s.description);
    if (!picked.category) setCategory(s.categoryId);
    if (!picked.method) setMethod(s.paymentMethodCode);
    focus("amount");
  };

  const add = () => {
    if (pending) return;
    const values = { date, description, amount, categoryId: category ?? "", paymentMethodCode: method ?? "", ...(card && { installments }), ...(toCurrency && { toAmount }) };
    const parsed = transactionSchema.safeParse(values);
    if (!parsed.success) return refused(translateErrors(fieldErrors(parsed.error), errorWords));
    start(async () => {
      const result = await saveTransaction({ ok: false }, toFormData(values));
      if (!result.ok) return refused(result.errors ?? { description: result.message });
      setDescription("");
      setCategory(null);
      setPicked({ category: false, method: false });
      setAmount("");
      setToAmount("");
      setInstallments("1");
      setErrors({});
      focus("description");
      onSaved(result.transactionId);
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    const target = event.target as HTMLElement;
    if (!(target instanceof HTMLInputElement) || event.defaultPrevented) return;
    if (event.key === "Tab" && !event.shiftKey && suggestion && target.dataset.cell === "new:description") {
      event.preventDefault();
      accept(suggestion);
    } else if (event.key === "Enter") {
      event.preventDefault();
      add();
    } else if (event.key === "ArrowDown" && ["new:description", "new:amount"].includes(target.dataset.cell ?? "")) {
      // Down from a text field reaches the newest transaction (a Combobox's arrows open its list).
      const to = newestCell(target.dataset.cell!.slice("new:".length));
      if (to) {
        event.preventDefault();
        to.focus();
      }
    }
  };

  return (
    <div className="entry-row">
      <form ref={form} className="entry-row__box" aria-label={t("add")} data-tour="transactions-entry" onKeyDown={onKeyDown} onSubmit={(event) => event.preventDefault()}>
        <DateInput ref={(el) => el?.setAttribute("data-cell", "new:date")} label={t("date")} size="medium" locale={dateLocale} value={date || null} onChange={(v) => { setDate(v ?? ""); edited("date"); }} error={errors.date} />
        <TextField label={t("description")} placeholder={t("new")} size="medium" autoComplete="off" value={description} onChange={(e) => { setDescription(e.target.value); edited("description"); }} error={errors.description} hint={suggestion && t("suggestion", { text: `${suggestion.description} · ${suggestion.subgroup} · ${suggestion.paymentMethodCode}` })} data-cell="new:description" />
        <CategoryCombobox label={t("category")} size="medium" options={pickableCategories(categories)} value={category} onValueChange={(next) => { setCategory(next); setPicked((p) => ({ ...p, category: true })); edited("categoryId"); }} emptyLabel={t("noCategory")} error={errors.categoryId} data-cell="new:categoryId" />
        <Combobox label={t("paymentMethod")} size="medium" options={methods.filter((m) => !m.retired)} value={method} onValueChange={(next) => { setMethod(next); setPicked((p) => ({ ...p, method: true })); edited("paymentMethodCode"); }} emptyLabel={t("noMethod")} error={errors.paymentMethodCode} data-cell="new:paymentMethodCode" />
        <TextField label={t("amountIn", { symbol: CURRENCY_SYMBOL[chosen?.currency ?? "EUR"] })} placeholder={t("amountPlaceholder")} size="medium" inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => { setAmount(e.target.value); edited("amount"); }} error={errors.amount} data-cell="new:amount" />
        {(toCurrency || card) && (
          <div className="entry-row__extra">
            {toCurrency && (
              <TextField label={t("arrivesIn", { symbol: CURRENCY_SYMBOL[toCurrency] })} placeholder={t("amountPlaceholder")} size="medium" inputMode="decimal" autoComplete="off" value={toAmount} onChange={(e) => { setToAmount(e.target.value); edited("toAmount"); }} error={errors.toAmount} data-cell="new:toAmount" />
            )}
            {card && (
              <TextField label={t("installments")} placeholder={t("installments")} size="medium" type="number" inputMode="numeric" min={1} max={48} value={installments} onChange={(e) => { setInstallments(e.target.value); edited("installments"); }} error={errors.installments} data-cell="new:installments" />
            )}
          </div>
        )}
        <IconButton className="entry-row__add" size="medium" icon={<PlusIcon />} aria-label={t("add")} onClick={add} />
      </form>
      <p className="entry-row__help">{t("entryHelp")}</p>
    </div>
  );
}

function toFormData(values: Record<string, string | undefined>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.set(name, value ?? "");
  return form;
}
