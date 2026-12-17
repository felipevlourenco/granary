"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { authUsers } from "@/lib/db/schema";
import { isTimeZone } from "@/lib/now";
import { isLocale } from "@/i18n/locales";
import { clearToursSeen } from "@/lib/domain/tour";

/** Saves the person's language (T96). The caller refreshes the page, which reads it again. */
export async function setLanguage(language: string) {
  const userId = await requireUser();
  if (!isLocale(language)) throw new Error("Unsupported language");
  const db = getDb();
  if (!db) throw new Error("The local profile is unavailable");
  await db.update(authUsers).set({ language }).where(eq(authUsers.id, userId));
}

/** "Repeat the tour" in Configurações (T127, T137): every screen's tour shows again, starting on Painel. */
export async function repeatAllTours() {
  const userId = await requireUser();
  const db = getDb();
  if (!db) return;
  await clearToursSeen(db, userId);
  revalidatePath("/", "layout");
  redirect("/");
}

export async function setTimeZone(value: string) {
  if (typeof value !== "string" || value.length > 100) return false;
  const timeZone = value.trim() || null;
  if (timeZone && !isTimeZone(timeZone)) return false;
  const db = getDb();
  if (!db) return false;
  await db.update(authUsers).set({ timeZone }).where(eq(authUsers.id, await requireUser()));
  revalidatePath("/", "layout");
  return true;
}
