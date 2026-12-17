export const LOCALES = ["pt-BR", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "pt-BR";

export const isLocale = (value: unknown): value is Locale => LOCALES.includes(value as Locale);

/** A language's own name: never translated, so a person can find theirs whatever the app says. */
export const LOCALE_NAMES: Record<Locale, string> = { "pt-BR": "Português", en: "English" };

/**
 * The first supported language in an Accept-Language header ("en-GB,en;q=0.9" → "en", "pt-PT" → "pt-BR"),
 * else Português. The header lists languages by preference, so the first match wins.
 */
export function pickLocale(acceptLanguage: string | null | undefined): Locale {
  for (const part of (acceptLanguage ?? "").split(",")) {
    const tag = part.split(";")[0].trim().toLowerCase();
    if (tag.startsWith("pt")) return "pt-BR";
    if (tag.startsWith("en")) return "en";
  }
  return DEFAULT_LOCALE;
}
