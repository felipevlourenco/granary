import { getClosedMonths } from "@/lib/domain/closed-months";
import { documentLimits, documentsEnabled } from "@/lib/domain/documents";
import { getInvoiceCellCounts } from "@/lib/domain/planned-invoices";
import { getActualDocumentCounts } from "@/lib/domain/transaction-documents";
import { eq } from "drizzle-orm";
import { authUsers } from "@/lib/db/schema";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { BalanceDial } from "@/components/balance-dial";
import { BudgetBalances } from "@/components/budget-balances";
import { BudgetTable } from "@/components/budget-table";
import { Tour, type TourStep } from "@/components/tour";
import type { View } from "@/components/budget-year-grid";
import { FirstRun, SetupHelp } from "@/components/empty-card";
import { PageHead } from "@/components/page-head";
import { PageShell } from "@/components/page-shell";
import { MonthChips, QuerySelect, YearNav } from "@/components/month-selector";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { dashboardAccounts, getAccountBalances, getLastUpdated } from "@/lib/domain/balances";
import { countBudgetEntries, getBudgetMonth, getBudgetYear, getBudgetYears } from "@/lib/domain/budget";
import { getNextBills } from "@/lib/domain/cards";
import { getExpenseGroupNames } from "@/lib/domain/categories";
import { getRealByCategory } from "@/lib/domain/category-amounts";
import { MONTH_KEYS, selectedMonth } from "@/lib/domain/reference-month";
import { getToursSeen } from "@/lib/domain/tour";
import { appNow } from "@/lib/now";
import { groupColors } from "@/lib/group-colors";

// Orçamento's tour (T139): each step's copy is `tour.budget.<key>Title` and `Body`. The year grid is there from a tablet up and
// the month view below it, so a step lists the grid's spot first and the month view's second (one part of it: the whole month is taller than the screen).
const TOUR: TourStep[] = [
  { key: "view", targets: ['[data-tour="budget-view"]', '[data-tour="budget-month"] thead'] },
  { key: "cell", targets: ['[data-tour="budget-cell"]', '[data-tour="budget-value"]'] },
  { key: "fold", targets: ['[data-tour="budget-fold"]', '[data-tour="budget-month"] .month-chips'] },
  { key: "balances", targets: [".budget-dial .balance-dial", '[data-tour="budget-balances"]'] },
];

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("budget"))("metaTitle") };
}

// Any year with a budget, plus this year and next (so next year can be set up
// in December), and any month of it.
export default async function BudgetPage({ searchParams }: PageProps<"/budget">) {
  await connection();
  const userId = await requireUser();
  const { year: yearParam, month: monthParam, view: viewParam, invoices: invoicesParam } = await searchParams;
  const db = getDb();
  const now = await appNow();
  const lines = db ? await getBudgetMonth(db, userId, now.getFullYear(), now.getMonth() + 1) : [];

  if (!db || lines.length === 0) {
    return (
      <PageShell section="budget" mainClassName="page__rows" ownHead>
        <PageHead section="budget" />
        {db ? <FirstRun next="cadastros" /> : <SetupHelp />}
      </PageShell>
    );
  }

  const [budgetYears, lastUpdated, closures] = await Promise.all([getBudgetYears(db, userId), getLastUpdated(db, userId), getClosedMonths(db, userId)]);
  const years = [...new Set([...budgetYears, ...closures.map(({ year }) => year), now.getFullYear(), now.getFullYear() + 1])].sort((a, b) => a - b);
  const year = years.find((y) => String(y) === yearParam) ?? now.getFullYear();
  const month = selectedMonth(monthParam, MONTH_KEYS, now);
  const view: View = viewParam === "real" || viewParam === "diff" ? viewParam : "planned"; // the year grid's (T108)
  const keepView: Record<string, string> = view === "planned" ? {} : { view };
  const [monthLines, yearLines, entries, real, balances, bills, documentCounts, invoiceCounts, groupNames, [preferences]] = await Promise.all([
    getBudgetMonth(db, userId, year, MONTH_KEYS.indexOf(month) + 1),
    getBudgetYear(db, userId, year),
    countBudgetEntries(db, userId, year),
    getRealByCategory(db, userId, year),
    getAccountBalances(db, userId, now), // today's, whatever year the budget shows
    getNextBills(db, userId, now),
    documentsEnabled() ? getActualDocumentCounts(db, userId, year) : undefined,
    documentsEnabled() ? getInvoiceCellCounts(db, userId, year) : undefined,
    getExpenseGroupNames(db, userId), // for the group rows' colour squares
    db.select({ folded: authUsers.budgetFolded }).from(authUsers).where(eq(authUsers.id, userId)),
  ]);

  const closedMonths = closures.filter((period) => period.year === year).map((period) => period.month);
  const t = await getTranslations("budget");
  const tour = !(await getToursSeen(db, userId)).has("budget") && <Tour screen="budget" steps={TOUR} />;
  const accounts = dashboardAccounts(balances);

  const openInvoices = invoiceCounts && typeof invoicesParam === "string" && /^\d{1,9}$/.test(invoicesParam) ? Number(invoicesParam) : undefined;
  return (
    <PageShell section="budget" mainClassName="page__rows" tour={tour} ownHead>
      <BudgetTable
        lines={monthLines}
        yearLines={yearLines}
        closedMonths={closedMonths}
        currentMonth={year === now.getFullYear() ? now.getMonth() : -1}
        view={view}
        colors={groupColors(groupNames)}
        key={openInvoices ?? "none"}
        openInvoices={openInvoices}
        documentCounts={documentCounts}
        invoices={invoiceCounts && { maxBytes: documentLimits().maxFileBytes, counts: invoiceCounts }}
        initialFolded={preferences?.folded ?? []}
        real={real}
        today={year === now.getFullYear() ? { day: now.getDate(), days: new Date(year, now.getMonth() + 1, 0).getDate() } : undefined}
        realUpTo={year < now.getFullYear() ? 12 : year === now.getFullYear() ? now.getMonth() : 0}
        year={year}
        month={month}
        entries={entries}
        isCurrentYear={year === now.getFullYear()}
        canCopy={budgetYears.includes(year - 1)}
        mobileBalances={<BudgetBalances accounts={accounts} bills={bills} />}
        monthChips={<MonthChips month={month} closedMonths={closedMonths} keep={{ year: String(year), ...keepView }} />}
        lastUpdated={lastUpdated}
        selectors={
          <YearNav year={year} years={years} keep={{ month, ...keepView }}>
            <QuerySelect
              name="year"
              label={t("year")}
              value={String(year)}
              options={years.map((y) => ({ value: String(y), label: String(y) }))}
              keep={{ month, ...keepView }}
            />
          </YearNav>
        }
      />
      <div className="budget-dial">
        <BalanceDial accounts={accounts} bills={bills} />
      </div>
    </PageShell>
  );
}
