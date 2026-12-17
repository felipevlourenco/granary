"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, DateInput, Select, TextField } from "tintora";
import { OVERVIEW_STATUSES, type OverviewTab } from "@/lib/domain/invoice-overview";
import type { CategoryChoice } from "./planned-invoices";
import { useDateLocale } from "./use-date-locale";
import "./documents-filters.scss";

interface Props {
  tab: OverviewTab;
  values: { q: string; status: string; category: string; month: string; from: string; to: string };
  categories: CategoryChoice[];
}

/**
 * T192: search and filters as a plain GET form: it works without a script, the address holds the result (so it survives a reload and
 * can be shared with oneself), and a new search always starts on page 1. The status filter is only for All documents: the other tabs
 * are statuses already.
 */
export function DocumentsFilters({ tab, values, categories }: Props) {
  const t = useTranslations("documents.overview");
  const planned = useTranslations("documents.planned");
  const pathname = usePathname();
  const dateLocale = useDateLocale();
  const any = Object.values(values).some(Boolean);
  return (
    <form method="get" action={pathname} role="search" className="documents-filters" aria-label={t("filters")}>
      {tab !== "upcoming" && <input type="hidden" name="tab" value={tab} />}
      <TextField className="documents-filters__q" type="search" name="q" label={t("search")} placeholder={t("searchHint")} defaultValue={values.q} maxLength={120} autoComplete="off" />
      <Select
        name="category"
        aria-label={t("category")}
        placeholder={t("category")}
        defaultValue={values.category}
        options={[{ value: "", label: t("anyCategory") }, ...categories.map((c) => ({ value: String(c.id), label: c.label }))]}
      />
      {tab === "all" && (
        <Select
          name="status"
          aria-label={t("status")}
          placeholder={t("status")}
          defaultValue={values.status}
          options={[{ value: "", label: t("anyStatus") }, ...OVERVIEW_STATUSES.map((s) => ({ value: s, label: planned(`status.${s}`) }))]}
        />
      )}
      <TextField type="month" name="month" label={t("budgetMonth")} defaultValue={values.month} />
      <DateInput name="from" label={t("dueFrom")} locale={dateLocale} clearable defaultValue={values.from || null} />
      <DateInput name="to" label={t("dueTo")} locale={dateLocale} clearable defaultValue={values.to || null} />
      <div className="documents-filters__buttons">
        <Button type="submit" variant="secondary" size="small">{t("apply")}</Button>
        {any && <Button as={Link} href={tab === "upcoming" ? pathname : `${pathname}?tab=${tab}`} variant="ghost" size="small">{t("clear")}</Button>}
      </div>
    </form>
  );
}
