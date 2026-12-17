'use client';

import type { Locale } from '@/i18n/locales';
import type { Option, TransactionRow } from '@/lib/domain/transactions';
import { formatAmountInput } from '@/lib/format';
import {
    type TransactionField,
    transactionFields,
} from '@/lib/schemas/transaction.schema';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Combobox, DateInput, Spinner, TextField } from 'tintora';
import { useDateLocale } from './use-date-locale';
import './inline-field.scss';

interface Props {
    row: TransactionRow;
    field: TransactionField;
    label: string; // the input's label: hidden on screen, read by assistive tech
    editing: boolean;
    saving: boolean; // shows the new value, faded, with a spinner
    retry?: { value: string; error: string }; // a refused save, reopened with its message
    onEdit: (typed?: string) => void; // typed: the key that opened it, which replaces the value
    onSave: (value: string) => void; // a valid new value: the table saves it
    onDone: () => void;
    cellKey: string; // the grid cursor's address of this cell: "<row>:<field>"
    grid?: { stop: boolean; onFocus: () => void }; // in the grid (wide screens): click selects, keys move
    startWith?: string; // typed on the selected cell: the editor opens with it
    onMove: (move: 'next' | 'prev') => void; // Tab while editing: save and go to the next cell
    options?: Option[]; // a Combobox (category, payment method) instead of a TextField
    children: ReactNode; // the value as the table shows it
}

/** The field's current value, as its input takes it. */
function inputValue(row: TransactionRow, field: TransactionField, locale: Locale): string {
    if (field === 'amount') return formatAmountInput(row.amountCents, locale);
    if (field === 'toAmount') return formatAmountInput(row.toAmountCents ?? 0, locale);
    if (field === 'categoryId' || field === 'installments') return String(row[field]);
    return row[field];
}

/**
 * A table cell's value that turns into its input on click (or Enter): Enter or
 * leaving the field saves it, Escape puts it back. One field per save (T33).
 */
export function InlineField({
    editing,
    saving,
    onEdit,
    label,
    cellKey,
    grid,
    children,
    ...editor
}: Props) {
    const t = useTranslations('transactions');
    const button = useRef<HTMLButtonElement>(null);
    const wasEditing = useRef(false);

    // Closed by Enter or Escape, focus would fall to the page: hand it back to the cell.
    // Closed by clicking elsewhere, focus is already where the click put it.
    useEffect(() => {
        if (
            wasEditing.current &&
            !editing &&
            (document.activeElement === document.body ||
                !document.activeElement)
        ) {
            button.current?.focus();
        }
        wasEditing.current = editing;
    }, [editing]);

    // Editing, the value stays in place but hidden: it keeps the column's width,
    // so nothing shifts, and the editor floats over it.
    return (
        <span
            className="inline-field__cell"
            data-editing={editing || undefined}
        >
            <button
                ref={button}
                type="button"
                className="inline-field"
                data-cell={cellKey}
                data-grid={grid ? '' : undefined}
                tabIndex={grid && !grid.stop ? -1 : undefined}
                onFocus={grid?.onFocus}
                onClick={grid ? undefined : () => onEdit()}
                onDoubleClick={grid ? () => onEdit() : undefined}
                onKeyDown={grid && ((event) => startKey(event, editor.field, onEdit))}
                aria-busy={saving || undefined}
            >
                <span className="visually-hidden">
                    {t('edit', { field: label.toLowerCase() })}{' '}
                </span>
                <span className="inline-field__value">
                    <span className="inline-field__text">{children}</span>
                    {saving && (
                        <span className="inline-field__spinner">
                            <Spinner size="small" color="current" aria-label={t('saving')} />
                        </span>
                    )}
                </span>
            </button>
            {editing && (editor.field === 'date' ? <DateEditor label={label} {...editor} /> : <Editor label={label} {...editor} />)}
        </span>
    );
}

/** On a selected cell: Enter or F2 edits it, a character edits it replacing the value (not a date's). */
function startKey(
    event: React.KeyboardEvent<HTMLButtonElement>,
    field: TransactionField,
    onEdit: (typed?: string) => void,
) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Enter' || event.key === 'F2') {
        event.preventDefault();
        onEdit();
    } else if (event.key.length === 1 && event.key !== ' ' && field !== 'date') {
        event.preventDefault();
        onEdit(event.key);
    }
}

function Editor({
    row,
    field,
    label,
    options,
    retry,
    startWith,
    onMove,
    onSave,
    onDone,
}: Omit<Props, 'editing' | 'saving' | 'onEdit' | 'children' | 'cellKey' | 'grid'>) {
    const t = useTranslations('transactions');
    const errorWords = useTranslations('transactionErrors');
    const initial = inputValue(row, field, useLocale() as Locale);
    const [error, setError] = useState(retry?.error);
    const finished = useRef(false); // Enter, then the blur it causes: act once
    const box = useRef<HTMLDivElement>(null);

    // Opened by typing: the key replaces the value, as in a sheet.
    useEffect(() => {
        const input = box.current?.querySelector('input');
        if (!startWith || retry || !input) return;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, startWith);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }, [startWith, retry]);

    const close = () => {
        finished.current = true;
        onDone();
    };

    // True when it closed (the old value, or a valid new one); an invalid value stays open with its message.
    const save = (value: string) => {
        if (finished.current) return true;
        if (value === initial) return close(), true;
        const check = transactionFields.shape[field].safeParse(value);
        if (!check.success) return setError(errorWords(check.error.issues[0].message)), false;
        // Valid: the cell shows it at once and the table saves it (a refusal reopens it).
        close();
        onSave(value);
        return true;
    };

    const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
        } else if (event.key === 'Enter' && !options) {
            event.preventDefault();
            save(event.currentTarget.value);
        } else if (event.key === 'Tab') {
            // Saves and goes to the next cell (an invalid value stays, with its message).
            event.preventDefault();
            if (options ? (close(), true) : save(event.currentTarget.value)) onMove(event.shiftKey ? 'prev' : 'next');
        }
    };

    return (
        <div
            ref={box}
            className="inline-field__editor"
        >
            {options ? (
                // Picking an option saves it; leaving without picking keeps the old one.
                <Combobox
                    label={label}
                    options={options}
                    defaultValue={retry?.value ?? initial}
                    onValueChange={save}
                    onKeyDown={onKeyDown}
                    onFocus={(event) => event.currentTarget.select()} // typing replaces the current name
                    onBlur={() => !error && close()}
                    emptyLabel={t('nothingFound')}
                    error={error}
                    size="medium"
                    autoFocus
                />
            ) : (
                <TextField
                    label={label}
                    inputMode={field === 'amount' ? 'decimal' : undefined}
                    autoComplete="off"
                    defaultValue={retry?.value ?? initial}
                    onKeyDown={onKeyDown}
                    onBlur={(event) => save(event.currentTarget.value)}
                    onChange={() => setError(undefined)}
                    error={error}
                    size="medium"
                    autoFocus
                />
            )}
        </div>
    );
}

/**
 * A date's editor: Tintora's DateInput, typed or picked from its calendar. The value is kept as the ISO day the input last
 * reported; Enter, Tab or leaving the editor saves it, Escape puts the old one back. Moving focus into the calendar is not leaving.
 */
function DateEditor({
    row,
    label,
    retry,
    onMove,
    onSave,
    onDone,
}: Omit<Props, 'editing' | 'saving' | 'onEdit' | 'children' | 'cellKey' | 'grid' | 'options' | 'startWith'>) {
    const errorWords = useTranslations('transactionErrors');
    const dateLocale = useDateLocale();
    const initial = row.date;
    const [error, setError] = useState(retry?.error);
    const typed = useRef<string | null>(retry?.value ?? initial);
    const finished = useRef(false);
    const box = useRef<HTMLDivElement>(null);

    useEffect(() => box.current?.querySelector('input')?.focus(), []);

    const close = () => {
        finished.current = true;
        onDone();
    };

    // True when it closed; a value the input can't read, or the schema refuses, stays open (an unreadable one with the input's own message).
    const save = () => {
        if (finished.current) return true;
        const value = typed.current;
        if (value === initial) return close(), true;
        if (!value) return false;
        const check = transactionFields.shape.date.safeParse(value);
        if (!check.success) return setError(errorWords(check.error.issues[0].message)), false;
        close();
        onSave(value);
        return true;
    };

    const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!(event.target instanceof HTMLInputElement)) return; // inside the calendar the keys are its own
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
        } else if (event.key === 'Enter') {
            event.preventDefault();
            save();
        } else if (event.key === 'Tab') {
            event.preventDefault();
            if (save()) onMove(event.shiftKey ? 'prev' : 'next');
        }
    };

    return (
        <div
            ref={box}
            className="inline-field__editor"
            onKeyDown={onKeyDown}
            onBlur={(event) => {
                if (event.relatedTarget instanceof Node && box.current?.contains(event.relatedTarget)) return;
                if (box.current?.querySelector('dialog[open], [popover]:popover-open')) return; // the calendar is open: focus is on its way there
                if (!save()) close(); // unreadable: the old date stays
            }}
        >
            <DateInput
                label={label}
                locale={dateLocale}
                defaultValue={retry?.value ?? initial}
                onChange={(value) => {
                    typed.current = value;
                    setError(undefined);
                    // Picked in the calendar (focus is in it, not in the input): that is the answer, so it saves. Typed, it waits for Enter.
                    if (value && document.activeElement !== box.current?.querySelector('input')) save();
                }}
                error={error}
                size="medium"
            />
        </div>
    );
}
