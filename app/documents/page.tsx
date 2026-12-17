import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Card } from "tintora";
import { DocumentsFilters } from "@/components/documents-filters";
import { DocumentsPager, DocumentsTable } from "@/components/documents-table";
import { QueryTabs } from "@/components/month-selector";
import { PageShell } from "@/components/page-shell";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { getLastUpdated } from "@/lib/domain/balances";
import { documentLimits, documentsEnabled } from "@/lib/domain/documents";
import { getInvoiceCategories, getInvoiceOverview, OVERVIEW_STATUSES, OVERVIEW_TABS, type OverviewStatus, type OverviewTab } from "@/lib/domain/invoice-overview";
import { localIsoDate } from "@/lib/domain/invoices";
import { formatEuro } from "@/lib/format";
import { currentLocale } from "@/lib/locale";
import { appNow } from "@/lib/now";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("documents.overview"))("metaTitle") };
}

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");
const whole = (value: string) => (/^\d{1,9}$/.test(value) ? Number(value) : undefined);

// Filters and page numbers are in the URL. Totals cover all matching documents in the active profile.
export default async function DocumentsPage({ searchParams }: PageProps<"/documents">) {
  await connection();
  const db = getDb();
  if (!db || !documentsEnabled()) notFound();
  const userId = await requireUser();
  const sp = await searchParams;
  const tab: OverviewTab = (OVERVIEW_TABS as readonly string[]).includes(one(sp.tab)) ? (one(sp.tab) as OverviewTab) : "upcoming";
  const status = (OVERVIEW_STATUSES as readonly string[]).includes(one(sp.status)) ? (one(sp.status) as OverviewStatus) : undefined;
  const values = { q: one(sp.q).slice(0, 120), status: status ?? "", category: String(whole(one(sp.category)) ?? ""), month: one(sp.month), from: one(sp.from), to: one(sp.to) };
  const today = localIsoDate(await appNow());
  const t = await getTranslations("documents.overview");
  const locale = await currentLocale();

  const [overview, categories, lastUpdated] = await Promise.all([
    getInvoiceOverview(db, userId, today, {
      tab, q: values.q, status, categoryId: whole(values.category), month: values.month || undefined, dueFrom: values.from || undefined, dueTo: values.to || undefined, page: whole(one(sp.page)),
    }),
    getInvoiceCategories(db, userId),
    getLastUpdated(db, userId),
  ]);
  const keep = Object.fromEntries(Object.entries({ q: values.q, category: values.category, month: values.month, from: values.from, to: values.to }).filter(([, v]) => v));
  const searching = Object.values(values).some(Boolean);
  const invoiceParam = whole(one(sp.invoice));

  return (
    <PageShell section="documents" lastUpdated={lastUpdated}>
      <Card as="section" className="section-card documents" aria-labelledby="documents-title">
        <header className="section-card__header">
          <h2 id="documents-title" className="section-card__title">{t("title")}</h2>
        </header>
        <QueryTabs
          name="tab"
          label={t("tabs")}
          value={tab === "upcoming" ? "" : tab}
          keep={keep}
          options={[
            { value: "", label: t("upcoming") },
            { value: "overdue", label: t("overdue") },
            { value: "paid", label: t("paid") },
            { value: "all", label: t("all") },
          ]}
        />
        <DocumentsFilters tab={tab} values={values} categories={categories} />
        <p className="documents-summary" role="status">
          {t("summary", { count: overview.total })}
          {tab !== "paid" && tab !== "all" && overview.total > 0 ? ` · ${t("toPay", { amount: formatEuro(overview.outstandingCents, locale) })}` : ""}
        </p>
        <DocumentsTable
          rows={overview.rows}
          categories={categories}
          maxBytes={documentLimits().maxFileBytes}
          openId={invoiceParam}
          empty={searching ? t("emptySearch") : t(`empty.${tab}`)}
        />
        <DocumentsPager page={overview.page} pageCount={overview.pageCount} />
      </Card>
    </PageShell>
  );
}
