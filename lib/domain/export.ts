import { and, asc, eq } from "drizzle-orm";
import type { Locale } from "@/i18n/locales";
import { amount, type Cell, raw } from "../csv";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { accounts, budgetEntries, categories, categoryGroups, investmentValues, paymentMethods, transactions } from "../db/schema";
import { ownedBy } from "./scope";

/** The files of Configurações' "Your data", all years, one table each (T115). */
export const EXPORTS = ["entries", "budget", "investments", "accounts", "categories", "methods"] as const;
export type ExportKind = (typeof EXPORTS)[number];
export const isExportKind = (value: unknown): value is ExportKind => EXPORTS.includes(value as ExportKind);

/** Column keys (their names are in the messages, `export.columns`) and the rows under them. */
export interface ExportTable {
  columns: string[];
  rows: Cell[][];
}

const yesNo = (flag: boolean, locale: Locale) => (locale === "en" ? (flag ? "yes" : "no") : flag ? "sim" : "não");
const archived = (at: Date | null, locale: Locale) => yesNo(at !== null, locale);

/** One person's rows of one kind, as cells; nobody else's are read. */
export async function getExport(db: Db, userId: UserId, kind: ExportKind, locale: Locale): Promise<ExportTable> {
  switch (kind) {
    case "entries":
      return entries(db, userId, locale);
    case "budget":
      return budget(db, userId, locale);
    case "investments":
      return investments(db, userId, locale);
    case "accounts":
      return accountsTable(db, userId, locale);
    case "categories":
      return categoriesTable(db, userId, locale);
    case "methods":
      return methods(db, userId, locale);
  }
}

async function entries(db: Db, userId: UserId, locale: Locale): Promise<ExportTable> {
  const [rows, accountRows, methodRows] = await Promise.all([
    db
      .select({
        id: transactions.id,
        date: transactions.date,
        description: transactions.description,
        group: categoryGroups.name,
        category: categories.name,
        method: transactions.paymentMethodCode,
        cents: transactions.amountCents,
        installments: transactions.installments,
        fromAccountId: transactions.fromAccountId,
        toAccountId: transactions.toAccountId,
      })
      .from(transactions)
      .innerJoin(categories, eq(transactions.categoryId, categories.id))
      .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
      .where(ownedBy(transactions.userId, userId))
      .orderBy(asc(transactions.date), asc(transactions.displayOrder), asc(transactions.id)),
    db.select({ id: accounts.id, name: accounts.name, currency: accounts.currency }).from(accounts).where(ownedBy(accounts.userId, userId)),
    db.select({ code: paymentMethods.code, name: paymentMethods.name, from: paymentMethods.fromAccountId, to: paymentMethods.toAccountId }).from(paymentMethods).where(ownedBy(paymentMethods.userId, userId)),
  ]);
  const account = new Map(accountRows.map((a) => [a.id, a]));
  const method = new Map(methodRows.map((m) => [m.code, m]));
  return {
    columns: ["date", "description", "category", "method", "account", "amount", "currency", "installments"],
    rows: rows.map((r) => {
      const m = method.get(r.method);
      // A Transferência names its two accounts; any other launch belongs to the account its method moves.
      const from = account.get(r.fromAccountId ?? m?.from ?? m?.to ?? -1);
      const to = r.toAccountId === null ? undefined : account.get(r.toAccountId);
      return [raw(r.date), r.description, `${r.group} / ${r.category}`, m?.name ?? r.method, to ? `${from?.name} → ${to.name}` : (from?.name ?? null), amount(r.cents, locale), from?.currency ?? null, raw(r.installments)];
    }),
  };
}

async function budget(db: Db, userId: UserId, locale: Locale): Promise<ExportTable> {
  const rows = await db
    .select({ year: budgetEntries.year, month: budgetEntries.month, group: categoryGroups.name, category: categories.name, cents: budgetEntries.amountCents, note: budgetEntries.note })
    .from(budgetEntries)
    .innerJoin(categories, eq(budgetEntries.categoryId, categories.id))
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .where(ownedBy(budgetEntries.userId, userId))
    .orderBy(asc(budgetEntries.year), asc(budgetEntries.month), asc(categoryGroups.sortOrder), asc(categories.sortOrder));
  return {
    columns: ["year", "month", "category", "planned", "note"],
    rows: rows.map((r) => [raw(r.year), raw(r.month), `${r.group} / ${r.category}`, amount(r.cents, locale), r.note]),
  };
}

async function investments(db: Db, userId: UserId, locale: Locale): Promise<ExportTable> {
  const rows = await db
    .select({ asset: accounts.name, currency: accounts.currency, archivedAt: accounts.archivedAt, year: investmentValues.year, month: investmentValues.month, cents: investmentValues.balanceCents })
    .from(investmentValues)
    .innerJoin(accounts, eq(investmentValues.accountId, accounts.id))
    .where(ownedBy(accounts.userId, userId))
    .orderBy(asc(accounts.sortOrder), asc(accounts.id), asc(investmentValues.year), asc(investmentValues.month));
  return {
    columns: ["asset", "year", "month", "balance", "currency", "archived"],
    rows: rows.map((r) => [r.asset, raw(r.year), raw(r.month), amount(r.cents, locale), r.currency, archived(r.archivedAt, locale)]),
  };
}

async function accountsTable(db: Db, userId: UserId, locale: Locale): Promise<ExportTable> {
  const rows = await db.select().from(accounts).where(ownedBy(accounts.userId, userId)).orderBy(asc(accounts.sortOrder), asc(accounts.id));
  return {
    columns: ["name", "type", "currency", "openingBalance", "openingDate", "trackingOnly", "expectedRate", "website", "archived"],
    rows: rows.map((a) => [a.name, a.type, a.currency, amount(a.openingBalanceCents, locale), raw(a.openingDate), yesNo(a.trackingOnly, locale), a.expectedRate === null ? null : raw(locale === "en" ? a.expectedRate : a.expectedRate.replace(".", ",")), a.bankSite, archived(a.archivedAt, locale)]),
  };
}

async function categoriesTable(db: Db, userId: UserId, locale: Locale): Promise<ExportTable> {
  const rows = await db
    .select({ group: categoryGroups.name, code: categories.code, name: categories.name, kind: categories.kind, archivedAt: categories.archivedAt })
    .from(categories)
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .where(ownedBy(categories.userId, userId))
    .orderBy(asc(categoryGroups.sortOrder), asc(categories.sortOrder));
  return { columns: ["group", "code", "name", "kind", "archived"], rows: rows.map((c) => [c.group, c.code, c.name, c.kind, archived(c.archivedAt, locale)]) };
}

async function methods(db: Db, userId: UserId, locale: Locale): Promise<ExportTable> {
  const [rows, accountRows] = await Promise.all([
    db.select().from(paymentMethods).where(ownedBy(paymentMethods.userId, userId)).orderBy(asc(paymentMethods.code)),
    db.select({ id: accounts.id, name: accounts.name }).from(accounts).where(and(ownedBy(accounts.userId, userId))),
  ]);
  const name = new Map(accountRows.map((a) => [a.id, a.name]));
  return {
    columns: ["code", "name", "kind", "from", "to", "archived"],
    rows: rows.map((m) => [m.code, m.name, m.kind, m.fromAccountId === null ? null : (name.get(m.fromAccountId) ?? null), m.toAccountId === null ? null : (name.get(m.toAccountId) ?? null), archived(m.archivedAt, locale)]),
  };
}
