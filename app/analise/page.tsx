import { getClosedMonths } from "@/lib/domain/closed-months";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { MonthDetail } from "@/components/month-detail";
import { AnalysisDiagnosis } from "@/components/analysis-diagnosis";
import { AnalysisHeatmap } from "@/components/analysis-heatmap";
import { AnalysisTrend } from "@/components/analysis-trend";
import { FirstRun, SetupHelp } from "@/components/empty-card";
import { Tour } from "@/components/tour";
import { PageHead } from "@/components/page-head";
import { PageShell } from "@/components/page-shell";
import { SectionHeader } from "@/components/section-header";
import { MonthSelector, QuerySelect } from "@/components/month-selector";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { diagnosisReport, getAnalysisLines, groupHeatmap, monthAnalysis, monthsThrough, paceOfMonth, runningTotal, worstMonth, lowestPoint } from "@/lib/domain/analysis";
import { getBudgetYears } from "@/lib/domain/budget";
import { getExpenseGroupNames } from "@/lib/domain/categories";
import { groupColors } from "@/lib/group-colors";
import { MONTH_KEYS, selectedMonth } from "@/lib/domain/reference-month";
import { getTransactionYears } from "@/lib/domain/transactions";

import { getToursSeen } from "@/lib/domain/tour";
import { TOUR_STEPS } from "./tour-steps";
import { appNow } from "@/lib/now";
import "./analise.scss";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("analysis"))("metaTitle") };
}

// Where the budget breaks: Real against Previsto, year by year and month by month.
export default async function AnalysisPage({ searchParams }: PageProps<"/analise">) {
  await connection();
  const userId = await requireUser();
  const { year: yearParam, month: monthParam } = await searchParams;
  const db = getDb();
  const now = await appNow();

  const [budgetYears, transactionYears] = db ? await Promise.all([getBudgetYears(db, userId), getTransactionYears(db, userId)]) : [[], []];
  if (!db || (budgetYears.length === 0 && transactionYears.length === 0)) {
    return (
      <PageShell section="analysis" mainClassName="page__rows" ownHead>
        <PageHead section="analysis" />
        {db ? <FirstRun next="transactions" /> : <SetupHelp />}
      </PageShell>
    );
  }

  const years = [...new Set([...budgetYears, ...transactionYears, now.getFullYear()])].sort((a, b) => a - b);
  const year = years.find((y) => String(y) === yearParam) ?? now.getFullYear();
  const month = selectedMonth(monthParam, MONTH_KEYS, now);
  const [lines, closures, groupNames] = await Promise.all([getAnalysisLines(db, userId, year), getClosedMonths(db, userId, year), getExpenseGroupNames(db, userId)]);
  const through = monthsThrough(lines, year, now);
  const inProgress = year === now.getFullYear() && month === MONTH_KEYS[now.getMonth()]; // the pace is for the month still going
  const monthIndex = MONTH_KEYS.indexOf(month);
  const future = year > now.getFullYear() || (year === now.getFullYear() && monthIndex > now.getMonth());
  const t = await getTranslations("analysis");
  const colors = groupColors(groupNames);

  const tour = !(await getToursSeen(db, userId)).has("analysis") && <Tour screen="analysis" steps={TOUR_STEPS} />;

  return (
    <PageShell section="analysis" mainClassName="page__rows analise" tour={tour} ownHead>
      <PageHead section="analysis" tour>
        <QuerySelect name="year" label={t("year")} value={String(year)} options={years.map((y) => ({ value: String(y), label: String(y) }))} keep={{ month }} />
        <MonthSelector month={month} available={[...MONTH_KEYS]} closedMonths={closures.map(({ month }) => month)} keep={{ year: String(year) }} />
      </PageHead>
      <AnalysisTrend total={runningTotal(lines, through)} worst={worstMonth(lines, through)} lowest={lowestPoint(lines, through)} year={year} />
      <AnalysisHeatmap {...groupHeatmap(lines, through)} colors={colors} year={year} month={month} />
      {inProgress ? (
        <MonthDetail pace={paceOfMonth(lines, now)} day={now.getDate()} month={month} year={year} colors={colors} />
      ) : (
        <MonthDetail analysis={monthAnalysis(lines, monthIndex)} future={future} month={month} year={year} colors={colors} />
      )}
      <section className="analise__adjust" aria-labelledby="adjust-title">
        <SectionHeader id="adjust-title" title={t("adjust.title")} description={t("adjust.description")} />
        <AnalysisDiagnosis report={diagnosisReport(lines, through)} year={year} colors={colors} />
      </section>
    </PageShell>
  );
}
