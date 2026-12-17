"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { setTourSeen } from "@/lib/domain/tour";

/** A screen's tour was finished or skipped (T127, T137): it does not show again, on any device. */
export async function finishTour(screen: string) {
  if (screen !== "dashboard" && screen !== "transactions") throw new Error("Unknown tour");
  const userId = await requireUser();
  const db = getDb();
  if (!db) return;
  await setTourSeen(db, userId, screen, true);
  revalidatePath("/", "layout"); // the cached page must not bring it back
}

/** The "?" on a screen (T137): that screen's tour shows again, where the person is. */
export async function repeatTour(screen: string) {
  if (screen !== "dashboard" && screen !== "transactions") throw new Error("Unknown tour");
  const userId = await requireUser();
  const db = getDb();
  if (!db) return;
  await setTourSeen(db, userId, screen, false);
  revalidatePath("/", "layout");
}
