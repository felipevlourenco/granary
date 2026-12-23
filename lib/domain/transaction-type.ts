import { TRANSFER_METHOD } from "../schemas/payment-method.schema";
import type { CategoryOption, MethodOption, TransactionRow } from "./transactions";

// The switch of Novo lançamento (TX-V13): Despesa, Receita or Transferência. Screen state only: nothing of it is saved,
// the server still judges the category and the method. No database here: the form runs it in the browser.

/** The three types, in the order the switch draws them; each is the kind of category it offers. */
export const TRANSACTION_TYPES = ["expense", "income", "transfer"] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export const parseTransactionType = (param: string | string[] | undefined): TransactionType | undefined =>
  TRANSACTION_TYPES.find((type) => type === param);

/** Counts for the transaction list's type filters. */
export function countByType(rows: Pick<TransactionRow, "kind">[]): Record<TransactionType, number> {
  const counts = { income: 0, expense: 0, transfer: 0 };
  for (const { kind } of rows) counts[kind]++;
  return counts;
}

/** The categories a type offers: its own kind, never an archived one. `null` (a payment's form has no switch): all but archived. */
export function categoriesFor<C extends { kind: CategoryOption["kind"]; archived: boolean }>(type: TransactionType | null, categories: C[]): C[] {
  return categories.filter((c) => !c.archived && (type === null || c.kind === type));
}

/** What a picker lists: never an archived category, nor one only the app writes (the server refuses it). `keep`: the value already there. */
export function pickableCategories(categories: CategoryOption[], keep?: string | null): CategoryOption[] {
  return categories.filter((c) => c.value === keep || (!c.archived && !c.appOnly));
}

/**
 * The methods a type offers. TR (the Transferência) only under Transferência, and only with accounts to move between;
 * Despesa and Receita keep every other method, transfer-kind ones included (IV with an expense category saves today);
 * Transferência lists the transfer-kind ones. `null`: as before the switch, everything but archived methods and TR without accounts.
 */
export function methodsFor(type: TransactionType | null, methods: MethodOption[], hasAccounts: boolean): MethodOption[] {
  return methods.filter((m) => {
    if (m.retired) return false;
    if (m.value === TRANSFER_METHOD) return hasAccounts && (type === null || type === "transfer");
    return type !== "transfer" || m.kind === "transfer";
  });
}

/**
 * What the form keeps when the switch moves to `next`: the category and the method that still fit, none otherwise.
 * Transferência opens on TR when there are accounts and no transfer method was picked already.
 */
export function pickedAfterSwitch(
  next: TransactionType,
  picked: { category: string | null; method: string | null },
  categories: CategoryOption[],
  methods: MethodOption[],
  hasAccounts: boolean,
): { category: string | null; method: string | null } {
  const category = categoriesFor(next, pickableCategories(categories)).some((c) => c.value === picked.category) ? picked.category : null;
  const method = methodsFor(next, methods, hasAccounts).some((m) => m.value === picked.method) ? picked.method : null;
  return { category, method: method ?? (next === "transfer" && hasAccounts ? TRANSFER_METHOD : null) };
}
