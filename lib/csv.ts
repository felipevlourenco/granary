import Papa from "papaparse";
import type { Locale } from "@/i18n/locales";

/** A cell: text (neutralised, so a spreadsheet never runs it), `raw` (a number or date as it is), or empty. */
export type Cell = string | { raw: string } | null;

export const raw = (value: string | number): Cell => ({ raw: String(value) });

/** An amount in cents as the language writes it: pt-BR "1.234,56" (the decimal comma needs the `;` separator), en "1234.56". */
export function amount(cents: number, locale: Locale): Cell {
  if (locale === "en") return raw((cents / 100).toFixed(2));
  return raw(new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100));
}

/** Text a spreadsheet would read as a formula (it starts with = + - @, a tab or a return) gets a leading apostrophe. */
export const neutralise = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

/** UTF-8 with a BOM (Excel needs it to read accents), `;` for pt-BR and `,` for en, CRLF lines. */
export function toCsv(columns: string[], rows: Cell[][], locale: Locale): string {
  const cell = (value: Cell) => (value === null ? "" : typeof value === "string" ? neutralise(value) : value.raw);
  const body = Papa.unparse({ fields: columns.map(neutralise), data: rows.map((row) => row.map(cell)) }, { delimiter: locale === "en" ? "," : ";", newline: "\r\n" });
  return `﻿${body}\r\n`;
}
