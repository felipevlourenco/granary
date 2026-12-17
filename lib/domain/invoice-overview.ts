import { and, asc, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { categories, categoryGroups, documents, invoiceTransactions, invoices } from "../db/schema";
import { getInvoiceDetails, type CellInvoice } from "./planned-invoices";
import { addDays } from "./reminder-dates";
import { ownedBy } from "./scope";

// T192: every invoice and receipt in one list, and what is coming due. Filtering, paging and the totals are done by the database over
// the whole set (never over a page), with the same rules as invoiceState (invoices.ts): what is still owed is the expected amount less
// what is allocated, nothing for a cancelled, settled or receipt row; overdue is a due date before the person's local date.

export const OVERVIEW_TABS = ["upcoming", "overdue", "paid", "all"] as const;
export type OverviewTab = (typeof OVERVIEW_TABS)[number];
export const OVERVIEW_STATUSES = ["unpaid", "partial", "paid", "settled", "cancelled", "receipt"] as const;
export type OverviewStatus = (typeof OVERVIEW_STATUSES)[number];
export const PAGE_SIZE = 25;
/** The dashboard looks this many days ahead (overdue is always in). */
export const UPCOMING_DAYS = 30;

export interface OverviewFilter {
  tab: OverviewTab;
  /** Title, reference or a PDF's file name. */
  q?: string;
  status?: OverviewStatus;
  categoryId?: number;
  /** The budget month the invoice is planned in, "YYYY-MM". */
  month?: string;
  dueFrom?: string;
  dueTo?: string;
  page?: number;
}

const allocated = sql`coalesce((select sum(${invoiceTransactions.allocatedCents}) from ${invoiceTransactions} where ${invoiceTransactions.invoiceId} = ${invoices.id} and ${invoiceTransactions.userId} = ${invoices.userId}), 0)`;
const live = sql`${invoices.kind} = 'invoice' AND ${invoices.cancelledAt} IS NULL AND ${invoices.settledAt} IS NULL`;
/** Still owed: the expected amount less what is allocated, for an invoice that is neither cancelled nor settled. */
const outstanding = sql`(case when ${live} then greatest(coalesce(${invoices.expectedCents}, 0) - ${allocated}, 0) else 0 end)`;
const open = sql`(${live} AND ${outstanding} > 0)`;

const STATUS: Record<OverviewStatus, SQL> = {
  cancelled: sql`${invoices.cancelledAt} IS NOT NULL`,
  receipt: sql`${invoices.kind} = 'receipt' AND ${invoices.cancelledAt} IS NULL`,
  settled: sql`${invoices.kind} = 'invoice' AND ${invoices.cancelledAt} IS NULL AND ${invoices.settledAt} IS NOT NULL`,
  paid: sql`(${live} AND ${outstanding} = 0)`,
  partial: sql`(${open} AND ${allocated} > 0)`,
  unpaid: sql`(${open} AND ${allocated} = 0)`,
};

const iso = /^\d{4}-\d{2}-\d{2}$/;
const escape = (text: string) => text.replace(/[\\%_]/g, "\\$&");

function tabWhere(tab: OverviewTab, today: string): SQL | undefined {
  switch (tab) {
    case "upcoming": return sql`(${open} AND (${invoices.dueDate} IS NULL OR ${invoices.dueDate} >= ${today}))`;
    case "overdue": return sql`(${open} AND ${invoices.dueDate} < ${today})`;
    case "paid": return sql`(${live} AND ${outstanding} = 0) OR (${invoices.kind} = 'invoice' AND ${invoices.cancelledAt} IS NULL AND ${invoices.settledAt} IS NOT NULL)`;
    default: return undefined;
  }
}

function where(userId: UserId, f: OverviewFilter, today: string): SQL {
  const text = (f.q ?? "").trim().slice(0, 120);
  const like = `%${escape(text)}%`;
  const month = f.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(f.month) ? f.month : undefined;
  const parts = [
    ownedBy(invoices.userId, userId),
    tabWhere(f.tab, today),
    f.tab === "all" && f.status ? STATUS[f.status] : undefined,
    text ? sql`(${invoices.title} ILIKE ${like} OR ${invoices.reference} ILIKE ${like} OR EXISTS (select 1 from ${documents} where ${documents.invoiceId} = ${invoices.id} and ${documents.userId} = ${invoices.userId} and ${documents.state} = 'ready' and ${documents.filename} ILIKE ${like}))` : undefined,
    f.categoryId ? eq(invoices.categoryId, f.categoryId) : undefined,
    month ? sql`(${invoices.year} = ${Number(month.slice(0, 4))} AND ${invoices.month} = ${Number(month.slice(5))})` : undefined,
    f.dueFrom && iso.test(f.dueFrom) ? sql`${invoices.dueDate} >= ${f.dueFrom}` : undefined,
    f.dueTo && iso.test(f.dueTo) ? sql`${invoices.dueDate} <= ${f.dueTo}` : undefined,
  ];
  // each tab's own condition may contain an OR: it is parenthesised as one term
  return and(...parts.map((p) => (p ? sql`(${p})` : undefined)))!;
}

export interface OverviewRow extends CellInvoice {
  /** "Group › Category", or null when the invoice is not planned in a cell. */
  category: string | null;
}

export interface Overview {
  rows: OverviewRow[];
  total: number;
  page: number;
  pageCount: number;
  /** Still owed over the whole filtered set, not just this page. */
  outstandingCents: number;
}

/** One page of the list, in the tab's order: what is due first for the open tabs, the newest due date first for Paid and All. */
export async function getInvoiceOverview(db: Db, userId: UserId, today: string, filter: OverviewFilter): Promise<Overview> {
  const condition = where(userId, filter, today);
  const [{ total, owed }] = await db.select({ total: sql<number>`count(*)::int`, owed: sql<number>`coalesce(sum(${outstanding}), 0)::bigint` }).from(invoices).where(condition);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(filter.page ?? 1) || 1), pageCount);
  const earliestFirst = filter.tab === "upcoming" || filter.tab === "overdue";
  const found = await db.select({ id: invoices.id }).from(invoices).where(condition)
    .orderBy(...(earliestFirst ? [sql`${invoices.dueDate} asc nulls last`, asc(invoices.id)] : [sql`${invoices.dueDate} desc nulls last`, desc(invoices.id)]))
    .limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE);
  const ids = found.map((r) => r.id);
  const [details, labels] = await Promise.all([
    getInvoiceDetails(db, userId, ids, today),
    ids.length
      ? db.select({ id: invoices.id, group: categoryGroups.name, name: categories.name }).from(invoices)
          .innerJoin(categories, and(eq(categories.id, invoices.categoryId), eq(categories.userId, invoices.userId)))
          .innerJoin(categoryGroups, eq(categoryGroups.id, categories.groupId))
          .where(and(ownedBy(invoices.userId, userId), inArray(invoices.id, ids)))
      : [],
  ]);
  const byId = new Map(details.map((d) => [d.id, d]));
  const label = new Map(labels.map((l) => [l.id, `${l.group} › ${l.name}`]));
  const rows = ids.flatMap((id) => (byId.has(id) ? [{ ...byId.get(id)!, category: label.get(id) ?? null }] : []));
  return { rows, total, page, pageCount, outstandingCents: Number(owed) };
}

export interface UpcomingPayments {
  /** Overdue plus due within the next 30 days; undated invoices are not in it. */
  count: number;
  totalCents: number;
  overdueCount: number;
  overdueCents: number;
  /** The earliest due date among them (an overdue one when there is one). */
  earliestDue: string | null;
  /** The first few, most urgent first. */
  items: { id: number; title: string; dueDate: string; outstandingCents: number; overdue: boolean; cell: { categoryId: number; year: number; month: number } | null }[];
}

/** For the dashboard: totals over all of them, whatever is listed. Paid, settled, cancelled and undated rows never count. */
export async function getUpcomingPayments(db: Db, userId: UserId, today: string, limit = 3): Promise<UpcomingPayments> {
  const horizon = addDays(today, UPCOMING_DAYS);
  const coming = and(ownedBy(invoices.userId, userId), sql`${open}`, sql`${invoices.dueDate} IS NOT NULL AND ${invoices.dueDate} <= ${horizon}`)!;
  const [totals] = await db.select({
    count: sql<number>`count(*)::int`,
    cents: sql<number>`coalesce(sum(${outstanding}), 0)::bigint`,
    overdueCount: sql<number>`count(*) filter (where ${invoices.dueDate} < ${today})::int`,
    overdueCents: sql<number>`coalesce(sum(${outstanding}) filter (where ${invoices.dueDate} < ${today}), 0)::bigint`,
    earliest: sql<string | null>`min(${invoices.dueDate})`,
  }).from(invoices).where(coming);
  const list = totals.count
    ? await db.select({ id: invoices.id, title: invoices.title, dueDate: invoices.dueDate, cents: sql<number>`${outstanding}::bigint`, categoryId: invoices.categoryId, year: invoices.year, month: invoices.month })
        .from(invoices).where(coming).orderBy(asc(invoices.dueDate), asc(invoices.id)).limit(limit)
    : [];
  return {
    count: totals.count,
    totalCents: Number(totals.cents),
    overdueCount: totals.overdueCount,
    overdueCents: Number(totals.overdueCents),
    earliestDue: totals.earliest,
    items: list.map((r) => ({
      id: r.id, title: r.title, dueDate: r.dueDate!, outstandingCents: Number(r.cents), overdue: r.dueDate! < today,
      cell: r.categoryId === null ? null : { categoryId: r.categoryId, year: r.year!, month: r.month! },
    })),
  };
}

/** The categories an invoice can be planned in: the person's own, active, expense ones, "Group › Category" in the chart of accounts' order. */
export async function getInvoiceCategories(db: Db, userId: UserId): Promise<{ id: number; label: string }[]> {
  const rows = await db.select({ id: categories.id, group: categoryGroups.name, name: categories.name }).from(categories)
    .innerJoin(categoryGroups, eq(categories.groupId, categoryGroups.id))
    .where(and(ownedBy(categories.userId, userId), eq(categories.kind, "expense"), sql`${categories.role} IS NULL AND ${categories.archivedAt} IS NULL`))
    .orderBy(asc(categoryGroups.sortOrder), asc(categories.sortOrder));
  return rows.map((r) => ({ id: r.id, label: `${r.group} › ${r.name}` }));
}
