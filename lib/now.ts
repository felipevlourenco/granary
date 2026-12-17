import { eq } from "drizzle-orm";
import { cache } from "react";
import { requireUser } from "./auth";
import { getDb } from "./db/client";
import { authUsers } from "./db/schema";

export const isTimeZone = (timeZone: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
};

/** A Date whose local fields (getFullYear, getMonth, getDate…) read the wall clock of `timeZone` at `at`, which is what the month logic reads. */
export function nowIn(timeZone: string, at = new Date()): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)]),
  );
  return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

export const profileTimeZone = cache(async () => {
  const db = getDb();
  if (!db) return null;
  const [row] = await db.select({ timeZone: authUsers.timeZone }).from(authUsers).where(eq(authUsers.id, await requireUser()));
  return row?.timeZone && isTimeZone(row.timeZone) ? row.timeZone : null;
});

/** Match the profile's calendar, falling back to the device's time zone. */
export async function appNow(): Promise<Date> {
  const timeZone = await profileTimeZone();
  return timeZone ? nowIn(timeZone) : new Date();
}
