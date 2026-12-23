'use client';

import {
    copyBudget,
    deleteBudget,
    saveBudgetEntries,
} from '@/app/budget/actions';
import type { Locale } from '@/i18n/locales';
import type { BudgetLine, BudgetYearLine } from '@/lib/domain/budget';
import { MONTH_KEYS, type MonthKey } from '@/lib/domain/reference-month';
import { formatAmountInput, formatEuro, monthAbbr, monthInText, monthLabel } from '@/lib/format';
import { saveBudgetFold } from '@/app/budget/actions';
import { useRouter, useSearchParams } from 'next/navigation';
import { parseAmountCents } from '@/lib/schemas/transaction.schema';
import { useLocale, useTranslations } from 'next-intl';
import {
    type ReactNode,
    useEffect,
    useId,
    useRef,
    useState,
    useTransition,
} from 'react';
import {
    Alert,
    Button,
    Card,
    IconButton,
    Menu,
    MenuItem,
    Modal,
    Table,
} from 'tintora';
import { BudgetBar, monthSpend } from './budget-bar';
import { BudgetSummary } from './budget-summary';
import { QueryChips } from './month-selector';
import { PageHead } from './page-head';
import { ShortcutsLegend } from './shortcuts-legend';
import { BudgetYearGrid, type Today, type View, YearFoldButtons } from './budget-year-grid';
import { PlannedInvoicesDialog } from './planned-invoices';
import { SaveStatus, useSaveFeedback } from './save-feedback';
import './budget-table.scss';

const sum = (lines: BudgetLine[]) => lines.reduce((s, l) => s + l.cents, 0);

interface SpentProps {
    planned: number;
    spent: number;
    income: boolean;
    size: 'group' | 'sub';
}

/** A phone row's month so far: the bar against its Previsto and, in words, what it shows (the bar itself is not read). */
function SpentLine({ planned, spent, income, size }: SpentProps) {
    const t = useTranslations('budget');
    const locale = useLocale() as Locale;
    const state = monthSpend(planned, spent);
    if (!state) return null;
    const money = (cents: number) => formatEuro(cents, locale);
    return (
        <div className="budget__spend">
            <BudgetBar spentCents={spent} plannedCents={planned} scaleCents={0} size={size} income={income} />
            <span>
                {t(income ? 'receivedLine' : 'spentLine', { amount: money(spent) })}
                {state.over > 0 && (
                    <>
                        , <span className="budget__over" data-income={income || undefined}>{t('overBy', { amount: money(state.over) })}</span>
                    </>
                )}
            </span>
        </div>
    );
}

interface ValueProps {
    row: BudgetLine;
    label: string;
    onSave: (cents: number) => Promise<string | undefined>; // an error message, or nothing when saved
}

/** One Previsto on the phone: tap, type, Enter saves; Esc or leaving the field with no change puts it back. */
function PhoneValue({ row, label, onSave }: ValueProps) {
    const t = useTranslations('budget');
    const locale = useLocale() as Locale;
    const [editing, setEditing] = useState(false);
    const [error, setError] = useState<string>();
    const [saving, startSaving] = useTransition();
    const done = useRef(false); // Enter or Esc already decided: the blur that follows is not a second save
    const byKey = useRef(false); // closed by Enter or Esc, not by leaving: the focus goes back to the value
    const button = useRef<HTMLButtonElement>(null);
    const errorId = useId();
    useEffect(() => {
        if (editing || !byKey.current) return;
        byKey.current = false;
        if (document.activeElement === document.body) button.current?.focus();
    }, [editing]);

    const finish = (value: string) => {
        if (done.current) return;
        done.current = true;
        const cents = value.trim() === '' ? 0 : parseAmountCents(value);
        if (cents === null) {
            setError(t('invalidShort'));
            done.current = false;
            return;
        }
        if (cents === row.cents) return setEditing(false);
        startSaving(async () => {
            const message = await onSave(cents);
            setError(message);
            if (!message) setEditing(false);
            else done.current = false;
        });
    };

    if (!editing)
        return (
            <button
                ref={button}
                type="button"
                className="budget__value"
                aria-label={t('tapToEdit', { label, value: formatEuro(row.cents, locale) })}
                onClick={() => {
                    done.current = false;
                    setError(undefined);
                    setEditing(true);
                }}
            >
                {formatEuro(row.cents, locale)}
            </button>
        );
    return (
        <>
            <input
                className="budget__input"
                aria-label={label}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                inputMode="decimal"
                autoComplete="off"
                defaultValue={formatAmountInput(row.cents, locale)}
                readOnly={saving} // not disabled, which would drop the focus
                aria-busy={saving || undefined}
                // biome-ignore lint/a11y/noAutofocus: opened by the user's tap
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onChange={() => {
                    byKey.current = false;
                    setError(undefined);
                }}
                onKeyDown={(e) => {
                    if (saving || (e.key !== 'Enter' && e.key !== 'Escape')) return;
                    byKey.current = true;
                    if (e.key === 'Enter') finish(e.currentTarget.value);
                    else {
                        done.current = true;
                        setEditing(false);
                    }
                }}
                onBlur={(e) => finish(e.currentTarget.value)}
            />
            {error && <div id={errorId} className="budget__error" role="alert">{error}</div>}
        </>
    );
}

interface Props {
    lines: BudgetLine[];
    yearLines: BudgetYearLine[];
    closedMonths: number[]; // all 12 months, for the year grid (wide screens)
    currentMonth: number; // 0 = jan; -1 when `year` is not this year
    view: View; // the year grid's: Previsto, Real or the difference
    real: Record<number, number[]>; // Real per category and month
    colors: Record<string, string>; // by expense group name (groupColors)
    initialFolded: string[];
    documentCounts?: Record<number, number[]>; // PDFs behind each actual (T189); undefined with the feature off
    invoices?: { maxBytes: number; counts: Record<number, number[]> }; // planned invoices per cell (T190); undefined with the feature off
    openInvoices?: number; // a category whose invoices dialog opens on arrival, for the month shown (a reminder's link, T191)
    realUpTo: number; // the months before this one are closed (0 = jan)
    today?: Today; // this year only: the current month's pace
    year: number;
    month: MonthKey;
    entries: number; // the year's budget entries; 0 = no budget
    isCurrentYear: boolean;
    canCopy: boolean; // the year before has entries
    mobileBalances?: ReactNode; // the phone-only balances disclosure; optional so BudgetTable renders without it
    monthChips?: ReactNode; // the phone-only month row (the page builds it: it knows the closed months); optional for the same reason
    selectors: ReactNode;
    lastUpdated?: string | null;
}

/** Previsto of every category for a month, each editable; a year with none offers last year's. */
export function BudgetTable({
    lines,
    yearLines,
    closedMonths,
    currentMonth,
    view,
    real,
    colors,
    initialFolded,
    documentCounts,
    invoices,
    openInvoices,
    realUpTo,
    today,
    year,
    month,
    entries,
    isCurrentYear,
    canCopy,
    mobileBalances,
    monthChips,
    selectors,
    lastUpdated,
}: Props) {
    const t = useTranslations('budget');
    const locale = useLocale() as Locale;
    const money = (cents: number) => formatEuro(cents, locale);
    const hasBudget = entries > 0;
    // After a save, the offer to write the same value to the later months; gone on the next action.
    const [offer, setOffer] = useState<{ row: BudgetLine; cents: number }>();
    const [applying, startApplying] = useTransition();
    const { announce, notice, savedRows } = useSaveFeedback();
    const monthNumber = MONTH_KEYS.indexOf(month) + 1;
    const save = async (row: BudgetLine, cents: number) => {
        setOffer(undefined);
        const result = await saveBudgetEntries(year, [{ categoryId: row.categoryId, month: monthNumber, cents }]);
        if (!result.ok) return result.message ?? t('saveFailed');
        if (monthNumber < 12) setOffer({ row, cents });
        announce(t('entrySaved'), [row.categoryId]);
    };
    const applyToLater = () =>
        offer &&
        startApplying(async () => {
            const { row, cents } = offer;
            const later = Array.from({ length: 12 - monthNumber }, (_, i) => ({ categoryId: row.categoryId, month: monthNumber + 1 + i, cents }));
            const result = await saveBudgetEntries(year, later);
            setCopyMessage(result.message);
            setOffer(undefined);
            if (result.ok) announce(t('entrySaved'), [row.categoryId]);
        });
    const [invoiceRow, setInvoiceRow] = useState<BudgetLine | undefined>(() => lines.find((line) => line.categoryId === openInvoices)); // the invoices dialog of a month row (T190)
    const router = useRouter();
    const search = useSearchParams();
    const keep = Object.fromEntries([...search].filter(([name]) => name !== 'view')); // the view switch keeps the rest
    const [folded, setFolded] = useState(initialFolded);
    const [, persistFold] = useTransition();
    const writeFolded = (names: Iterable<string>) => {
        const next = [...names];
        setFolded(next);
        persistFold(async () => {
            if (!(await saveBudgetFold(next))) setCopyMessage(t('saveFailed'));
        });
    };

    const closeInvoices = () => {
        setInvoiceRow(undefined);
        if (!search.has('invoices')) return;
        const rest = new URLSearchParams(search);
        rest.delete('invoices');
        router.replace(rest.size ? `/budget?${rest}` : '/budget'); // the page is keyed by it, so the same reminder can open it again
    };
    const [copying, startCopying] = useTransition();
    const [copyMessage, setCopyMessage] = useState<string>();
    const [confirming, setConfirming] = useState(false);
    const [deleting, startDeleting] = useTransition();
    const phone = useRef<HTMLDivElement>(null);
    const deleted = useRef(false);

    useEffect(() => {
        const match = /^#categoria-(\d+)$/.exec(window.location.hash);
        const row = match && phone.current?.querySelector(`[data-category="${match[1]}"]`);
        if (!row?.getClientRects().length) return;
        row.setAttribute('data-target', '');
        row.scrollIntoView();
        return () => row.removeAttribute('data-target');
    }, [month, year]);

    // After a delete the dialog hands focus back to the "⋯" menu button, which is
    // gone with the budget: move it to the card's title. Runs after the Modal's own close effect.
    useEffect(() => {
        if (deleted.current && !confirming) {
            deleted.current = false;
            document.getElementById('budget-title')?.focus();
        }
    }, [confirming]);

    // The months with a Real to show are the closed ones and the one in progress; a month to come has none.
    const monthIndex = monthNumber - 1;
    const showSpent = monthIndex < realUpTo || monthIndex === currentMonth;
    const spentOf = (set: BudgetLine[]) => set.reduce((total, l) => total + (real[l.categoryId]?.[monthIndex] ?? 0), 0);
    const focusValue = (categoryId: number) => phone.current?.querySelector<HTMLElement>(`[data-category="${categoryId}"] .budget__value`)?.focus();
    const groups = [...new Set(lines.map((l) => l.group))].map((group) => ({
        group,
        lines: lines.filter((l) => l.group === group),
    }));

    const copy = () =>
        !copying &&
        startCopying(async () => {
            const result = await copyBudget(year);
            setCopyMessage(result.message);
            // The notice and its link go away: keep focus in the card.
            if (result.ok) {
                document.getElementById('budget-title')?.focus();
                announce(t('budgetCopied'), yearLines.map(({ categoryId }) => categoryId));
            }
        });

    return (
        <>
        <PageHead section="budget" lastUpdated={lastUpdated} tour help={<ShortcutsLegend page="budget" />}>
            {selectors}
            <div className="budget-head__end">
                <span className="budget-head__view segmented" data-tour="budget-view">
                    <QueryChips
                        name="view"
                        label={t('view')}
                        value={view === 'planned' ? '' : view}
                        options={[
                            { value: '', label: t('planned') },
                            { value: 'real', label: t('actual') },
                            { value: 'diff', label: t('variance') },
                        ]}
                        keep={keep}
                    />
                </span>
                {hasBudget && (
                    <Menu trigger={<IconButton icon="⋯" aria-label={t('actions')} size="small" />} aria-label={t('actions')} align="end">
                        <MenuItem destructive onSelect={() => setConfirming(true)}>
                            {t('delete', { year: String(year) })}
                        </MenuItem>
                    </Menu>
                )}
            </div>
        </PageHead>
        <BudgetSummary lines={yearLines} real={real} view={view} realUpTo={realUpTo} year={year} />
        <Card
            as="section"
            className="section-card budget"
            aria-labelledby="budget-title"
        >
            <header className="section-card__header">
                <h2
                    id="budget-title"
                    className="section-card__title"
                    tabIndex={-1}
                >
                    {t(view === 'real' ? 'gridTitleReal' : view === 'diff' ? 'gridTitleDiff' : 'gridTitle')}
                </h2>
                {view === 'diff' && (
                    <p className="heat-legend">
                        <span>{t('heatWorse')}</span>
                        <span className="heat-legend__bar" aria-hidden="true" />
                        <span>{t('heatBetter')}</span>
                    </p>
                )}
                <YearFoldButtons lines={yearLines} writeFolded={writeFolded} />
            </header>

            <SaveStatus notice={notice} />
            {!hasBudget && (
                // Tintora's Alert has no slot on its right: the wrapper draws the box in the Alert's own warning
                // colours, with the copy as a primary button next to the text (as on the canvas).
                <div className="budget-notice">
                    <Alert status="warning" title={t('none', { year: String(year) })}>
                        {canCopy ? t('noneCopy', { previous: String(year - 1) }) : t('noneSet')}
                    </Alert>
                    {canCopy && (
                        <Button variant="primary" loading={copying} onClick={copy}>
                            {t('copy', { previous: String(year - 1) })}
                        </Button>
                    )}
                </div>
            )}
            {copyMessage && <Alert status="error">{copyMessage}</Alert>}

            {invoices && invoiceRow && (
                <PlannedInvoicesDialog cell={{ categoryId: invoiceRow.categoryId, year, month: monthNumber }} subject={`${invoiceRow.subgroup}, ${monthLabel(month, locale)}`} maxBytes={invoices.maxBytes} onClose={closeInvoices} />
            )}
            <BudgetYearGrid key={year} lines={yearLines} year={year} closedMonths={closedMonths} currentMonth={currentMonth} view={view} real={real} folded={folded} writeFolded={writeFolded} documentCounts={documentCounts} invoices={invoices} realUpTo={realUpTo} today={today} savedRows={savedRows} onSaved={announce} colors={colors} />

            <div ref={phone} className="budget__month" data-tour="budget-month">
                {monthChips}
                {mobileBalances}
                <p className="budget__intro">
                    {t('monthIntro', {
                        month: monthLabel(month, locale),
                        day: monthIndex === currentMonth && today ? String(today.day) : 'none',
                        days: today?.days ?? 0,
                        edit: closedMonths.includes(monthNumber) ? 'no' : 'yes',
                    })}
                </p>
                {closedMonths.includes(monthNumber) && <p className="budget__closed">{t("monthClosed")}</p>}
            <Table
                density="comfortable"
                className="budget__table"
                scrollLabel={t('scroll')}
            >
                <caption className="visually-hidden">
                    {t('monthCaption', { month: monthInText(month, locale), year: String(year) })}
                </caption>
                <thead>
                    <tr>
                        <th scope="col">{t('category')}</th>
                        <th scope="col" data-align="end">
                            {t('planned')}
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {groups.flatMap((g) => [
                        <tr key={g.group}>
                            <th scope="row">
                                <span className="budget__name">
                                    <span className="year-group__swatch" style={{ background: colors[g.group] }} aria-hidden="true" />
                                    {g.group}
                                </span>
                                {showSpent && <SpentLine planned={sum(g.lines)} spent={spentOf(g.lines)} income={g.lines[0].kind === 'income'} size="group" />}
                            </th>
                            <td data-align="end">{money(sum(g.lines))}</td>
                        </tr>,
                        ...g.lines.flatMap((row) => [
                            <tr key={row.categoryId} data-category={row.categoryId} className="sub-row" data-saved-row={savedRows.has(row.categoryId) || undefined}>
                                <th scope="row">
                                    <span className="budget__name">{row.subgroup}</span>
                                    {invoices && (
                                        <Button variant="ghost" size="small" onClick={() => setInvoiceRow(row)}>
                                            {t('invoices', { count: invoices.counts[row.categoryId]?.[monthNumber - 1] ?? 0 })}
                                            <span className="visually-hidden">, {row.subgroup}</span>
                                        </Button>
                                    )}
                                    {showSpent && <SpentLine planned={row.cents} spent={spentOf([row])} income={row.kind === 'income'} size="sub" />}
                                </th>
                                <td data-align="end" data-tour={row === groups[0]?.lines[0] ? "budget-value" : undefined}>
                                    {closedMonths.includes(monthNumber) ? (
                                        <span title={t("monthClosed")}>{money(row.cents)}</span>
                                    ) : <PhoneValue
                                        key={`${row.categoryId}:${month}`}
                                        row={row}
                                        label={t('valueOf', { category: row.subgroup, month: monthLabel(month, locale) })}
                                        onSave={(cents) => save(row, cents)}
                                    />}
                                </td>
                            </tr>,
                            // Read only: notes are written on the year grid.
                            row.note && (
                                <tr key={`${row.categoryId}:note`} className="budget__note">
                                    <td colSpan={2}>
                                        <span className="visually-hidden">{t('noteOn', { cell: `${row.subgroup}, ${monthLabel(month, locale)}` })}: </span>
                                        <p>{row.note}</p>
                                    </td>
                                </tr>
                            ),
                            // After a save before December: the same value for the later months, or just this one.
                            offer?.row.categoryId === row.categoryId && (
                                <tr key={`${row.categoryId}:offer`} className="budget__offer-row">
                                    <td colSpan={2}>
                                        <div className="budget__offer">
                                            <Button variant="primary" size="small" loading={applying} onClick={() => { focusValue(row.categoryId); applyToLater(); }}>
                                                {t('applyLater', { from: monthAbbr(MONTH_KEYS[monthNumber], locale), to: monthAbbr('dez', locale) })}
                                            </Button>
                                            <Button variant="secondary" size="small" onClick={() => { focusValue(row.categoryId); setOffer(undefined); }}>
                                                {t('onlyThis', { month: monthInText(month, locale) })}
                                            </Button>
                                        </div>
                                    </td>
                                </tr>
                            ),
                        ]),
                    ])}
                </tbody>
                <tfoot>
                    <tr>
                        <th scope="row">{t('expensesTotal')}</th>
                        <td data-align="end">
                            {money(sum(lines.filter((l) => l.kind === 'expense')))}
                        </td>
                    </tr>
                </tfoot>
            </Table>
            </div>

            <Modal
                open={confirming}
                onClose={() => setConfirming(false)}
                role="alertdialog"
                size="sm"
                title={t('deleteTitle', { year: String(year) })}
                closeLabel={t('close')}
                description={[t('deleteText', { count: entries, year: String(year) }), yearLines.some((l) => Object.keys(l.notes).length > 0) && t('deleteNotes'), isCurrentYear && t('deleteCurrent'), t('noUndo')].filter(Boolean).join(' ')}
                actions={
                    <>
                        <Button
                            variant="secondary"
                            onClick={() => setConfirming(false)}
                            data-autofocus
                        >
                            {t('cancel')}
                        </Button>
                        <Button
                            variant="primary"
                            className="button--destructive"
                            loading={deleting}
                            onClick={() =>
                                startDeleting(async () => {
                                    const result = await deleteBudget(year);
                                    setCopyMessage(result.message);
                                    deleted.current = result.ok;
                                    setConfirming(false);
                                    if (result.ok) announce(t('budgetDeleted'));
                                })
                            }
                        >
                            {t('remove')}
                        </Button>
                    </>
                }
            />

        </Card>
        </>
    );
}
