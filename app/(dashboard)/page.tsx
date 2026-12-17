import type { Metadata } from "next";
import { MonthClose } from "@/components/month-close";
import { getClosedMonths, monthHasEnded } from "@/lib/domain/closed-months";
import { getMonthChecklist } from "@/lib/domain/month-checklist";
import { getLocale, getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { cache, type ReactNode } from "react";
import { CategoryList } from "@/components/category-list";
import { BalancesInvestments, DashboardBalances } from "@/components/dashboard-balances";
import { DashboardAnnualChart } from "@/components/dashboard-annual-chart";
import { FirstRun, SetupHelp } from "@/components/empty-card";
import { IncomeSplit } from "@/components/income-split";
import { PageHead } from "@/components/page-head";
import { PageShell } from "@/components/page-shell";
import { MonthHero } from "@/components/month-hero";
import { MonthSelector, QuerySelect } from "@/components/month-selector";
import { SectionError } from "@/components/section-error";
import { UpcomingPayments } from "@/components/upcoming-payments";
import { requireUser, type UserId } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { getAnalysisYear } from "@/lib/domain/analysis";
import { getAnnualSeries, getMonthsWithRealEntries, resultSummary } from "@/lib/domain/annual-series";
import { dashboardAccounts, getAccountBalances, getLastUpdated, getMonthsWithTransactions } from "@/lib/domain/balances";
import { getNextBills } from "@/lib/domain/cards";
import { getExpenseGroupNames } from "@/lib/domain/categories";
import { getCategoryTotals } from "@/lib/domain/category-totals";
import { groupColors } from "@/lib/group-colors";
import { getExchangeRates } from "@/lib/domain/exchange-rates";
import { getToursSeen } from "@/lib/domain/tour";
import { documentsEnabled } from "@/lib/domain/documents";
import { monthSummary } from "@/lib/domain/month-summary";
import { getUpcomingPayments } from "@/lib/domain/invoice-overview";
import { localIsoDate } from "@/lib/domain/invoices";
import { Tour } from "@/components/tour";
import { DASHBOARD_TOUR_STEPS } from "./tour-steps";
import { getInvestmentSummary, hasInvestmentAccounts } from "@/lib/domain/investment-totals";
import { MONTH_KEYS, selectedMonth } from "@/lib/domain/reference-month";
import { getTransactionYears } from "@/lib/domain/transactions";
import { getCategoryVariance } from "@/lib/domain/variance";
import type { Locale } from "@/i18n/locales";
import { monthInText } from "@/lib/format";
import "./dashboard.scss";
import { appNow } from "@/lib/now";

// Runs `load` while rendering, so a failing query lands in the SectionError around it.
async function Load<T>({ load, children }: { load: () => T | Promise<T>; children: (data: T) => ReactNode }) {
  return children(await load());
}

// Both the tables and the charts read the same results within a dashboard render.
const readCategoryTotals = cache(getCategoryTotals);
const readCategoryVariance = cache(getCategoryVariance);
const readGroupColors = cache(async (userId: UserId) => groupColors(await getExpenseGroupNames(getDb()!, userId)));

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("dashboard"))("metaTitle") };
}

// Reads the database on every request (connection()). The loading.tsx next to it is the
// Suspense fallback while it runs. Each section loads its own data inside a SectionError,
// so one failing query shows in its card; app/error.tsx catches the queries every section needs.
export default async function DashboardPage({ searchParams }: PageProps<"/">) {
  await connection();
  const userId = await requireUser();
  const { month: param, year: yearParam } = await searchParams;
  const db = getDb();
  const now = await appNow();
  const lastUpdated = db && (await getLastUpdated(db, userId));
  const documentsOn = documentsEnabled();
  const steps = documentsOn ? DASHBOARD_TOUR_STEPS : DASHBOARD_TOUR_STEPS.filter(({ key }) => key !== "upcoming");
  const tour = db && !(await getToursSeen(db, userId)).has("dashboard") && <Tour screen="dashboard" steps={steps} />; // T127: the first time, on an empty Painel too

  if (!db || !lastUpdated) {
    return (
      <PageShell section="dashboard" mainClassName="page__rows" tour={tour} ownHead>
        <PageHead section="dashboard" />
        {db ? <FirstRun next="transactions" /> : <SetupHelp />}
      </PageShell>
    );
  }

  // The month cards and the chart show the reference month's year (ADR-010), or a past one picked (T112), which opens on
  // its last month with entries. A month with none yet turns both month cards into a notice. Balances stay today's.
  const closures = await getClosedMonths(db, userId);
  const years = [...new Set([...(await getTransactionYears(db, userId)), ...closures.map(({ year }) => year), now.getFullYear()])].sort((a, b) => a - b);
  const year = years.find((y) => String(y) === yearParam) ?? now.getFullYear();
  const [withTransactions, withRealEntries] = await Promise.all([
    getMonthsWithTransactions(db, userId, year),
    getMonthsWithRealEntries(db, userId, year),
  ]);
  const recordedMonths = new Set([...withTransactions, ...withRealEntries]);
  const closedMonths = closures.filter((period) => period.year === year).map((period) => period.month);
  const available = MONTH_KEYS.filter((key, index) => recordedMonths.has(key) || closedMonths.includes(index + 1));
  const month = year < now.getFullYear() ? (available.find((key) => key === param) ?? available.at(-1) ?? "dez") : selectedMonth(param, available, now);
  const hasMonth = recordedMonths.has(month);
  const loadTotals = () => hasMonth ? readCategoryTotals(db, userId, year, month) : null;
  const loadVariance = () => hasMonth ? readCategoryVariance(db, userId, year, month) : null;
  const period = { year, month: MONTH_KEYS.indexOf(month) + 1 };
  const closed = closedMonths.includes(period.month);
  const canClose = monthHasEnded(period, now);
  const checklist = canClose && !closed ? await getMonthChecklist(db, userId, period) : undefined;
  const t = await getTranslations("dashboard");
  const locale = (await getLocale()) as Locale;

  return (
    <PageShell section="dashboard" mainClassName="page__rows" tour={tour} ownHead>
      <PageHead section="dashboard" lastUpdated={lastUpdated} tour>
        <MonthSelector month={month} available={available} closedMonths={closedMonths} keep={{ year: String(year) }} />
        <QuerySelect name="year" label={t("year")} value={String(year)} options={years.map((y) => ({ value: String(y), label: String(y) }))} />
        {(closed || canClose) && <MonthClose key={`${year}-${month}`} {...period} closed={closed} checklist={checklist} />}
      </PageHead>
      <SectionError title={t("hero.spentIn", { month: monthInText(month, locale) })}>
        <Load load={() => hasMonth ? getAnalysisYear(db, userId, year) : null}>
          {(data) => <MonthHero summary={data && monthSummary(data.lines, data.income, year, period.month - 1, now)} month={month} today={now.getDate()} />}
        </Load>
      </SectionError>
      {/* DOM order is the visual order, also in one column. */}
      <div className="dashboard-row">
        <SectionError title={t("byCategory")}>
          <Load load={async () => ({ variance: await loadVariance(), colors: await readGroupColors(userId) })}>
            {({ variance, colors }) => <CategoryList key={`${year}-${month}`} variance={variance} month={month} colors={colors} />}
          </Load>
        </SectionError>
        <div className="dashboard-row__stack">
          <SectionError title={t("incomeSplit.title")}>
            <Load load={async () => ({ totals: await loadTotals(), colors: await readGroupColors(userId) })}>
              {({ totals, colors }) => <IncomeSplit totals={totals} month={month} colors={colors} />}
            </Load>
          </SectionError>
          <SectionError title={t("balances")}>
            <Load load={() => Promise.all([getAccountBalances(db, userId, now), getNextBills(db, userId, now)])}>
              {([balances, bills]) => (
                <DashboardBalances accounts={dashboardAccounts(balances)} bills={bills}>
                  <SectionError title={t("investments")}>
                    <Load load={async () => ({ summary: await getInvestmentSummary(db, userId, now), rates: await getExchangeRates(db, userId), hasAccounts: await hasInvestmentAccounts(db, userId) })}>
                      {({ summary, rates, hasAccounts }) => <BalancesInvestments summary={summary} rates={rates} hasAccounts={hasAccounts} />}
                    </Load>
                  </SectionError>
                </DashboardBalances>
              )}
            </Load>
          </SectionError>
        </div>
      </div>
      <div className="dashboard-row dashboard-row--result">
        <SectionError title={t("result.title", { year: String(year) })}>
          <Load load={() => available.length ? getAnnualSeries(db, userId, year) : null}>
            {(series) => <DashboardAnnualChart series={series} available={available} year={year} summary={series && resultSummary(series, available, year, now)} current={year === now.getFullYear() ? MONTH_KEYS[now.getMonth()] : null} />}
          </Load>
        </SectionError>
        {documentsOn && (
          <SectionError title={t("upcoming.title")}>
            <Load load={() => getUpcomingPayments(db, userId, localIsoDate(now))}>{(data) => <UpcomingPayments data={data} />}</Load>
          </SectionError>
        )}
      </div>
    </PageShell>
  );
}
