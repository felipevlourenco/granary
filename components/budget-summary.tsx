import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/locales';
import type { BudgetYearLine } from '@/lib/domain/budget';
import { MONTH_KEYS } from '@/lib/domain/reference-month';
import { formatEuro, formatVariance, monthAbbr } from '@/lib/format';
import type { View } from './budget-year-grid';
import { SummaryBand, type SummaryCell } from './summary-band';

const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);

/** Income and expenses of the first `months` months, planned and Real: the sums under the year grid's totals. */
export function yearTotals(lines: BudgetYearLine[], real: Record<number, number[]>, months: number) {
    const total = (kind: BudgetYearLine['kind']) => {
        const own = lines.filter((line) => line.kind === kind);
        return {
            planned: sum(own.map((line) => sum(line.months.slice(0, months)))),
            real: sum(own.map((line) => sum((real[line.categoryId] ?? []).slice(0, months)))),
        };
    };
    return { income: total('income'), expense: total('expense') };
}

/** What share of the income is left over, in whole percent. No such share without an income, or with a deficit. */
export const savedPercent = (income: number, balance: number) => (income > 0 && balance >= 0 ? Math.round((balance * 100) / income) : null);

const sign = (cents: number) => (cents > 0 ? 'up' : cents < 0 ? 'down' : 'same');
const own = (cents: number, tone: SummaryCell['tone']): SummaryCell['tone'] => (cents === 0 ? 'muted' : tone);
const ofSign = (cents: number) => own(cents, cents > 0 ? 'income' : 'negative'); // green is better, red is worse, nothing is muted

interface Props {
    lines: BudgetYearLine[];
    real: Record<number, number[]>;
    view: View;
    realUpTo: number; // the months before this one are closed (0 = jan): all that Real and the difference count
    year: number;
}

/** The year's income, expenses and balance above the grid, for the view it shows: planned (12 months), Real or the difference (closed months). From a tablet up. */
export function BudgetSummary({ lines, real, view, realUpTo, year }: Props) {
    const t = useTranslations('budget');
    const locale = useLocale() as Locale;
    const planned = view === 'planned';
    const whole = yearTotals(lines, real, 12);
    const { income, expense } = planned ? whole : yearTotals(lines, real, realUpTo);
    const nothingPlanned = whole.income.planned === 0 && whole.expense.planned === 0;
    const labels = [t('summary.income', { view }), t('summary.expenses', { view }), t(planned ? 'balance' : view === 'real' ? 'balanceReal' : 'balanceDiff')];
    const wrap = (cells: SummaryCell[]) => (
        <div className="budget-summary">
            <SummaryBand label={t('summary.label', { year: String(year) })} cells={cells} />
        </div>
    );

    // A month still to come has no Real: nothing to add up yet, as the grid's "—".
    if (!planned && realUpTo === 0) return wrap(labels.map((label) => ({ label, figure: '—', note: t('summary.noPast'), tone: 'muted' as const })));

    let figures: number[];
    let notes: string[];
    if (planned) {
        figures = [income.planned, expense.planned, income.planned - expense.planned];
        const percent = savedPercent(income.planned, figures[2]);
        notes = [t('summary.wholeYear'), t('summary.wholeYear'), percent !== null ? t('summary.saved', { percent }) : figures[2] < 0 ? t('summary.deficit') : t('summary.wholeYear')];
    } else if (view === 'real') {
        figures = [income.real, expense.real, income.real - expense.real];
        const past = realUpTo === 12 ? t('summary.wholeYear') : t('summary.past', { count: realUpTo, from: monthAbbr(MONTH_KEYS[0], locale), to: monthAbbr(MONTH_KEYS[realUpTo - 1], locale) });
        notes = [past, past, past];
    } else {
        // Positive is better than planned in all three: expenses are planned minus Real, as the grid's.
        const [gapOfIncome, gapOfExpense] = [income.real - income.planned, expense.planned - expense.real];
        figures = [gapOfIncome, gapOfExpense, gapOfIncome + gapOfExpense];
        notes = [t('summary.incomeVs', { sign: sign(figures[0]) }), t('summary.expensesVs', { sign: sign(figures[1]) }), t('summary.balanceVs', { sign: sign(figures[2]) })];
    }
    if (nothingPlanned && view !== 'real') notes = notes.map(() => t('summary.setValues'));
    const tones = [view === 'diff' ? ofSign(figures[0]) : own(figures[0], 'income'), view === 'diff' ? ofSign(figures[1]) : own(figures[1], 'expense'), ofSign(figures[2])];

    return wrap(labels.map((label, i) => ({ label, figure: view === 'diff' ? formatVariance(figures[i], locale) : formatEuro(figures[i], locale), note: notes[i], tone: tones[i] })));
}
