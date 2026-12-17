// T191: when an invoice reminds. Pure calendar arithmetic on "YYYY-MM-DD" text (a due date is a calendar date, read in the person's
// time zone), so a daylight-saving change can never move a reminder: only the local date decides.

/** Days before the due date a reminder may come: 7, 3 and 1 before, the due day itself (0), and one day late (-1). */
export const REMINDER_OFFSETS = [7, 3, 1, 0, -1] as const;
/** What a new invoice with a due date asks for: a week before and the day before. No spam by default. */
export const DEFAULT_REMINDER_OFFSETS: number[] = [7, 1];

const DAY = 86_400_000;
const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

export const addDays = (iso: string, days: number) => new Date(utc(iso) + days * DAY).toISOString().slice(0, 10);
/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY);

/** The offsets as stored: only the allowed ones, once each, the earliest reminder first. */
export const normalizeOffsets = (offsets: readonly number[]) => REMINDER_OFFSETS.filter((o) => offsets.includes(o));

/**
 * The most recent day a reminder has come due: the latest of dueDate − offset that is not after `today`, or null when none has yet.
 * Only the latest counts, so a person away for a week sees one reminder, never a pile of stale ones.
 */
export function latestOccurrence(dueDate: string, offsets: readonly number[], today: string): string | null {
  const days = offsets.map((offset) => addDays(dueDate, -offset)).filter((day) => day <= today).sort();
  return days.at(-1) ?? null;
}
