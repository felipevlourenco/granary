import { and, eq } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { tourSeen } from "../db/schema";

/** The screens that have a tour (T137). A screen's id is its key in the messages (`tour.<screen>`) and in `tour_seen`. */
export const TOUR_SCREENS = ["dashboard", "transactions", "budget", "analysis", "cards", "investments", "setup", "settings"] as const;
export type TourScreen = (typeof TOUR_SCREENS)[number];

export const isTourScreen = (value: unknown): value is TourScreen => TOUR_SCREENS.includes(value as TourScreen);

/** The screens whose tour this person has finished or skipped. Stored per person, so it follows them to any device. */
export async function getToursSeen(db: Db, userId: UserId): Promise<Set<string>> {
  const rows = await db.select({ screen: tourSeen.screen }).from(tourSeen).where(eq(tourSeen.userId, userId));
  return new Set(rows.map((r) => r.screen));
}

/** Finishing or skipping marks a screen's tour seen; repeating it marks it not seen. Only the person's own rows. */
export async function setTourSeen(db: Db, userId: UserId, screen: TourScreen, seen: boolean): Promise<void> {
  if (seen) await db.insert(tourSeen).values({ userId, screen }).onConflictDoNothing();
  else await db.delete(tourSeen).where(and(eq(tourSeen.userId, userId), eq(tourSeen.screen, screen)));
}

/** "Repeat the tour" in Configurações: every screen's tour shows again. */
export async function clearToursSeen(db: Db, userId: UserId): Promise<void> {
  await db.delete(tourSeen).where(eq(tourSeen.userId, userId));
}
