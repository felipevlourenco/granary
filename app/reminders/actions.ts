"use server";

import { requireUser } from "../../lib/auth";
import { getDb } from "../../lib/db/client";
import { getAlerts, markAlertsRead, type Alert } from "../../lib/domain/attention";
import { documentsEnabled } from "../../lib/domain/documents";
import { getReminders, markAllRemindersRead, markReminderRead, type Reminders } from "../../lib/domain/invoice-reminders";
import { localIsoDate } from "../../lib/domain/invoices";
import { appNow } from "../../lib/now";

export type ReminderResult = { enabled: false } | ({ enabled: true; alerts: Alert[] } & Reminders);

/** The person, the database and the current time in their zone, or null without a database. */
async function context() {
  const db = getDb();
  if (!db) return null;
  const userId = await requireUser();
  const now = await appNow();
  return { db, userId, now, today: localIsoDate(now), invoices: documentsEnabled() };
}

async function result(c: NonNullable<Awaited<ReturnType<typeof context>>>): Promise<ReminderResult> {
  const [alerts, reminders] = await Promise.all([
    getAlerts(c.db, c.userId, c.now),
    c.invoices ? getReminders(c.db, c.userId, c.today) : { items: [], unread: 0 },
  ]);
  return { enabled: true, alerts, items: reminders.items, unread: reminders.unread + alerts.filter((a) => !a.read).length };
}

export async function loadReminders(): Promise<ReminderResult> {
  const c = await context();
  return c ? result(c) : { enabled: false };
}

export async function readReminder(invoiceId: number, occurrence: string): Promise<ReminderResult> {
  const c = await context();
  if (!c) return { enabled: false };
  if (c.invoices && Number.isInteger(invoiceId) && typeof occurrence === "string") await markReminderRead(c.db, c.userId, invoiceId, occurrence, c.today);
  return result(c);
}

export async function readAlert(key: string): Promise<ReminderResult> {
  const c = await context();
  if (!c) return { enabled: false };
  if (typeof key === "string") await markAlertsRead(c.db, c.userId, c.now, key);
  return result(c);
}

export async function readAllReminders(): Promise<ReminderResult> {
  const c = await context();
  if (!c) return { enabled: false };
  await Promise.all([markAlertsRead(c.db, c.userId, c.now), c.invoices && markAllRemindersRead(c.db, c.userId, c.today)]);
  return result(c);
}
