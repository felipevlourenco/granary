"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { setInvestmentValue } from "@/lib/domain/investment-totals";
import type { Outcome } from "@/lib/domain/refusal";
import { parseAmountCents } from "@/lib/schemas/transaction.schema";

export type InvestmentState = { ok: true } | { ok: false; error: string };

const id = z.number().int().positive();
const month = z.object({ id, year: z.number().int().min(2000).max(2100), month: z.number().int().min(1).max(12), text: z.string().max(40) });

function db() {
  const db = getDb();
  if (!db) throw new Error("The local profile is unavailable");
  return db;
}

async function say(key: string): Promise<InvestmentState> {
  return { ok: false, error: (await getTranslations("investments"))(key) };
}

async function done(result: Outcome): Promise<InvestmentState> {
  if (!result.ok) return say(result.error);
  revalidatePath("/", "layout"); // Painel's card follows
  return { ok: true };
}

/** A cell, or "Update value", as typed: empty removes the month's value. Only an investment account of the person's. */
export async function saveBalance(accountId: number, year: number, monthNumber: number, text: string): Promise<InvestmentState> {
  const userId = await requireUser();
  const parsed = month.safeParse({ id: accountId, year, month: monthNumber, text });
  if (!parsed.success) return say("notFound");
  const empty = parsed.data.text.trim() === "";
  const cents = empty ? null : parseAmountCents(parsed.data.text);
  if (!empty && cents === null) return say("amount"); // too large counts as not an amount (MAX_CENTS)
  return done(await setInvestmentValue(db(), userId, accountId, year, monthNumber, cents));
}
