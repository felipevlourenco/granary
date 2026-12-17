import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { cache } from "react";
import { isLocale, type Locale, pickLocale } from "@/i18n/locales";
import { requireUser } from "./auth";
import { getDb } from "./db/client";
import { authUsers } from "./db/schema";

/** The local profile's choice, or null: none made, no active profile, or the database cannot say. */
async function chosenLocale(): Promise<Locale | null> {
  const db = getDb();
  if (!db) return null;
  try {
    const userId = await requireUser();
    const [row] = await db.select({ language: authUsers.language }).from(authUsers).where(eq(authUsers.id, userId));
    return isLocale(row?.language) ? row.language : null;
  } catch (error) {
    unstable_rethrow(error); // Next's own signals (a dynamic API while prerendering) are not failures
    // The root layout asks: throwing here would skip app/error.tsx. The page's own queries fail and land there.
    console.error(error);
    return null;
  }
}

/**
 * The language of this request: the local profile's choice, else the browser's (Accept-Language),
 * else Português. Read once per request.
 */
export const currentLocale = cache(async (): Promise<Locale> => {
  // Suspend the prerendered shell before it can touch the live PGlite profile.
  const acceptLanguage = (await headers()).get("accept-language");
  return (await chosenLocale()) ?? pickLocale(acceptLanguage);
});
