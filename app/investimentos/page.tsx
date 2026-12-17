import { getClosedMonths } from "@/lib/domain/closed-months";
import type { Metadata } from "next";
import "./investimentos.css";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { SetupHelp } from "@/components/empty-card";
import { Tour } from "@/components/tour";
import { TourHelp } from "@/components/tour-help";
import { PageShell } from "@/components/page-shell";
import { InvestmentGrid, type Measure } from "@/components/investment-grid";
import { InvestmentOverview } from "@/components/investment-charts";
import { InvestmentInterest, type InterestUnit, type InterestView } from "@/components/investment-interest";
import { interestYear } from "@/lib/domain/investment-interest";
import { InvestmentAccounts, type InvestmentListItem } from "@/components/investment-accounts";
import { QueryChips, QuerySelect, QueryTabs } from "@/components/month-selector";
import { Card } from "tintora";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { getLastUpdated } from "@/lib/domain/balances";
import { type AccountRow, getAccountsPage } from "@/lib/domain/accounts";
import { getInvestmentSeries, getInvestmentValues, getInvestmentYear } from "@/lib/domain/investment-totals";
import { getExchangeRates } from "@/lib/domain/exchange-rates";
import { chartData, seriesTotals } from "@/lib/domain/investment-charts";

import { getToursSeen } from "@/lib/domain/tour";
import { TOUR_STEPS } from "./tour-steps";
import { appNow } from "@/lib/now";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("investments"))("metaTitle") };
}

// T113, rebuilt in T128: opened from Painel's Investimentos card. Contas (the investment accounts) and Evolução (a year of month-end values).
export default async function InvestmentsPage({ searchParams }: PageProps<"/investimentos">) {
  await connection();
  const userId = await requireUser();
  const { year: yearParam, tab } = await searchParams;
  const db = getDb();
  if (!db) {
    return (
      <PageShell section="investments">
        <SetupHelp />
      </PageShell>
    );
  }
  const now = await appNow();
  const year = /^20\d\d$/.test(String(yearParam)) ? Number(yearParam) : now.getFullYear();
  const view = tab === "contas" || tab === "evolucao" || tab === "rendimento" ? tab : "resumo"; // Resumo is the first tab (T132)
  const range = (await searchParams).range === "all" ? "all" : "12";
  const { measure: measureParam, view: viewParam, unit: unitParam } = await searchParams;
  const interestView: InterestView = viewParam === "previsto" || viewParam === "diferenca" ? viewParam : "real"; // T131: in the URL, so a reload keeps them
  const unit: InterestUnit = unitParam === "percent" ? "percent" : "amount";
  const measure: Measure = measureParam === "aportes" || measureParam === "rendimento" || measureParam === "percent" ? measureParam : "valor"; // the URL's, so a reload keeps it
  const t = await getTranslations("investments");
  const [page, values, lastUpdated, data, series, rates] = await Promise.all([
    getAccountsPage(db, userId, now),
    getInvestmentValues(db, userId, now),
    getLastUpdated(db, userId),
    view === "evolucao" || view === "rendimento" ? getInvestmentYear(db, userId, year, now) : null,
    view === "resumo" ? getInvestmentSeries(db, userId, now, range) : null,
    getExchangeRates(db, userId),
  ]);
  const item = (account: AccountRow): InvestmentListItem => ({ account, value: values.get(account.id) ?? null });
  const years = data ? [...new Set([...data.years, year])].sort((a, b) => a - b) : [];

  const tour = !(await getToursSeen(db, userId)).has("investments") && <Tour screen="investments" steps={TOUR_STEPS} />;

  return (
    <PageShell section="investments" lastUpdated={lastUpdated} tour={tour}>
      <Card as="section" className="section-card investimentos" aria-labelledby="investments-title">
        <header className="section-card__header">
          <div className="page-title">
            <h2 id="investments-title" className="section-card__title">
              {t("title")}
            </h2>
            <TourHelp screen="investments" />
          </div>
        </header>
        <div className="investimentos__tabs">
          <QueryTabs
            name="tab"
            label={t("tabs")}
            value={view === "resumo" ? "" : view}
            options={[
              { value: "", label: t("tabSummary"), tourTarget: "investments-tab-summary" },
              { value: "contas", label: t("tabAccounts"), tourTarget: "investments-tab-accounts" },
              { value: "evolucao", label: t("tabEvolution"), tourTarget: "investments-tab-evolution" },
              { value: "rendimento", label: t("tabInterest"), tourTarget: "investments-tab-interest" },
            ]}
          />
        </div>
        {series && (
          <InvestmentOverview
            data={chartData(series, rates)}
            totals={seriesTotals(series, rates)}
            range={<QueryChips name="range" label={t("range")} value={range === "all" ? "all" : ""} options={[{ value: "", label: t("range12") }, { value: "all", label: t("rangeAll") }]} />}
          />
        )}
        {view === "contas" && <InvestmentAccounts startNew={(await searchParams).new === "1"} funding={page.active.filter((a) => a.type !== "card").map((a) => ({ id: a.id, name: a.name }))} usedCodes={[...page.active, ...page.archived].flatMap((a) => a.methods.map((m) => m.code))} active={page.active.filter((a) => a.type === "investment").map(item)} archived={page.archived.filter((a) => a.type === "investment").map(item)} />}
        {data && view === "rendimento" && (
          <InvestmentInterest
            year={year}
            data={interestYear(data)}
            view={interestView}
            unit={unit}
            selector={<QuerySelect name="year" label={t("year")} value={String(year)} keep={{ tab: "rendimento", ...(interestView === "real" ? {} : { view: interestView }), ...(unit === "amount" ? {} : { unit }) }} options={years.map((y) => ({ value: String(y), label: String(y) }))} />}
            chips={
              <>
                <QueryChips
                  name="view"
                  label={t("interestViews")}
                  value={interestView === "real" ? "" : interestView}
                  keep={{ tab: "rendimento", year: String(year), ...(unit === "amount" ? {} : { unit }) }}
                  options={[
                    { value: "", label: t("viewReal") },
                    { value: "previsto", label: t("viewExpected") },
                    { value: "diferenca", label: t("viewDiff") },
                  ]}
                />
                <QueryChips
                  name="unit"
                  label={t("interestUnits")}
                  value={unit === "amount" ? "" : unit}
                  keep={{ tab: "rendimento", year: String(year), ...(interestView === "real" ? {} : { view: interestView }) }}
                  options={[
                    { value: "", label: t("unitAmount") },
                    { value: "percent", label: t("unitPercent") },
                  ]}
                />
              </>
            }
          />
        )}
        {data && view === "evolucao" && (
          <InvestmentGrid
            year={year}
            data={data}
            closedMonths={(await getClosedMonths(db, userId, year)).map(({ month }) => month)}
            measure={measure}
            selector={<QuerySelect name="year" label={t("year")} value={String(year)} keep={{ tab: "evolucao", ...(measure === "valor" ? {} : { measure }) }} options={years.map((y) => ({ value: String(y), label: String(y) }))} />}
            chips={
              <QueryChips
                name="measure"
                label={t("measures")}
                value={measure === "valor" ? "" : measure}
                keep={{ tab: "evolucao", year: String(year) }}
                options={[
                  { value: "", label: t("measureValue") },
                  { value: "aportes", label: t("measureAportes") },
                  { value: "rendimento", label: t("measureRendimento") },
                  { value: "percent", label: t("measurePercent") },
                ]}
              />
            }
          />
        )}
      </Card>
    </PageShell>
  );
}
