import { cookies } from "next/headers";

/** The cookie the browser sets with its own time zone (components/time-zone.tsx): "this month" is the person's, not the server's (T181). */
export const TIME_ZONE_COOKIE = "tz";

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

/** Now, on the person's wall clock (UTC until their browser has said its time zone, and outside a request). */
export async function appNow(): Promise<Date> {
  let timeZone = "UTC";
  try {
    const given = (await cookies()).get(TIME_ZONE_COOKIE)?.value;
    if (given && isTimeZone(given)) timeZone = given;
  } catch {
    // no request here (a script, a test): the server's own clock
  }
  return timeZone === "UTC" ? new Date() : nowIn(timeZone);
}
