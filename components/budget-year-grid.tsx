"use client";

import { MonthLock } from "./month-lock";

import { useLocale, useTranslations } from "next-intl";
import { type ClipboardEvent, type CSSProperties, Fragment, type KeyboardEvent, type ReactElement, startTransition, useEffect, useEffectEvent, useOptimistic, useRef, useState } from "react";
import { Alert, Button, Modal, Spinner, Table, Tooltip } from "tintora";
import { saveBudgetEntries, saveBudgetNote } from "@/app/budget/actions";
import type { Locale } from "@/i18n/locales";
import type { BudgetYearLine } from "@/lib/domain/budget";
import { heatPercent } from "@/lib/domain/heat";
import { creditPending, PACE_FROM_DAY, paceStatus } from "@/lib/domain/pace";
import { MONTH_KEYS } from "@/lib/domain/reference-month";
import { formatAmountInput, formatEuro, monthAbbr, monthInText, monthLabel } from "@/lib/format";
import { parseAmountCents } from "@/lib/schemas/transaction.schema";
import { CellMenu, NOTE_WIDTH, NoteEditor } from "./cell-note";
import { gridTarget, type Move, moveCursor } from "./grid-cursor";
import { ActualDocuments } from "./actual-documents";
import { PlannedInvoiceCount, PlannedInvoicesDialog } from "./planned-invoices";
import "./budget-year-grid.scss";

const NUMERIC = /^[0-9,.\-−]$/; // what starts an edit by typing on a cell
const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);
const NOTHING = "—"; // a month still to come has no Real
const CLOSE_TO_PLAN = 0.8; // from this share of the Previsto on, the pace bar is yellow

/** What the grid shows, one number per cell: Previsto (editable), Real or the difference (read-only). */
export type View = "planned" | "real" | "diff";
type Kind = "income" | "expense";
type Tone = "zero" | "over" | "under" | undefined;

/** One cell's new value. */
interface Change {
  categoryId: number;
  month: number; // 0 = jan
  cents: number;
}

/** A repeat or a paste that changes more than this many cells asks first (a constant, easy to relax). */
const CONFIRM_ABOVE = 3;

interface CellProps {
  cellKey: string;
  label: string;
  spoken?: string; // more for the accessible name: the current month's spending
  cents: number; // the Previsto, which is what editing changes
  text: string; // what the view shows
  tone: Tone;
  locked?: () => void; // a read-only view: what an attempt to edit does
  saving: boolean;
  stop: boolean; // the grid's one tab stop
  editing: boolean;
  typed?: string;
  onFocus: () => void;
  onEdit: (typed?: string) => void;
  onDone: () => void;
  onSave: (cents: number) => void;
  onMove: (move: Move) => void;
  onInvalid: () => void;
  onNote: () => void; // Shift+F2
  "aria-describedby"?: string; // set by the tooltip
}

/** One month of one category: a button while selected, an input while edited (Enter saves and stays, Tab saves and moves). */
function Cell({ cellKey, label, spoken, cents, text, tone, locked, saving, stop, editing, typed, onFocus, onEdit, onDone, onSave, onMove, onInvalid, onNote, "aria-describedby": describedBy }: CellProps) {
  const t = useTranslations("budget");
  const locale = useLocale() as Locale;
  const button = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const finished = useRef(false); // Enter, then the blur it causes: act once
  const initial = formatAmountInput(cents, locale);

  // Closed by Enter or Escape, focus would fall to the page: hand it back to the cell.
  useEffect(() => {
    if (wasEditing.current && !editing && (document.activeElement === document.body || !document.activeElement)) button.current?.focus();
    wasEditing.current = editing;
    finished.current = false;
  }, [editing]);

  const close = () => {
    finished.current = true;
    onDone();
  };
  // True when it closed: the same value, or a valid new one (an empty cell is 0).
  const commit = (text: string, blur = false) => {
    if (finished.current) return true;
    const value = text.trim();
    if (value === initial) return close(), true;
    const parsed = value === "" ? 0 : parseAmountCents(value);
    if (parsed === null) {
      onInvalid();
      return blur ? (close(), true) : false;
    }
    close();
    onSave(parsed);
    return true;
  };

  if (editing) {
    return (
      <input
        className="year-cell__input"
        data-cell={cellKey}
        aria-label={label}
        inputMode="decimal"
        autoComplete="off"
        defaultValue={typed ?? initial}
        autoFocus
        onFocus={(event) => (typed ? event.currentTarget.setSelectionRange(typed.length, typed.length) : event.currentTarget.select())}
        onBlur={(event) => commit(event.currentTarget.value, true)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            close();
          } else if (event.key === "Enter") {
            event.preventDefault();
            commit(event.currentTarget.value);
          } else if (event.key === "Tab") {
            event.preventDefault();
            if (commit(event.currentTarget.value)) onMove(event.shiftKey ? "prev" : "next");
          }
        }}
      />
    );
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "F2" && event.shiftKey) {
      event.preventDefault();
      return onNote();
    }
    const clears = event.key === "Backspace" || event.key === "Delete";
    const types = NUMERIC.test(event.key);
    if (!clears && !types && event.key !== "Enter" && event.key !== "F2") return;
    event.preventDefault();
    if (locked) return locked();
    if (!clears) onEdit(types ? event.key : undefined);
    else if (cents !== 0) onSave(0); // "no Previsto this month"
  };

  return (
    <button
      ref={button}
      type="button"
      className="year-cell"
      data-cell={cellKey}
      data-tone={tone}
      aria-label={`${label}: ${text === NOTHING ? t("noReal") : text}${spoken ? `, ${spoken}` : ""}`}
      aria-busy={saving || undefined}
      aria-describedby={describedBy}
      tabIndex={stop ? 0 : -1}
      onFocus={onFocus}
      onDoubleClick={() => (locked ? locked() : onEdit())}
      onKeyDown={onKeyDown}
    >
      {text}
      {saving && (
        <span className="year-cell__spinner">
          <Spinner size="small" color="current" aria-label={t("saving")} />
        </span>
      )}
    </button>
  );
}

/** One cell of the grid: a category's month (0 = jan). */
interface Place {
  categoryId: number;
  month: number;
}

interface NoteChange extends Place {
  text: string; // "" removes it
}

/** The current month's spending, for the cell's tooltip. */
interface Pace {
  words: string;
  level?: "spent" | "close" | "over";
  bar?: ReactElement;
}

/** The month in progress: the day, and how many it has. */
export interface Today {
  day: number;
  days: number; // in the month
}

interface Props {
  today?: Today; // this year only
  lines: BudgetYearLine[];
  year: number;
  closedMonths: number[];
  currentMonth: number; // 0 = jan, -1 when the year is not this one
  view: View;
  real: Record<number, number[]>; // Real per category and month
  folded: readonly string[];
  writeFolded: (names: Iterable<string>) => void;
  documentCounts?: Record<number, number[]>; // how many PDFs stand behind each actual (T189)
  invoices?: { maxBytes: number; counts: Record<number, number[]> }; // planned invoices per cell (T190); undefined with the feature off
  realUpTo: number; // the months before this one are closed (0 = jan)
  savedRows: ReadonlySet<number>;
  onSaved: (message: string, rows: number[]) => void;
  colors: Record<string, string>; // by expense group name (groupColors); Receitas takes the success green
}

/** "Recolher tudo" and "Expandir tudo", in the grid card's header. */
export function YearFoldButtons({ lines, writeFolded }: { lines: BudgetYearLine[]; writeFolded: (names: Iterable<string>) => void }) {
  const t = useTranslations("budget");
  // A block with a single group has no group row, so nothing of it folds.
  const foldable = (["income", "expense"] as const).flatMap((kind) => {
    const names = new Set(lines.filter((l) => l.kind === kind).map((l) => l.group));
    return names.size > 1 ? [...names] : [];
  });
  if (foldable.length === 0) return null;
  return (
    <div className="year-tools__fold" data-tour="budget-fold">
      <Button variant="secondary" size="small" onClick={() => writeFolded(foldable)}>
        {t("collapseAll")}
      </Button>
      <Button variant="secondary" size="small" onClick={() => writeFolded([])}>
        {t("expandAll")}
      </Button>
    </div>
  );
}

/**
 * The year of the budget: categories down, jan–dez across. In the Previsto view every value
 * is edited in place with the cell cursor (T41); Real and Diferença are the same grid, read-only. Each cell saves on its own; totals follow. Receitas are a block of
 * their own, with a Saldo previsto at the bottom.
 */
export function BudgetYearGrid({ lines, year, closedMonths, currentMonth, view, real, documentCounts, invoices, realUpTo, today, savedRows, onSaved, colors, folded: foldedGroups, writeFolded }: Props) {
  const close = useTranslations("monthClose");
  const t = useTranslations("budget");
  const locale = useLocale() as Locale;
  /** A Previsto as the grid shows it: "1.234,56" (en: "1,234.56"), no € (the card says it is euros). */
  const show = (cents: number) => formatAmountInput(cents, locale);
  const signed = (cents: number) => (cents > 0 ? "+" : cents < 0 ? "−" : "") + show(Math.abs(cents));
  const monthOf = (m: number) => monthLabel(MONTH_KEYS[m], locale);
  const [editing, setEditing] = useState<{ key: string; typed?: string } | null>(null);
  const [cursor, setCursor] = useState<string>();
  const [message, setMessage] = useState<string>();
  const body = useRef<HTMLTableSectionElement>(null);

  // Saves in flight show their new value at once; the server's refreshed lines replace them.
  const [pending, addPending] = useOptimistic<Change[], Change>([], (list, change) => [...list, change]);
  const cents = (line: BudgetYearLine, month: number) =>
    [...pending].reverse().find((e) => e.categoryId === line.categoryId && e.month === month)?.cents ?? line.months[month];
  const months = (line: BudgetYearLine) => MONTH_KEYS.map((_, m) => cents(line, m));
  const [pendingNotes, addPendingNote] = useOptimistic<NoteChange[], NoteChange>([], (list, change) => [...list, change]);
  const noteOf = (line: BudgetYearLine, month: number) =>
    ([...pendingNotes].reverse().find((n) => n.categoryId === line.categoryId && n.month === month)?.text ?? line.notes[month]) || undefined;
  const column = (set: BudgetYearLine[]) => MONTH_KEYS.map((_, m) => sum(set.map((l) => cents(l, m))));

  // What happened: the Real of the closed months and of the one in progress, so far. null: still to come.
  const actualOf = (set: BudgetYearLine[], m: number) =>
    m < realUpTo || m === currentMonth ? sum(set.map((l) => real[l.categoryId]?.[m] ?? 0)) : null;
  /** An expense past its Previsto (a credit still to come is not one). */
  const isOver = (planned: number, actual: number, kind: Kind) => kind === "expense" && actual > planned && !creditPending(planned, actual);
  /** What a place says in this view, from its Previsto and Real. The difference is positive when it's good. */
  const figure = (planned: number, actual: number | null, kind: Kind): { text: string; tone: Tone; heat?: number } => {
    if (view === "planned") return { text: show(planned), tone: planned === 0 ? "zero" : undefined };
    if (actual === null) return { text: NOTHING, tone: "zero" };
    if (view === "real") return { text: show(actual), tone: isOver(planned, actual, kind) ? "over" : actual === 0 ? "zero" : undefined };
    const gap = kind === "expense" ? planned - actual : actual - planned;
    const tone = gap > 0 ? "under" : gap < 0 && !creditPending(planned, actual) ? "over" : "zero";
    return { text: signed(gap), tone, heat: tone === "zero" ? undefined : heatPercent(planned, gap) };
  };
  /** The difference view fills a month's cell by how far the gap is from its plan; the stylesheet draws it, tone says the colour. */
  const fill = ({ tone, heat }: { tone: Tone; heat?: number }) =>
    heat === undefined ? {} : { "data-heat": tone, style: { "--heat": `${heat}%` } as CSSProperties };
  /** In the Previsto view, what a closed month says on hover: its Real. */
  const realLine = (m: number, actual: number | null) =>
    view === "planned" && m < realUpTo && actual !== null ? t("realTitle", { value: show(actual) }) : undefined;
  /** The red corner, on a cell with a Real line that went over. */
  const corner = (line: string | undefined, planned: number, actual: number | null, kind: Kind) =>
    line && isOver(planned, actual!, kind) ? true : undefined;
  /** A value nobody edits, with an editable cell's inset, so every number in a column ends on one line. */
  const value = ({ text, tone }: { text: string; tone: Tone }, line?: string) => (
    <>
      <span className="year-value" data-tone={tone}>{text}</span>
      {line && <span className="visually-hidden">, {line}</span>}
    </>
  );

  // The current month, in the Previsto view: spent so far against the Previsto and an even pace.
  const spoken = (line: BudgetYearLine, m: number) => {
    if (view !== "planned") return undefined;
    if (m === currentMonth && today && line.kind === "expense") return t("paceOf", { spent: show(actualOf([line], m)!), planned: show(cents(line, m)) });
    return realLine(m, actualOf([line], m));
  };
  const paceOf = (set: BudgetYearLine[], m: number): Pace | null => {
    if (view !== "planned" || !today || m !== currentMonth || set.length === 0) return null;
    const spent = actualOf(set, m)!;
    const words = { value: show(spent) };
    if (set[0].kind === "income") return { words: t("paceReceived", words) };
    const planned = sum(set.map((l) => cents(l, m)));
    const elapsed = today.day / today.days;
    const status = paceStatus(
      set.map((l) => ({ previsto: months(l), real: real[l.categoryId] ?? Array<number>(12).fill(0), paidOnce: l.paidOnce })),
      m,
      today.day < PACE_FROM_DAY ? null : elapsed,
    );
    const ratio = planned > 0 ? Math.min(Math.max(spent / planned, 0), 1) : spent > 0 ? 1 : 0;
    const unspent = status === "unpaid" ? "paceUnpaid" : "paceNothing";
    const text = status === "over" ? "paceOver" : status === "ahead" ? "paceAhead" : status === "paid" ? "pacePaid" : spent === 0 ? unspent : "paceSpent";
    // The bar's colour. A bill paid as every month ("fixed") is not a warning.
    const level = status === "over" ? "over" : status === "ahead" || (status === "ok" && ratio >= CLOSE_TO_PLAN) ? "close" : "spent";
    const bar = (
      <span className="year-pace__track">
        <span className="year-pace__fill" style={{ width: `${ratio * 100}%` }} />
        <span className="year-pace__now" style={{ left: `${elapsed * 100}%` }} />
      </span>
    );
    return { words: t(text, words), level, bar };
  };
  /** A cell's one tooltip: its note under the pace (current month) or the Real line (closed ones). */
  const withTip = (pace: Pace | null, trigger: ReactElement<{ "aria-describedby"?: string }>, note?: string, line?: string, off?: boolean) => {
    if (!pace && !note) return trigger;
    const classes = ["year-tip", `year-tip--${pace?.level ?? "income"}`, note && "year-tip--note", off && "year-tip--off"];
    return (
      <Tooltip title={note ? (pace?.words ?? line) : undefined} content={note ?? pace!.words} icon={pace?.bar} tone="light" className={classes.filter(Boolean).join(" ")}>
        {trigger}
      </Tooltip>
    );
  };

  // A month of a group or a total.
  const monthCell = (set: BudgetYearLine[], planned: number, m: number, kind: Kind) => {
    const actual = actualOf(set, m);
    const hover = realLine(m, actual);
    const pace = paceOf(set, m);
    const says = figure(planned, actual, kind);
    const { text, tone } = says;
    return (
      <td key={MONTH_KEYS[m]} data-align="end" data-current={m === currentMonth || undefined} data-flag={corner(hover, planned, actual, kind)} title={hover} {...fill(says)}>
        {pace ? (
          <>
            {withTip(pace, <span className="year-value" tabIndex={0} data-tone={tone}>{text}</span>)}
            <span className="visually-hidden">, {pace.words}</span>
          </>
        ) : (
          value({ text, tone }, hover)
        )}
      </td>
    );
  };
  // The year column: the whole year's Previsto; Real and the difference count the closed months only.
  const soFar = (values: number[]) => sum(values.slice(0, realUpTo));
  const yearCell = (set: BudgetYearLine[], planned: number[], kind: Kind) => {
    const actual = realUpTo > 0 ? soFar(MONTH_KEYS.map((_, m) => actualOf(set, m) ?? 0)) : null;
    const hover =
      view === "planned" && actual !== null ? t("realSoFar", { actual: show(actual), planned: show(soFar(planned)) }) : undefined;
    return (
      <td data-align="end" className="year-total__year" data-flag={corner(hover, soFar(planned), actual, kind)} title={hover}>
        {value(figure(view === "planned" ? sum(planned) : soFar(planned), actual, kind), hover)}
      </td>
    );
  };

  const valueOf = (categoryId: number, month: number) => cents(lines.find((l) => l.categoryId === categoryId)!, month);

  // The last changes, newest last, each holding the values it replaced: ⌘/Ctrl+Z puts them back.
  // Kept for the page's life (the grid is keyed by year, so another year starts empty).
  const history = useRef<Change[][]>([]);
  const [notice, setNotice] = useState<{ text: string; saved?: true }>();
  // Real and Diferença are for reading: an attempt to change something says where to do it.
  const locked =
    view === "planned"
      ? undefined
      : () => {
          setMessage(undefined);
          setNotice({ text: t("editInPlanned") });
        };
  const status = locked || notice?.text !== t("editInPlanned") ? notice : undefined; // gone back in Previsto
  const [confirm, setConfirm] = useState<{ title: string; text: string; run: () => void; cell?: string } | null>(null);

  // After a save of one cell before December: the offer to repeat it (BU-V12). Any other change closes it.
  const [offer, setOffer] = useState<{ categoryId: number; month: number; cents: number; view: View }>();
  const latest = useRef(0); // a save that ends after a newer change must not bring its offer back

  // Saves `changes` in one action (all or none); each cell shows its new value at once. `offering`: a single cell the user just saved.
  const apply = (changes: Change[], done?: string, record = true, offering?: Change) => {
    const before = changes.map((c) => ({ categoryId: c.categoryId, month: c.month, cents: valueOf(c.categoryId, c.month) }));
    setOffer(undefined);
    const mine = ++latest.current;
    startTransition(async () => {
      for (const change of changes) addPending(change);
      const result = await saveBudgetEntries(year, changes.map((c) => ({ ...c, month: c.month + 1 })));
      if (!result.ok) return setMessage(result.message ?? t("saveFailed"));
      if (record) history.current.push(before);
      setMessage(undefined);
      setNotice(done ? { text: done, saved: true } : undefined);
      if (offering && offering.month < 11 && latest.current === mine) setOffer({ ...offering, view });
      onSaved(done ?? t("entrySaved"), changes.map(({ categoryId }) => categoryId));
    });
  };

  // A repeat or a paste: nothing to do when the values are already there, a question when it is big.
  // `cell`: where focus returns to (the offer's button is gone by then).
  const request = (changes: Change[], title: string, text: string, done: string, cell?: string) => {
    const changed = changes.filter((c) => valueOf(c.categoryId, c.month) !== c.cents);
    if (changed.length > CONFIRM_ABOVE) return setConfirm({ title, text: `${text} ${t("changes", { count: changed.length })}`, run: () => apply(changed, done), cell });
    if (changed.length === 0) setNotice({ text: t("unchanged") });
    else apply(changed, done);
    if (cell) refocus(cell);
  };

  // The cell menu or the note editor, floating by one cell.
  const invoiceWords = useTranslations("documents.planned");
  const [invoiceCell, setInvoiceCell] = useState<Place | null>(null); // the invoices dialog (T190)
  const [floating, setFloating] = useState<(Place & { mode: "menu" | "edit"; x: number; y: number; text?: string }) | null>(null);
  const keyOf = ({ categoryId, month }: Place) => `${categoryId}:${month}`;
  const cellButton = (key: string) => body.current?.querySelector<HTMLElement>(`[data-cell="${key}"]`);
  const cellName = ({ categoryId, month }: Place) => `${lines.find((l) => l.categoryId === categoryId)!.subgroup}, ${monthOf(month)}`;
  const noteAt = ({ categoryId, month }: Place) => noteOf(lines.find((l) => l.categoryId === categoryId)!, month);
  // After the render that follows: a first note wraps its cell in a tooltip, which remounts the button.
  const refocus = (key: string) => requestAnimationFrame(() => cellButton(key)?.focus());
  const closeFloating = (focus: boolean) => {
    if (focus && floating) refocus(keyOf(floating));
    setFloating(null);
  };
  /** Beside its cell: to the right, or to the left when there is no room. `text` is what was typed, after a failure. */
  const editNote = (place: Place, text?: string) => {
    if (locked) return locked();
    if (closedMonths.includes(place.month + 1)) return setMessage(t("monthClosed"));
    const box = cellButton(keyOf(place))?.closest("td")?.getBoundingClientRect();
    if (!box) return;
    const x = box.right + 4 + NOTE_WIDTH > window.innerWidth ? box.left - 4 - NOTE_WIDTH : box.right + 4;
    setMessage(text === undefined ? undefined : t("saveFailed"));
    setFloating({ ...place, mode: "edit", x, y: box.top, text });
  };
  const saveNote = (place: Place, text: string) => {
    const note = text.trim();
    if (note === (noteAt(place) ?? "")) return;
    startTransition(async () => {
      addPendingNote({ ...place, text: note });
      const result = await saveBudgetNote(year, place.month + 1, place.categoryId, note).catch(() => ({ ok: false, message: undefined }));
      if (result.ok) {
        setMessage(undefined);
        onSaved(t(note ? "noteSaved" : "noteDeleted"), [place.categoryId]);
        return;
      }
      if (note) editNote(place, note); // keeps what was typed
      setMessage(result.message ?? t("saveFailed"));
    });
  };
  const askDeleteNote = (place: Place) => {
    setFloating(null);
    setConfirm({ title: t("deleteNoteTitle"), text: t("deleteNoteText", { cell: cellName(place) }), run: () => saveNote(place, ""), cell: keyOf(place) });
  };
  const closeConfirm = () => {
    if (confirm?.cell) refocus(confirm.cell);
    setConfirm(null);
  };

  // A block's groups as shown. With a single group there is no group row (it would repeat the block's total).
  const folded = new Set(foldedGroups);
  const groupsOf = (set: BudgetYearLine[]) => {
    const names = [...new Set(set.map((l) => l.group))];
    const header = names.length > 1;
    return names.map((name) => ({ name, rows: set.filter((l) => l.group === name), header, folded: header && folded.has(name) }));
  };
  const income = lines.filter((l) => l.kind === "income");
  const expense = lines.filter((l) => l.kind === "expense");
  const incomeGroups = groupsOf(income);
  const expenseGroups = groupsOf(expense);
  const shown = [...incomeGroups, ...expenseGroups].flatMap((g) => (g.folded ? [] : g.rows)); // the category rows on screen
  const toggle = (name: string) => {
    const next = new Set(folded);
    if (!next.delete(name)) next.add(name);
    writeFolded(next);
  };

  // Arriving at #categoria-<id> (Análise's link): unfold its group, tint the row and bring it into view.
  // The row is marked here because a navigation inside the app never sets CSS :target.
  // Looked up inside this grid: a page kept hidden by Next can hold the same ids.
  const arrive = useEffectEvent(() => {
    const line = lines.find((l) => location.hash === `#categoria-${l.categoryId}`);
    if (!line) return;
    const stored = new Set(foldedGroups);
    if (stored.delete(line.group)) writeFolded(stored);
    requestAnimationFrame(() => {
      const row = body.current?.querySelector<HTMLElement>(`#categoria-${line.categoryId}`);
      if (!row) return;
      row.dataset.target = "";
      row.scrollIntoView();
    });
  });
  useEffect(() => {
    const grid = body.current;
    arrive();
    return () => grid?.querySelector("[data-target]")?.removeAttribute("data-target"); // leaving the page
  }, []);

  // ⌘/Ctrl+R and the offer's button. `cell`: give focus back to it (the button was clicked).
  const repeat = (key: string, cell?: string) => {
    const [categoryId, month] = key.split(":").map(Number);
    const line = lines.find((l) => l.categoryId === categoryId)!;
    const value = cents(line, month);
    const changes = MONTH_KEYS.flatMap((_, m) => (m > month ? [{ categoryId, month: m, cents: value }] : []));
    if (changes.length === 0) return setNotice({ text: t("lastMonth") });
    const words = { category: line.subgroup, value: show(value), month: monthInText(MONTH_KEYS[month], locale) };
    request(changes, t("repeatTitle"), t("repeatText", words), t("repeated", words), cell);
  };

  // A block copied from Numbers or Excel (tab-separated), from the selected cell, cut off at dez
  // and at the last category. An empty cell is skipped; one that is not an amount is skipped and counted.
  const paste = (event: ClipboardEvent<HTMLElement>) => {
    const key = (event.target as HTMLElement).dataset.cell;
    if (!key || event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    if (locked) return locked();
    const [categoryId, month] = key.split(":").map(Number);
    const start = shown.findIndex((l) => l.categoryId === categoryId); // folded categories are skipped
    const rows = event.clipboardData.getData("text/plain").replace(/\r/g, "").replace(/\n+$/, "").split("\n");
    const changes: Change[] = [];
    let skipped = 0;
    rows.forEach((row, r) =>
      row.split("\t").forEach((text, c) => {
        const line = shown[start + r];
        if (!line || month + c > 11 || text.trim() === "") return;
        const value = parseAmountCents(text);
        if (value === null) skipped++;
        else changes.push({ categoryId: line.categoryId, month: month + c, cents: value });
      }),
    );
    if (changes.length === 0) return setMessage(skipped ? t("pasteBadFormat") : t("pasteNothing"));
    request(changes, t("pasteTitle"), t("pasteText"), t("pasted", { count: changes.length, skipped }));
  };

  const undo = () => {
    const last = history.current.pop();
    if (!last) return setNotice({ text: t("nothingToUndo") });
    apply(last, t("undone"), false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target instanceof HTMLInputElement) return; // a cell being edited keeps its own keys
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const key = event.key.toLowerCase();
      if (key === "r" && target.dataset.cell) {
        event.preventDefault(); // not a page reload: inside the grid it repeats, as in the sheet
        return locked ? locked() : repeat(target.dataset.cell);
      }
      if (key === "z") {
        event.preventDefault();
        return locked ? locked() : undo();
      }
    }
    if (moveCursor(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    // The chevrons are off the cell cursor, and Tab goes cell to cell: ← from January reaches the
    // group's, ↑ ↓ go from group to group, → comes back into the group.
    const focus = (element?: HTMLElement | null) => {
      if (!element) return;
      event.preventDefault();
      element.focus();
    };
    const chevrons = [...body.current!.querySelectorAll<HTMLElement>("[data-group]")];
    const { cell, group } = target.dataset;
    if (cell?.endsWith(":0") && event.key === "ArrowLeft") {
      const own = lines.find((l) => `${l.categoryId}:0` === cell)?.group;
      focus(chevrons.find((c) => c.dataset.group === own));
    } else if (group && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      focus(chevrons[chevrons.indexOf(target) + (event.key === "ArrowUp" ? -1 : 1)]);
    } else if (group && event.key === "ArrowRight") {
      const first = shown.find((l) => l.group === group);
      focus(first && body.current!.querySelector<HTMLElement>(`[data-cell="${first.categoryId}:0"]`));
    }
  };

  // The grid's one tab stop: the cursor's cell, or the first one when there is none or it is folded away.
  const stop = cursor && shown.some((l) => cursor.startsWith(`${l.categoryId}:`)) ? cursor : shown[0] && `${shown[0].categoryId}:0`;

  const total = (label: string, planned: number[], set: BudgetYearLine[], kind: Kind) => (
    <tr className="year-total">
      <th scope="row">{label}</th>
      {planned.map((v, m) => monthCell(set, v, m, kind))}
      {yearCell(set, planned, kind)}
    </tr>
  );

  const block = (title: string, groups: ReturnType<typeof groupsOf>, kind: "income" | "expense") => {
    return (
      <>
        <tr className={`year-block year-block--${kind}`}>
          <th scope="colgroup" colSpan={14}>
            <span>{title}</span>
          </th>
        </tr>
        {groups.map(({ name, rows, header, folded: closed }) => {
          const count = t("categoryCount", { count: rows.length });
          return (
            <Fragment key={name}>
              {header && (
                <tr className="year-group">
                  <th scope="row" aria-label={closed ? `${name}, ${count}` : name}>
                    <button
                      type="button"
                      className="year-fold"
                      data-group={name}
                      aria-expanded={!closed}
                      aria-label={t(closed ? "expandGroup" : "collapseGroup", { group: name })}
                      onClick={() => toggle(name)}
                    >
                      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
                        <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <span className="year-group__swatch" style={{ background: colors[name] }} aria-hidden="true" />
                    {name}
                    <span className="year-group__count">{count}</span>
                  </th>
                  {column(rows).map((v, m) => monthCell(rows, v, m, kind))}
                  {yearCell(rows, column(rows), kind)}
                </tr>
              )}
              {!closed && rows.map((line) => (
                <tr key={line.categoryId} id={`categoria-${line.categoryId}`} className="year-line" data-saved-row={savedRows.has(line.categoryId) || undefined}>
                  <th scope="row">{line.subgroup}</th>
                  {months(line).map((planned, m) => {
                    const key = `${line.categoryId}:${m}`;
                    const actual = actualOf([line], m);
                    const hover = realLine(m, actual);
                    const pace = paceOf([line], m);
                    const place = { categoryId: line.categoryId, month: m };
                    const says = figure(planned, actual, kind);
                    const note = noteOf(line, m);
                    const monthLocked = closedMonths.includes(m + 1);
                    const cellLocked = monthLocked ? () => setMessage(t("monthClosed")) : locked;
                    return (
                      <td
                        key={key}
                        data-tour={line === shown[0] && m === Math.max(currentMonth, 0) ? "budget-cell" : undefined}
                        data-align="end"
                        data-current={m === currentMonth || undefined}
                        data-closed={monthLocked || undefined}
                        data-flag={corner(hover, planned, actual, kind)}
                        data-note={note ? true : undefined}
                        data-docs={(view === "real" && documentCounts?.[line.categoryId]?.[m]) || (view === "planned" && invoices?.counts[line.categoryId]?.[m]) ? true : undefined}
                        title={note ? undefined : hover}
                        {...fill(says)}
                        onContextMenu={(event) => {
                          if (event.target instanceof HTMLInputElement) return; // the field keeps the browser's menu
                          event.preventDefault();
                          if (cellLocked) return cellLocked();
                          cellButton(key)?.focus();
                          setFloating({ ...place, mode: "menu", x: event.clientX, y: event.clientY });
                        }}
                      >
                        {withTip(
                          pace,
                          <Cell
                            cellKey={key}
                            label={`${line.subgroup}, ${monthOf(m)}`}
                            spoken={[spoken(line, m), note && t("noteSpoken", { note })].filter(Boolean).join(", ")}
                            cents={planned}
                            text={says.text}
                            tone={says.tone}
                            locked={cellLocked}
                            saving={[...pending, ...pendingNotes].some((e) => e.categoryId === line.categoryId && e.month === m)}
                            stop={key === stop}
                            editing={!cellLocked && editing?.key === key}
                            typed={editing?.key === key ? editing.typed : undefined}
                            onFocus={() => setCursor(key)}
                            onEdit={(typed) => {
                              setMessage(undefined);
                              setEditing({ key, typed });
                            }}
                            onDone={() => setEditing((open) => (open?.key === key ? null : open))}
                            onSave={(v) => {
                              const change = { categoryId: line.categoryId, month: m, cents: v };
                              apply([change], undefined, true, change);
                            }}
                            onMove={(move) => gridTarget(body.current!, key, move)?.focus()}
                            onInvalid={() => setMessage(`${line.subgroup}, ${monthOf(m)}: ${t("amountFormat")}`)}
                            onNote={() => editNote(place)}
                          />,
                          note,
                          hover,
                          floating !== null && keyOf(floating) === key,
                        )}
                        {view === "planned" && invoices?.counts[line.categoryId]?.[m] ? (
                          <PlannedInvoiceCount count={invoices.counts[line.categoryId][m]} subject={`${line.subgroup}, ${monthOf(m)}`} onOpen={() => { cellButton(key)?.focus(); setInvoiceCell(place); }} />
                        ) : null}
                        {view === "real" && actual !== null && documentCounts?.[line.categoryId]?.[m] ? (
                          <ActualDocuments categoryId={line.categoryId} year={year} month={m + 1} monthKey={MONTH_KEYS[m]} count={documentCounts[line.categoryId][m]} subject={`${line.subgroup}, ${monthOf(m)}`} />
                        ) : null}
                      </td>
                    );
                  })}
                  {yearCell([line], months(line), kind)}
                </tr>
              ))}
            </Fragment>
          );
        })}
      </>
    );
  };

  const incomeByMonth = column(income);
  const expenseByMonth = column(expense);
  // Saldo: what is left of the income. Its colour follows its own sign, in every view.
  const balance = (planned: number, actual: number | null) => {
    if (view !== "planned" && actual === null) return { sign: 0, text: NOTHING };
    const cents = view === "planned" ? planned : view === "real" ? actual! : actual! - planned;
    return { sign: Math.sign(cents), text: view === "diff" ? signed(cents) : show(cents) };
  };
  const balanceByMonth = incomeByMonth.map((v, m) => v - expenseByMonth[m]);
  const actualBalance = (m: number) => {
    const received = actualOf(income, m);
    return received === null ? null : received - actualOf(expense, m)!;
  };
  const yearBalance = balance(
    view === "planned" ? sum(balanceByMonth) : soFar(balanceByMonth),
    realUpTo > 0 ? soFar(MONTH_KEYS.map((_, m) => actualBalance(m) ?? 0)) : null,
  );
  const byView = <T,>(planned: T, actual: T, diff: T) => (view === "planned" ? planned : view === "real" ? actual : diff);

  return (
    <div className="budget__year" data-view={view}>
      {message && <Alert status="error">{message}</Alert>}
      {/* A saved notice is already announced by the card's own status, so it is only drawn here (no second live region). */}
      {status && !message && (status.saved ? (
        <div aria-hidden="true">
          <Alert status="success">{status.text}</Alert>
        </div>
      ) : (
        <Alert status="info">{status.text}</Alert>
      ))}
      {offer?.view === view && (
        <div className="year-offer" role="status">
          <p className="year-offer__text">
            {t("offerSaved", { category: lines.find((l) => l.categoryId === offer.categoryId)!.subgroup, value: formatEuro(offer.cents, locale), month: monthAbbr(MONTH_KEYS[offer.month], locale) })}
          </p>
          <Button
            variant="primary"
            size="small"
            onClick={() => {
              const key = `${offer.categoryId}:${offer.month}`;
              setOffer(undefined);
              repeat(key, key);
            }}
          >
            {t("repeatUntil", { to: monthAbbr("dez", locale) })}
          </Button>
          <Button
            variant="secondary"
            size="small"
            onClick={() => {
              refocus(`${offer.categoryId}:${offer.month}`);
              setOffer(undefined);
            }}
          >
            {t("onlyThis", { month: monthAbbr(MONTH_KEYS[offer.month], locale) })}
          </Button>
        </div>
      )}
      <Table density="compact" className="year-grid" scrollLabel={t("yearScroll")}>
        <caption className="visually-hidden">{t(byView("yearCaption", "yearCaptionReal", "yearCaptionDiff"), { year: String(year) })}</caption>
        <thead>
          <tr>
            <th scope="col">{t("category")}</th>
            {MONTH_KEYS.map((key, m) => {
              const closed = closedMonths.includes(m + 1);
              const day = today && m === currentMonth ? t("paceDay", { day: today.day, days: today.days }) : undefined;
              return (
                <th key={key} scope="col" data-align="end" data-current={m === currentMonth || undefined}>
                  {monthLabel(key, locale).slice(0, 3)}
                  {closed && <> <MonthLock label={close("closed")} /></>}
                  {/* Every header keeps a second line, so the row is as tall in a year with no current month.
                      "closed" is for the eye: the padlock already says it to a screen reader. */}
                  <span className="year-sub" aria-hidden={day ? undefined : true}>{day ?? (closed ? t("closedShort") : "\u00a0")}</span>
                </th>
              );
            })}
            <th scope="col" data-align="end">
              {t("yearTotal")}
              {view !== "planned" && realUpTo > 0 ? (
                <span className="year-sub">{`${monthAbbr(MONTH_KEYS[0], locale)}–${monthAbbr(MONTH_KEYS[realUpTo - 1], locale)}`}</span>
              ) : (
                <span className="year-sub" aria-hidden="true">&nbsp;</span>
              )}
            </th>
          </tr>
        </thead>
        <tbody ref={body} onKeyDown={onKeyDown} onPaste={paste}>
          {block(t("income"), incomeGroups, "income")}
          {total(t("incomeTotal"), incomeByMonth, income, "income")}
          {block(t("expenses"), expenseGroups, "expense")}
        </tbody>
        <tfoot>
          {total(t("expensesTotal"), expenseByMonth, expense, "expense")}
          <tr className="year-total year-balance">
            <th scope="row">{t(byView("balance", "balanceReal", "balanceDiff"))}</th>
            {balanceByMonth.map((v, m) => {
              const { sign, text } = balance(v, actualBalance(m));
              return (
                <td key={MONTH_KEYS[m]} data-align="end" data-sign={sign} data-current={m === currentMonth || undefined}>
                  <span className="year-value">{text}</span>
                </td>
              );
            })}
            <td data-align="end" data-sign={yearBalance.sign} className="year-total__year">
              <span className="year-value">{yearBalance.text}</span>
            </td>
          </tr>
        </tfoot>
      </Table>
      <p className="year-legend">
        {t(byView("legendPlanned", "legendReal", "legendDiff"), { month: currentMonth < 0 ? "none" : monthOf(currentMonth) })}
      </p>

      {floating?.mode === "menu" && (
        <CellMenu
          key={keyOf(floating)}
          x={floating.x}
          y={floating.y}
          label={t("cellActions", { cell: cellName(floating) })}
          items={
            [
              ...(noteAt(floating)
                ? [
                    { label: t("editNote"), run: () => editNote(floating) },
                    { label: t("deleteNote"), run: () => askDeleteNote(floating), destructive: true },
                  ]
                : [{ label: t("addNote"), run: () => editNote(floating) }]),
              // Planning an invoice is not an edit of the value: it works on a locked view and a closed month too (it is documentary).
              ...(invoices ? [{ label: invoiceWords("menu"), run: () => { const place = { categoryId: floating.categoryId, month: floating.month }; cellButton(keyOf(place))?.focus(); setFloating(null); setInvoiceCell(place); } }] : []),
            ]
          }
          onClose={closeFloating}
        />
      )}
      {invoices && invoiceCell && (
        <PlannedInvoicesDialog
          cell={{ categoryId: invoiceCell.categoryId, year, month: invoiceCell.month + 1 }}
          subject={cellName(invoiceCell)}
          maxBytes={invoices.maxBytes}
          onClose={() => setInvoiceCell(null)}
        />
      )}
      {floating?.mode === "edit" && (
        <NoteEditor
          key={keyOf(floating)}
          x={floating.x}
          y={floating.y}
          label={t("noteOn", { cell: cellName(floating) })}
          text={floating.text ?? noteAt(floating) ?? ""}
          onSave={(text, focus) => {
            closeFloating(focus);
            saveNote(floating, text);
          }}
          onCancel={() => closeFloating(true)}
          onDelete={noteAt(floating) ? () => askDeleteNote(floating) : undefined}
        />
      )}

      <Modal
        open={confirm !== null}
        onClose={closeConfirm}
        size="sm"
        title={confirm?.title ?? ""}
        description={confirm?.text}
        closeLabel={t("close")}
        actions={
          <>
            <Button variant="secondary" onClick={closeConfirm}>
              {t("cancel")}
            </Button>
            <Button
              variant="primary"
              data-autofocus
              onClick={() => {
                confirm?.run();
                closeConfirm();
              }}
            >
              {t("confirm")}
            </Button>
          </>
        }
      />
    </div>
  );
}
