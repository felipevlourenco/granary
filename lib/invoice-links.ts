import { MONTH_KEYS } from "./domain/reference-month";

/** Where an invoice is worked on: its budget cell's invoices when it is planned in one, else the overview opened on it (T191, T192). */
export function invoiceHref({ cell, invoiceId }: { cell: { categoryId: number; year: number; month: number } | null; invoiceId: number }): string {
  return cell ? `/budget?year=${cell.year}&month=${MONTH_KEYS[cell.month - 1]}&invoices=${cell.categoryId}` : `/documents?tab=all&invoice=${invoiceId}`;
}
