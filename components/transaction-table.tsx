"use client";

import { MonthLock } from "./month-lock";
import type { Month } from "@/lib/domain/closed-months";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/locales";
import { ShortcutsLegend } from "./shortcuts-legend";
import { type CSSProperties, type ReactNode, startTransition, useEffect, useLayoutEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { Alert, Button, Card, EmptyState, IconButton, Modal, Table, Tag } from "tintora";
import { deleteTransaction, saveTransactionField } from "@/app/transactions/actions";
import { parcelas, shortBillMonth } from "@/lib/domain/parcelas";
import type { MonthKey } from "@/lib/domain/reference-month";
import { pickableCategories } from "@/lib/domain/transaction-type";
import type { CategoryOption, DescriptionSuggestion, MethodOption, Option, TransactionRow } from "@/lib/domain/transactions";
import { CURRENCY_SYMBOL, type Currency } from "@/lib/currency";
import type { TransactionType } from "@/lib/domain/transaction-type";
import { dayTotal, formatDate, formatDay, formatMoney, formatSignedMoney, monthInText } from "@/lib/format";
import { parseAmountCents, type TransactionField } from "@/lib/schemas/transaction.schema";
import { EntryRow } from "./entry-row";
import { gridTarget, moveCursor, useWideScreen } from "./grid-cursor";
import { InlineField } from "./inline-field";
import { InboxIcon } from "./empty-card";
import { PageHead } from "./page-head";
import { TRANSFER_METHOD } from "@/lib/schemas/payment-method.schema";
import { UNDO_SECONDS } from "@/lib/transaction-undo";
import { TransactionUndo, type UndoOffer } from "./transaction-undo";
import { TransactionForm } from "./transaction-form";
import type { AttachedDocument } from "./attachment-list";
import { TransactionAttachments } from "./transaction-attachments";
import { SaveStatus, useSaveFeedback } from "./save-feedback";
import "./transaction-table.scss";

const PlusIcon = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
    <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);
const TrashIcon = () => (
  <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true">
    <path d="M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** TX-V07: the day's net on its header, EUR rows only; "Transferência" when the day holds nothing else. */
function DayTotal({ rows, locale, label }: { rows: TransactionRow[]; locale: Locale; label: string }) {
  const total = dayTotal(rows);
  if (total === null) return null;
  if (total === "transfer") return <span className="transactions__day-total money-muted">{label}</span>;
  return <span className={`transactions__day-total ${total > 0 ? "money-income" : "money-expense"}`}>{formatSignedMoney({ kind: "income", amountCents: total, currency: "EUR" }, locale)}</span>;
}

const TABLE_ID = "transactions-list";
const tableElement = () => document.getElementById(TABLE_ID)!;

/** The newest transaction's cell in a column (the list's first), from the entry box's ↓; none while the list is empty. */
const newestCell = (field: string) => document.getElementById(TABLE_ID)?.querySelector<HTMLElement>(`[data-cell$=":${field}"]`);

/** ↑ from the newest row (the list's top edge) climbs into the entry box, to the same field, or to Valor when it has none. */
function climbToEntry(event: React.KeyboardEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  const field = target.dataset.cell?.split(":")[1];
  if (event.key !== "ArrowUp" || !field || target instanceof HTMLInputElement || event.altKey || event.ctrlKey || event.metaKey) return;
  const entry = document.querySelector<HTMLElement>(`[data-cell="new:${field}"]`) ?? document.querySelector<HTMLElement>('[data-cell="new:amount"]');
  if (!entry) return;
  event.preventDefault();
  entry.focus();
}

/** The note under a card purchase's amount: its parcelas and bills ("3x · jan/27–mar/27", "fatura jan/27"); null off a card. */
function billsNote(row: TransactionRow, methods: MethodOption[], locale: Locale, billOf: (month: string) => string): string | null {
  const startsOn = methods.find((m) => m.value === row.paymentMethodCode)?.startsOn;
  if (!startsOn) return null;
  const times = row.installments > 1 ? `${row.installments}x` : null;
  if (row.date < startsOn) return times; // before the card's bills: no bill to name
  const months = parcelas(row.date, row.amountCents, row.installments).map((p) => shortBillMonth(p.month, locale));
  const bills = months.length === 1 ? billOf(months[0]) : `${months[0]}–${months.at(-1)}`;
  return times ? `${times} · ${bills}` : bills;
}

/** One field's new value, typed in a cell: shown at once while it saves. */
interface Edit {
  id: number;
  field: TransactionField;
  value: string;
}

/** The row as it will be once `edit` is saved. */
function withEdit(row: TransactionRow, { field, value }: Edit, categories: CategoryOption[], methods: MethodOption[]): TransactionRow {
  if (field === "amount") return { ...row, amountCents: parseAmountCents(value) ?? row.amountCents };
  if (field === "toAmount") return { ...row, toAmountCents: parseAmountCents(value) ?? row.toAmountCents };
  if (field === "installments") return { ...row, installments: Number(value) };
  if (field === "categoryId") {
    const category = categories.find((c) => c.value === value);
    return category ? { ...row, categoryId: Number(value), group: category.group, subgroup: category.subgroup, kind: category.kind } : row;
  }
  if (field === "paymentMethodCode") {
    const method = methods.find((m) => m.value === value);
    return method ? { ...row, paymentMethodCode: value, paymentMethod: method.name } : row;
  }
  return { ...row, [field]: field === "description" ? value.trim() : value };
}

interface Props {
  rows: TransactionRow[];
  closed: boolean;
  closures: Month[];
  month: MonthKey;
  type?: TransactionType; // TX-V05: the kind filter, when one is picked (`rows` is already filtered): an empty list says so
  defaultDate: string; // a new transaction's date
  today: string; // ISO: its day header says so
  colors: Record<string, string>; // the row squares', by expense group name (groupColors)
  categories: CategoryOption[];
  methods: MethodOption[];
  accounts: { value: string; label: string; currency: Currency }[]; // for a Transferência (T65)
  suggestions: DescriptionSuggestion[]; // descriptions used before, for the entry row (T43)
  lastUpdated: string | null;
  selector: ReactNode; // the period stepper and month close, in the page head
  filter?: ReactNode; // transaction type and card controls above the rows
  bill?: ReactNode; // the selected card's bill below the toolbar
  search: ReactNode; // the search box
  summary?: ReactNode; // TX-V04: the month's figures, between the head and the list card; absent while searching
  matches?: number; // set while searching: how many entries match; `rows` holds the newest of them (T114)
  /** Set when PDFs are on (T189): each transaction's documents and which ones can take one, as the server found them. */
  documents?: { maxBytes: number; byTransaction: Record<number, AttachedDocument[]>; attachable: number[] };
}

/** The month's transactions, or a search's matches, under one header a day: add in a form, edit a field in place (click it), delete (asks first). */
export function TransactionTable({ rows, closed, closures, month, type, defaultDate, today, colors, categories, methods, accounts, suggestions, lastUpdated, selector, filter, bill, search, summary, matches, documents }: Props) {
  const searching = matches !== undefined;
  const t = useTranslations("transactions");
  const tMonths = useTranslations("months");
  const closedMessage = useTranslations("transactionErrors")("monthClosed");
  const isLocked = (row: TransactionRow) => closures.some(({ year, month }) => row.date.startsWith(`${year}-${String(month).padStart(2, "0")}-`));
  const locale = useLocale() as Locale;
  const note = (row: TransactionRow) => billsNote(row, methods, locale, (month) => t("billOf", { month }));
  const [adding, setAdding] = useState(false);
  const [opened, setOpened] = useState(0); // keys the form: a fresh one per opening
  const [editing, setEditing] = useState<{ id: number; field: TransactionField; typed?: string } | null>(null); // one cell at a time
  const [cursor, setCursor] = useState<string>(); // the selected cell's "<id>:<field>" (wide screens)
  const wide = useWideScreen();
  const editHint = wide && !searching && !closed && rows.length > 0; // TX-V06: only where a click edits a value (a closed month's are locked)
  const [deleting, setDeleting] = useState<TransactionRow | null>(null);
  const [removing, startRemoving] = useTransition();
  const [refused, setRefused] = useState<string | null>(null); // why the delete didn't happen (a paid card bill)
  const removed = useRef(false);
  const deleteInFlight = useRef(false);
  const [offers, setOffers] = useState<UndoOffer[]>([]);
  const offerSequence = useRef(0);
  const undoList = useRef<HTMLUListElement>(null);
  const restoreFocus = useRef(false);
  const [undoError, setUndoError] = useState<string | null>(null);
  const { announce, notice, savedRows } = useSaveFeedback();
  const added = (id: number, attachFailed?: number) => announce(attachFailed ? t("entryAddedNoPdf", { count: attachFailed }) : t("entryAdded"), [id]);
  const attachable = new Set(documents?.attachable);

  // After a delete the dialog hands focus back to the row's button, which is
  // gone: move it to "Novo lançamento". Runs after the Modal's own close effect.
  useEffect(() => {
    if (removed.current && deleting === null) {
      removed.current = false;
      document.getElementById("new-transaction")?.focus();
      announce(t("undoAvailable"));
    }
  }, [deleting, announce, t]);

  useEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    if (document.activeElement !== document.body) return;
    const target = undoList.current?.querySelector<HTMLButtonElement>("[data-undo-ready]") ?? document.getElementById("new-transaction");
    target?.focus();
  }, [offers]);

  const removeOffer = (id: number) => {
    if (document.activeElement?.closest("[data-undo-offer]")?.getAttribute("data-undo-offer") === String(id)) restoreFocus.current = true;
    setOffers((current) => current.filter((offer) => offer.id !== id));
  };

  const closeDelete = () => {
    if (!deleteInFlight.current) setDeleting(null);
  };

  const confirmDelete = () => {
    if (!deleting || deleteInFlight.current) return;
    const row = deleting;
    deleteInFlight.current = true;
    setRefused(null);
    startRemoving(async () => {
      try {
        const result = await deleteTransaction(row.id);
        if (!result.ok) return setRefused(result.message);
        const offer = {
          id: ++offerSequence.current,
          token: result.undoToken,
          deadline: Date.now() + UNDO_SECONDS * 1000,
          description: row.description,
          date: row.date,
          formattedDate: formatDate(row.date, locale),
          amount: formatMoney(row.amountCents, row.currency, locale),
        };
        removed.current = true;
        setOffers((current) => [offer, ...current]);
        setDeleting(null);
      } catch {
        setRefused(t("deleteUnconfirmed"));
      } finally {
        deleteInFlight.current = false;
      }
    });
  };

  const add = () => {
    setOpened((n) => n + 1);
    setAdding(true);
  };

  // Saves in flight: their cells show the new value at once, with a spinner, until the
  // server's refreshed rows arrive (useOptimistic then drops them, so nothing flashes back).
  const [saving, addSaving] = useOptimistic<Edit[], Edit>([], (list, edit) => [...list, edit]);
  const [failed, setFailed] = useState<Edit & { error: string }>(); // reopened with its message
  const shown = rows.map((row) => saving.filter((edit) => edit.id === row.id).reduce((r, edit) => withEdit(r, edit, categories, methods), row));

  const save = (edit: Edit) =>
    startTransition(async () => {
      addSaving(edit);
      const result = await saveTransactionField(edit.id, edit.field, edit.value);
      if (result.ok) {
        announce(t("entrySaved"), [edit.id]);
        return;
      }
      // ponytail: takes the place of any other cell open at that moment; a refused save is rare.
      setFailed({ ...edit, error: result.error ?? result.message ?? t("saveFailed") });
      setEditing({ id: edit.id, field: edit.field });
    });

  // One <tbody> a day, in the server's order (date desc, id desc). By the saved date: an edited row moves once its date is saved.
  const days = new Map<string, TransactionRow[]>();
  shown.forEach((row, i) => days.set(rows[i].date, [...(days.get(rows[i].date) ?? []), row]));

  // Moving to another day's <tbody> remounts the row: give focus back to the cell that had it.
  const held = useRef<{ cell: string; date: string }>(undefined);
  useLayoutEffect(() => {
    const was = held.current;
    if (!was || document.activeElement !== document.body) return;
    const row = rows.find((r) => was.cell.startsWith(`${r.id}:`));
    if (row && row.date !== was.date) tableElement().querySelector<HTMLElement>(`[data-cell="${was.cell}"]`)?.focus();
  }, [rows]);

  const isCell = (edit: { id: number; field: TransactionField } | null | undefined, row: TransactionRow, field: TransactionField) =>
    edit?.id === row.id && edit.field === field;

  // The one cell Tab reaches: the selected one, or the first while none is (or its row is gone).
  const stop = (() => {
    const [id, field] = (cursor ?? "").split(":");
    const row = shown.find((r) => String(r.id) === id);
    if (!row) return shown[0] && `${shown[0].id}:date`;
    return field === "installments" && !note(row) ? `${row.id}:amount` : cursor;
  })();
  const gridCell = (key: string) => wide ? { stop: key === stop, onFocus: () => setCursor(key) } : undefined;

  // A cell's value, editable in place. Done only closes it if it's still the open one.
  const cell = (row: TransactionRow, field: TransactionField, label: string, value: ReactNode, options?: Option[]) => isLocked(row) ? value : (
    <InlineField
      row={row}
      field={field}
      label={label}
      options={options}
      cellKey={`${row.id}:${field}`}
      grid={gridCell(`${row.id}:${field}`)}
      startWith={isCell(editing, row, field) ? editing?.typed : undefined}
      onMove={(move) => gridTarget(tableElement(), `${row.id}:${field}`, move)?.focus()}
      editing={isCell(editing, row, field)}
      saving={saving.some((edit) => isCell(edit, row, field))}
      retry={isCell(failed, row, field) ? failed : undefined}
      onEdit={(typed) => {
        setFailed(undefined);
        setEditing({ id: row.id, field, typed });
      }}
      onSave={(value) => save({ id: row.id, field, value })}
      onDone={() => {
        setFailed(undefined);
        setEditing((open) => (isCell(open, row, field) ? null : open));
      }}
    >
      {value}
    </InlineField>
  );

  // A card purchase's parcelas line, under its amount; click it to change the parcelas.
  const bills = (row: TransactionRow) => {
    const line = note(row);
    if (row.fromAccount && row.toAccount) return <span className="transactions__bills">{row.fromAccount} → {row.toAccount}</span>;
    return line && <span className="transactions__bills" data-tour={row.installments > 1 ? "transactions-parcelas" : undefined}>{cell(row, "installments", t("installments"), line)}</span>;
  };

  return (
    <>
      <PageHead section="transactions" lastUpdated={lastUpdated} tour help={<ShortcutsLegend page="transactions" />}>
        {!searching && (
          <span className="transactions-head__period" data-tour="transactions-period">
            {selector}
          </span>
        )}
        <div className="transactions-head__end">
          {search}
          <Button id="new-transaction" variant="primary" leadingIcon={<PlusIcon />} onClick={add}>
            {t("new")}
          </Button>
        </div>
      </PageHead>

      {summary}

      <Card as="section" className="section-card transactions" aria-labelledby="transactions-title">
        <h2 id="transactions-title" className="visually-hidden">
          {t("title")}
        </h2>

        <SaveStatus notice={notice} />
        {offers.length > 0 && (
          <ul className="transactions__undo-list" ref={undoList}>
            {offers.map((offer) => (
              <TransactionUndo
                key={offer.id}
                offer={offer}
                showContext={offers.length > 1}
                onRemove={removeOffer}
                onRestored={(id) => announce(t("entryRestored"), [id])}
                onError={setUndoError}
              />
            ))}
          </ul>
        )}
        {undoError && (
          <div className="transactions__undo-error">
            <Alert status="error">{undoError}</Alert>
            <Button size="small" variant="secondary" onClick={() => {
              (undoList.current?.querySelector<HTMLButtonElement>("[data-undo-ready]") ?? document.getElementById("new-transaction"))?.focus();
              setUndoError(null);
            }}>{t("dismissUndoError")}</Button>
          </div>
        )}
        {(filter || editHint) && (
          <div className="transactions__toolbar">
            {filter}
            {editHint && <p className="transactions__hint">{t("editHint")}</p>}
          </div>
        )}
        {bill}
        {/* Always there, so the first answer is read too; hidden (and out of the card's gap) while not searching. */}
        <p className={searching ? "transactions__matches" : "visually-hidden"} role="status">
          {searching && (matches === 0 ? t("noMatches") : matches > rows.length ? t("newestMatches", { shown: rows.length, total: matches }) : t("count", { count: matches }))}
        </p>
        {closed && <p className="transactions__closed"><MonthLock /> {closedMessage}</p>}
        {wide && !searching && !closed && (
          <EntryRow key={defaultDate} defaultDate={defaultDate} categories={categories} methods={methods.filter((m) => m.value !== TRANSFER_METHOD)} suggestions={suggestions} onSaved={added} newestCell={newestCell} />
        )}
        {/* TX-V10: an empty month, or a card or type filter with no rows (`bill` is set when a card is picked). Only a month that is
            empty says how to start it, and not a closed one; below 900px there is no entry box to point at. */}
        {!searching && rows.length === 0 && (
          <EmptyState
            className="transactions__empty"
            icon={<InboxIcon />}
            headingLevel={3}
            title={type ? t("typeEmpty", { type, month: monthInText(month, locale) }) : tMonths("empty", { month: monthInText(month, locale) })}
            description={type || bill || closed ? undefined : tMonths(wide ? "emptyHint" : "emptyHintPhone")}
          />
        )}
        {rows.length > 0 ? (
          <Table
            id={TABLE_ID}
            density="comfortable"
            className={documents ? "transactions__table transactions--documents" : "transactions__table"}
            scrollLabel={t("scroll")}
            onKeyDown={wide ? (event) => moveCursor(event) || climbToEntry(event) : undefined}
            onFocus={(event) => {
              const cell = (event.target as HTMLElement).dataset.cell;
              const row = rows.find((r) => cell?.startsWith(`${r.id}:`));
              if (cell && row) held.current = { cell, date: row.date };
            }}
          >
            <thead>
              <tr>
                <th scope="col">{t("date")}</th>
                <th scope="col">{t("description")}</th>
                <th scope="col">{t("category")}</th>
                <th scope="col">{t("method")}</th>
                <th scope="col" data-align="end">
                  {t("amount")}
                </th>
                <th scope="col">
                  <span className="visually-hidden">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            {[...days].map(([date, list]) => (
              <tbody key={date}>
                <tr className="transactions__day">
                  <th scope="rowgroup" colSpan={6}>
                    <time dateTime={date}>{formatDay(date, locale, searching)}</time>
                    {date === today && (
                      <>
                        {" "}
                        <span className="transactions__today">{t("today")}</span>
                      </>
                    )}
                    <DayTotal rows={list} locale={locale} label={t("transferDay")} />
                  </th>
                </tr>
                {list.map((row) => (
                  <tr
                    key={row.id}
                    data-kind={row.kind}
                    style={row.kind === "expense" ? ({ "--group-color": colors[row.group] } as CSSProperties) : undefined}
                    data-tour={row.id === shown[0].id ? "transactions-row" : undefined}
                    data-saved-row={savedRows.has(row.id) || undefined}
                  >
                    <td className="transactions__muted">{cell(row, "date", t("date"), <time dateTime={row.date}>{formatDate(row.date, locale)}</time>)}</td>
                    <th scope="row">{cell(row, "description", t("description"), row.description)}</th>
                    <td>
                      {cell(
                        row,
                        "categoryId",
                        t("category"),
                        <span className="transactions__category">
                          <span className="transactions__group">{row.group}</span>
                          <span className="transactions__sep"> › </span>
                          <span className="transactions__subgroup">{row.subgroup}</span>
                        </span>,
                        pickableCategories(categories, String(row.categoryId)), // an old row keeps its archived category
                      )}
                    </td>
                    <td>
                      {cell(
                        row,
                        "paymentMethodCode",
                        t("paymentMethod"),
                        <Tag variant="card">
                          <abbr title={row.paymentMethod}>{row.paymentMethodCode}</abbr>
                        </Tag>,
                        methods.filter((m) => (!m.retired || m.value === row.paymentMethodCode) && (m.value !== TRANSFER_METHOD || row.paymentMethodCode === TRANSFER_METHOD)), // an old PC row keeps PC; a Transferência is made in the form
                      )}
                    </td>
                    <td data-align="end" className={`transactions__amount ${row.kind === "income" ? "money-income" : row.kind === "expense" ? "money-expense" : "money-muted"}`}>
                      <span className="transactions__value">{cell(row, "amount", t("amountIn", { symbol: CURRENCY_SYMBOL[row.currency] }), formatSignedMoney(row, locale))}</span>
                      {row.toAmountCents !== null && row.toCurrency && (
                        <div className="transactions__arrives">
                          {cell(row, "toAmount", t("arrivesIn", { symbol: CURRENCY_SYMBOL[row.toCurrency] }), t("arrives", { amount: formatMoney(row.toAmountCents, row.toCurrency, locale) }))}
                        </div>
                      )}
                      {bills(row)}
                    </td>
                    <td className="transactions__actions">
                      {documents && (documents.byTransaction[row.id]?.length || attachable.has(row.id)) ? (
                        <TransactionAttachments
                          transactionId={row.id}
                          subject={row.description}
                          documents={documents.byTransaction[row.id] ?? []}
                          canAdd={attachable.has(row.id)}
                          maxBytes={documents.maxBytes}
                          cell={{ "data-cell": `${row.id}:attach`, tabIndex: wide && `${row.id}:attach` !== stop ? -1 : undefined, onFocus: () => wide && setCursor(`${row.id}:attach`) }}
                        />
                      ) : null}
                      {isLocked(row) ? <span className="transactions__locked"><MonthLock label={closedMessage} /></span> : <IconButton size="small" icon={<TrashIcon />} aria-label={t("deleteOf", { description: row.description })}
                        data-cell={`${row.id}:delete`}
                        tabIndex={wide && `${row.id}:delete` !== stop ? -1 : undefined}
                        onFocus={() => wide && setCursor(`${row.id}:delete`)}
                        onClick={() => {
                          setRefused(null);
                          setDeleting(row);
                        }}
                      />}
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
            {!searching && (
              <tfoot>
                <tr>
                  <th scope="row" colSpan={6}>
                    {t("count", { count: rows.length })}
                    {rows.length > 0 && <span className="transactions__newest">{t("newestFirst")}</span>}
                  </th>
                </tr>
              </tfoot>
            )}
          </Table>
        ) : null}

        <TransactionForm
          key={opened}
          open={adding}
          defaultDate={defaultDate}
          categories={categories}
          methods={methods}
          accounts={accounts}
          onClose={() => setAdding(false)}
          onSaved={added}
          documents={documents && { maxBytes: documents.maxBytes }}
        />

        <Modal
          open={deleting !== null}
          onClose={closeDelete}
          role="alertdialog"
          size="sm"
          title={t("deleteTitle")}
          closeLabel={t("close")}
          description={
            deleting &&
            t.rich("deleteText", {
              strong: (chunks) => <strong>{chunks}</strong>,
              description: deleting.description,
              date: formatDate(deleting.date, locale),
              amount: formatMoney(deleting.amountCents, deleting.currency, locale),
            })
          }
          actions={
            <>
              <Button variant="secondary" disabled={removing} onClick={closeDelete} data-autofocus>
                {t("cancel")}
              </Button>
              <Button
                variant="primary"
                className="button--destructive"
                loading={removing}
                onClick={confirmDelete}
              >
                {t("delete")}
              </Button>
            </>
          }
        >
          {refused && <Alert status="error">{refused}</Alert>}
        </Modal>
      </Card>
    </>
  );
}
