import { useLocale, useTranslations } from "next-intl";
import { Alert } from "tintora";
import type { Locale } from "@/i18n/locales";
import type { MonthKey } from "@/lib/domain/reference-month";
import { monthInText } from "@/lib/format";

/** Replaces a month card's table when the month has no transactions yet. */
export function MonthEmptyAlert({ month }: { month: MonthKey }) {
  const t = useTranslations("months");
  const locale = useLocale() as Locale;
  return <Alert status="info">{t("empty", { month: monthInText(month, locale) })}</Alert>;
}
