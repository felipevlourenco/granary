import { useLocale } from "next-intl";
import { Tag } from "tintora";
import type { Locale } from "@/i18n/locales";
import { formatVariance } from "@/lib/format";
import { OverBudgetTag } from "./over-budget-tag";

/** Planned minus spent: "+" is left over, "-" went over. The sign is written, so colour never carries it alone. */
export function DiffTag({ cents }: { cents: number }) {
  const label = formatVariance(cents, useLocale() as Locale);
  return cents < 0 ? (
    <OverBudgetTag>{label}</OverBudgetTag>
  ) : (
    <Tag variant="success" size="large">
      {label}
    </Tag>
  );
}
