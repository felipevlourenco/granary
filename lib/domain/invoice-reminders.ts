import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { invoiceReminderReads, invoices } from "../db/schema";
import { getInvoices } from "./invoices";
import { daysBetween, latestOccurrence } from "./reminder-dates";
import { fail, type Outcome } from "./refusal";
import { ownedBy } from "./scope";

// T191: payment reminders, derived when they are read, the way the dashboard derives a card bill coming due. Nothing is stored for an
// occurrence but the fact that it was read: pay, cancel, settle or move the due date and it goes or moves by itself, and a part
// payment leaves what is still owed in the reminder. Only the latest occurrence of an invoice shows.

export interface Reminder {
  invoiceId: number;
  title: string;
  /** The day this reminder came due; with the invoice it is the key of "read". */
  occurrence: string;
  dueDate: string;
  /** Days to the due date as of today: positive = still to come, 0 = today, negative = late. */
  days: number;
  outstandingCents: number;
  cell: { categoryId: number; year: number; month: number } | null;
  read: boolean;
}

export interface Reminders {
  items: Reminder[];
  unread: number;
}

/** What is owed and has come due to a reminder, unread first and then the most urgent. Four queries whatever the count. */
export async function getReminders(db: Db, userId: UserId, today: string): Promise<Reminders> {
  const asked = await db.select({ id: invoices.id, offsets: invoices.reminderOffsets }).from(invoices).where(
    and(ownedBy(invoices.userId, userId), eq(invoices.kind, "invoice"), sql`${invoices.cancelledAt} IS NULL AND ${invoices.settledAt} IS NULL AND ${invoices.dueDate} IS NOT NULL AND cardinality(${invoices.reminderOffsets}) > 0`),
  );
  if (!asked.length) return { items: [], unread: 0 };
  const offsets = new Map(asked.map((r) => [r.id, r.offsets]));
  const ids = [...offsets.keys()];
  const [views, reads] = await Promise.all([
    getInvoices(db, userId, today, { ids }),
    db.select({ id: invoiceReminderReads.invoiceId, date: invoiceReminderReads.occurrenceDate }).from(invoiceReminderReads)
      .where(and(ownedBy(invoiceReminderReads.userId, userId), inArray(invoiceReminderReads.invoiceId, ids))),
  ]);
  const seen = new Set(reads.map((r) => `${r.id}|${r.date}`));
  const items: Reminder[] = [];
  for (const v of views) {
    if (v.outstandingCents <= 0 || !v.dueDate) continue;
    const occurrence = latestOccurrence(v.dueDate, offsets.get(v.id) ?? [], today);
    if (!occurrence) continue;
    items.push({ invoiceId: v.id, title: v.title, occurrence, dueDate: v.dueDate, days: daysBetween(today, v.dueDate), outstandingCents: v.outstandingCents, cell: v.cell, read: seen.has(`${v.id}|${occurrence}`) });
  }
  items.sort((a, b) => Number(a.read) - Number(b.read) || a.days - b.days || a.invoiceId - b.invoiceId);
  return { items, unread: items.filter((i) => !i.read).length };
}

const day = z.iso.date();

/** Marks one reminder read in this profile. Only an occurrence the person can actually see counts. Idempotent. */
export async function markReminderRead(db: Db, userId: UserId, invoiceId: number, occurrence: string, today: string): Promise<Outcome> {
  if (!day.safeParse(occurrence).success) return fail("invalidDate");
  const { items } = await getReminders(db, userId, today);
  if (!items.some((i) => i.invoiceId === invoiceId && i.occurrence === occurrence)) return fail("reminderGone");
  await db.insert(invoiceReminderReads).values({ userId, invoiceId, occurrenceDate: occurrence }).onConflictDoNothing();
  return { ok: true };
}

export async function markAllRemindersRead(db: Db, userId: UserId, today: string): Promise<Outcome> {
  const { items } = await getReminders(db, userId, today);
  const unread = items.filter((i) => !i.read).map((i) => ({ userId, invoiceId: i.invoiceId, occurrenceDate: i.occurrence }));
  if (unread.length) await db.insert(invoiceReminderReads).values(unread).onConflictDoNothing();
  return { ok: true };
}
