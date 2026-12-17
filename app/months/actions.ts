"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { setMonthClosed } from "@/lib/domain/closed-months";
import { appNow } from "@/lib/now";

export async function changeMonthClosure(year: number, month: number, closed: boolean) {
  const userId = await requireUser();
  const db = getDb();
  if (!db) throw new Error("No database: run pnpm db:import");
  if (typeof closed !== "boolean" || !(await setMonthClosed(db, userId, { year, month }, closed, await appNow()))) {
    return { ok: false, message: (await getTranslations("monthClose"))("unavailable") };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
