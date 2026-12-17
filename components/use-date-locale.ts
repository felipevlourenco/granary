import { useLocale } from "next-intl";

/** The locale tag Tintora's DateInput formats and words itself in: day first in both languages, as the app shows dates. */
export function useDateLocale() {
  return useLocale() === "pt-BR" ? "pt-BR" : "en-GB";
}
