"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useOptimistic, useRef, useState } from "react";
import { Button, Chip, SearchInput, Select, type SelectProps, Tabs } from "tintora";
import "./query-chips.scss";
import type { Locale } from "@/i18n/locales";
import { MONTH_KEYS, type MonthKey, stepMonth } from "@/lib/domain/reference-month";
import { monthLabel } from "@/lib/format";
import type { TransactionType } from "@/lib/domain/transaction-type";
import { MonthLock } from "./month-lock";
import { useQueryTransition } from "./use-query-transition";

interface QuerySelectProps {
  name: string; // the query parameter it sets
  label: string;
  value: string;
  options: { value: string; label: ReactNode }[]; // a node only for QuerySelect and QueryChips (the months' padlock); the others print strings
  keep?: Record<string, string>; // other parameters to carry over
}

/**
 * Switches the page's `?name=` (keeping `keep`). A client-side navigation: the
 * server re-renders the page, React swaps only what changed. The optimistic
 * value shows the new choice right away while that runs.
 */
export function QuerySelect({ name, label, value, options, keep = {} }: QuerySelectProps) {
  const router = useRouter();
  const pathname = usePathname();
  const control = useRef<HTMLDivElement>(null);
  const startTransition = useQueryTransition(control);
  const [current, setCurrent] = useOptimistic(value);

  return (
    <div ref={control} className="query-select">
      <Select
        aria-label={label}
        placeholder={label}
        value={options.some((o) => o.value === current) ? current : null}
        // Tintora types `label` as string but renders it as children (1.21.0), so a node works. Delete this cast once Tintora's label is a ReactNode.
        options={options as SelectProps["options"]}
        onValueChange={(next) =>
          startTransition(() => {
            setCurrent(next);
            router.push(`${pathname}?${new URLSearchParams({ ...keep, [name]: next })}`, { scroll: false });
          })
        }
      />
    </div>
  );
}

/** A search box for the page's `?name=`: it navigates a moment after typing stops, and emptied drops the parameter. */
export function QuerySearch({ name, label, placeholder, value, keep = {} }: Omit<QuerySelectProps, "options"> & { placeholder: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const box = useRef<HTMLDivElement>(null); // SearchInput's types take no ref
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [queued, setQueued] = useState(false);
  const startTransition = useQueryTransition(box, queued);

  // A link or Back changed the URL: the box follows, unless the person is typing in it.
  useEffect(() => {
    const input = box.current?.querySelector("input");
    if (input && document.activeElement !== input) input.value = value;
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div ref={box} className="query-search">
      <SearchInput
        aria-label={label}
        placeholder={placeholder}
        defaultValue={value}
        maxLength={120}
        autoComplete="off"
        onChange={(event) => {
          const typed = event.target.value;
          clearTimeout(timer.current);
          setQueued(true);
          timer.current = setTimeout(() => {
            const params = new URLSearchParams({ ...keep, ...(typed.trim() ? { [name]: typed } : {}) });
            startTransition(() => router.replace(`${pathname}?${params}`, { scroll: false }));
            setQueued(false);
          }, 300);
        }}
      />
    </div>
  );
}

/** One chip per option for the page's `?name=`, "" clearing it (keeping `keep`): a client-side navigation, like QuerySelect. */
export function QueryChips({ name, label, value, options, keep = {} }: QuerySelectProps) {
  const router = useRouter();
  const pathname = usePathname();
  const control = useRef<HTMLDivElement>(null);
  const startTransition = useQueryTransition(control);
  const [current, setCurrent] = useOptimistic(value);

  // A row that scrolls (the phone's months): the picked chip comes to the middle, also after a reload on a far one. Nothing to do where it all fits.
  useEffect(() => {
    const row = control.current;
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !chip || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft += chip.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - chip.offsetWidth) / 2;
  }, [current]);

  return (
    <div ref={control} role="group" aria-label={label} className="query-chips">
      {options.map((o) => (
        <Chip
          key={o.value}
          selected={o.value === current}
          onClick={() =>
            startTransition(() => {
              setCurrent(o.value);
              const params = new URLSearchParams({ ...keep, ...(o.value ? { [name]: o.value } : {}) });
              router.push(`${pathname}?${params}`, { scroll: false });
            })
          }
        >
          {o.label}
        </Chip>
      ))}
    </div>
  );
}

/**
 * Tabs for the page's `?name=` (one per option, "" clearing it, keeping `keep`). Each tab is a real link, so it opens in a new tab,
 * survives a reload and navigates client-side on a click; Tintora's tab list moves between them with the arrow keys, Home and End.
 * The page renders the panel.
 */
export function QueryTabs({
  name,
  label,
  value,
  options,
  keep = {},
}: Omit<QuerySelectProps, "options"> & {
  options: { value: string; label: string; tourTarget?: string }[];
}) {
  const pathname = usePathname();

  // On a phone the row scrolls: the selected tab comes into view (also after a reload on a far tab).
  useEffect(() => {
    document.querySelector(`[role="tablist"][aria-label="${label}"] [aria-selected="true"]`)?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [value, label]);

  return (
    <Tabs aria-label={label} variant="underline" value={value} onValueChange={() => {}}>
      {options.map((o) => {
        const selected = o.value === value;
        const params = new URLSearchParams({ ...keep, ...(o.value ? { [name]: o.value } : {}) }).toString();
        return (
          <Link key={o.value} href={params ? `${pathname}?${params}` : pathname} scroll={false} data-tour={o.tourTarget} role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1} className="tintora-tab">
            {o.label}
          </Link>
        );
      })}
    </Tabs>
  );
}

export function MonthSelector({
  month,
  available,
  keep,
  closedMonths = [],
  showClosedMonthText = true,
}: {
  month: MonthKey;
  available: MonthKey[];
  closedMonths?: number[];
  keep?: Record<string, string>;
  showClosedMonthText?: boolean;
}) {
  const t = useTranslations("months");
  const close = useTranslations("monthClose");
  const locale = useLocale() as Locale;
  return (
    <QuerySelect
      name="month"
      label={t("label")}
      value={month}
      options={available.map((key) => ({
        value: key,
        // One span, so the option's flex layout keeps the spaces. The closed state is read once: from the visible words, or, with
        // those off (Lançamentos), from the padlock's hidden text.
        label: closedMonths.includes(MONTH_KEYS.indexOf(key) + 1) ? (
          <span>
            {monthLabel(key, locale)} <MonthLock label={showClosedMonthText ? undefined : close("closed")} />
            {showClosedMonthText && ` ${close("closed")}`}
          </span>
        ) : (
          monthLabel(key, locale)
        ),
      }))}
      keep={keep}
    />
  );
}

/**
 * The phone's twelve months as chips in one row that scrolls sideways (`?month=`, `keep` carried over). The chip shows three letters; screen readers
 * get the whole name, and a closed month adds the padlock with its hidden words.
 */
export function MonthChips({ month, closedMonths = [], keep }: { month: MonthKey; closedMonths?: number[]; keep?: Record<string, string> }) {
  const t = useTranslations("months");
  const close = useTranslations("monthClose");
  const locale = useLocale() as Locale;
  return (
    <div className="month-chips">
      <QueryChips
        name="month"
        label={t("label")}
        value={month}
        options={MONTH_KEYS.map((key, i) => ({
          value: key,
          label: (
            <>
              <span aria-hidden="true">{monthLabel(key, locale).slice(0, 3)}</span>
              <span className="visually-hidden">{monthLabel(key, locale)}</span>
              {closedMonths.includes(i + 1) && <MonthLock label={close("closed")} />}
            </>
          ),
        }))}
        keep={keep}
      />
    </div>
  );
}

/**
 * TX-V05: the list's kind filter (`?type=`, "" = all, `keep` carried over): a segmented row of Todos / Receitas / Despesas / Transferências. The
 * count of each kind is in its button's name; the row scrolls sideways where it does not fit.
 */
export function TypeChips({ type, counts, keep }: { type: TransactionType | ""; counts: Record<TransactionType, number>; keep?: Record<string, string> }) {
  const t = useTranslations("transactions");
  const count = (n: number) => <span className="transactions__type-count">{n}</span>;
  return (
    <span className="transactions__type segmented">
      <QueryChips
        name="type"
        label={t("type")}
        value={type}
        options={[
          { value: "", label: <>{t("typeAll")} {count(counts.income + counts.expense + counts.transfer)}</> },
          { value: "income", label: <>{t("typeIncome")} {count(counts.income)}</> },
          { value: "expense", label: <>{t("typeExpense")} {count(counts.expense)}</> },
          { value: "transfer", label: <>{t("typeTransfer")} {count(counts.transfer)}</> },
        ]}
        keep={keep}
      />
    </span>
  );
}

const chevron = (d: string) => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// What keeps its own arrow keys: a cell of the grid (its cursor), a text field, an open or openable list, a menu, a tab, a table,
// and anything inside a dialog. A modal open anywhere (the tour, the form) keeps them all.
const OWN_ARROWS = '[data-cell], input, textarea, select, [contenteditable], [role="combobox"], [role="listbox"], [role="menu"], [role="menuitem"], [role="option"], [role="tab"], [role="slider"], [aria-haspopup], [aria-expanded="true"], table, dialog, [role="dialog"]';

function monthStepOf(event: KeyboardEvent): -1 | 1 | 0 {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return 0;
  if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0;
  if (event.target instanceof Element && event.target.closest(OWN_ARROWS)) return 0;
  if (document.querySelector('dialog[open], [aria-modal="true"]')) return 0;
  return event.key === "ArrowLeft" ? -1 : 1;
}

/**
 * The period's selectors (its `children`, month before year) with a chevron on each side: one month back or forward, December to January of the next
 * year and back (the destination year need not have transactions). ArrowLeft and ArrowRight do the same from anywhere on the page
 * that does not use the arrows itself. The URL is the state, so the selectors follow it; `keep` (the card filter) is carried over.
 */
export function MonthNav({ year, month, keep = {}, children }: { year: number; month: MonthKey; keep?: Record<string, string>; children: ReactNode }) {
  const t = useTranslations("months");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const pathname = usePathname();
  const control = useRef<HTMLSpanElement>(null);
  const startTransition = useQueryTransition(control);
  const keepKey = JSON.stringify(keep);
  // Where the last step went: a second press before the page arrives continues from there, not from the old month.
  const latest = useRef({ year, month });
  useEffect(() => {
    latest.current = { year, month };
  }, [year, month]);

  const go = useCallback(
    (delta: -1 | 1) => {
      const next = stepMonth(latest.current.year, latest.current.month, delta);
      latest.current = next;
      const params = new URLSearchParams({ ...(JSON.parse(keepKey) as Record<string, string>), year: String(next.year), month: next.month });
      startTransition(() => router.push(`${pathname}?${params}`, { scroll: false }));
    },
    [keepKey, pathname, router, startTransition],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const delta = monthStepOf(event);
      if (!delta) return;
      event.preventDefault();
      go(delta);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  return (
    <span ref={control} role="group" aria-label={`${monthLabel(month, locale)} ${year}`} className="month-nav">
      <Button variant="ghost" size="small" className="month-nav__arrow" aria-label={t("previous")} onClick={() => go(-1)}>
        {chevron("M15 6l-6 6 6 6")}
      </Button>
      {children}
      <Button variant="ghost" size="small" className="month-nav__arrow" aria-label={t("next")} onClick={() => go(1)}>
        {chevron("M9 6l6 6-6 6")}
      </Button>
    </span>
  );
}

/**
 * The year select (its `children`) with a chevron on each side: the year before or after in `years`, the list the select offers (an arrow is disabled
 * at either end). The URL is the state, so the select follows it; `keep` (month, view) is carried over. No arrow keys: the grid owns them.
 */
export function YearNav({ year, years, keep = {}, children }: { year: number; years: number[]; keep?: Record<string, string>; children: ReactNode }) {
  const t = useTranslations("budget");
  const router = useRouter();
  const pathname = usePathname();
  const control = useRef<HTMLSpanElement>(null);
  const startTransition = useQueryTransition(control);
  // Where the last step went: a second press before the page arrives continues from there, not from the old year.
  const latest = useRef(year);
  useEffect(() => {
    latest.current = year;
  }, [year]);

  const at = years.indexOf(year);
  const go = (delta: -1 | 1) => {
    const to = years.indexOf(latest.current) + delta;
    const next = years[to];
    if (next === undefined) return;
    latest.current = next;
    // At either end this arrow is disabled, which drops the focus: hand it to the select beside it.
    if (to === 0 || to === years.length - 1) control.current?.querySelector<HTMLElement>(".query-select button")?.focus();
    startTransition(() => router.push(`${pathname}?${new URLSearchParams({ ...keep, year: String(next) })}`, { scroll: false }));
  };

  return (
    <span ref={control} className="year-nav">
      <Button variant="ghost" size="small" className="month-nav__arrow" aria-label={t("previousYear")} disabled={at <= 0} onClick={() => go(-1)}>
        {chevron("M15 6l-6 6 6 6")}
      </Button>
      {children}
      <Button variant="ghost" size="small" className="month-nav__arrow" aria-label={t("nextYear")} disabled={at < 0 || at >= years.length - 1} onClick={() => go(1)}>
        {chevron("M9 6l6 6-6 6")}
      </Button>
    </span>
  );
}
