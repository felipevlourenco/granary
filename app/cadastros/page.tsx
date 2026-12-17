import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { Card } from "tintora";
import { CadastrosAccounts } from "@/components/cadastros-accounts";
import { CadastrosCategories } from "@/components/cadastros-categories";
import { ArchivedCards } from "@/components/new-card-button";
import { CadastrosMethods } from "@/components/cadastros-methods";
import { SetupHelp } from "@/components/empty-card";
import { Tour } from "@/components/tour";
import { TourHelp } from "@/components/tour-help";
import { PageShell } from "@/components/page-shell";
import { QueryTabs } from "@/components/month-selector";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { getAccountsPage } from "@/lib/domain/accounts";
import { getLastUpdated } from "@/lib/domain/balances";
import { getArchivedCards } from "@/lib/domain/cards";
import { getCategoriesPage } from "@/lib/domain/categories";
import { getMethodsPage } from "@/lib/domain/payment-methods";

import { getToursSeen } from "@/lib/domain/tour";
import { TOUR_STEPS } from "./tour-steps";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("setup"))("metaTitle") };
}

// What the user sets up: accounts (T57), categories (T58) and payment methods (T60).
export default async function CadastrosPage({ searchParams }: PageProps<"/cadastros">) {
  await connection();
  const userId = await requireUser();
  const { tab } = await searchParams;
  const db = getDb();
  if (!db) {
    return (
      <PageShell section="setup">
        <SetupHelp />
      </PageShell>
    );
  }

  const t = await getTranslations("setup");
  const [page, categoriesPage, methodsPage, archivedCards, lastUpdated] = await Promise.all([getAccountsPage(db, userId), getCategoriesPage(db, userId), getMethodsPage(db, userId), getArchivedCards(db, userId), getLastUpdated(db, userId)]);
  const view = tab === "arquivadas" ? "arquivadas" : tab === "categorias" ? "categorias" : tab === "meios" ? "meios" : "contas";
  const archivedCount = page.archived.length + categoriesPage.archived.length + methodsPage.archived.length + archivedCards.length;
  const accountChoices = page.active.filter((a) => a.type !== "card").map((a) => ({ id: a.id, name: a.name, currency: a.currency })); // for a method's legs

  const tour = !(await getToursSeen(db, userId)).has("setup") && <Tour screen="setup" steps={TOUR_STEPS} />;

  return (
    <PageShell section="setup" lastUpdated={lastUpdated} tour={tour}>
      <Card as="section" className="section-card cadastros" aria-labelledby="cadastros-title">
        <header className="section-card__header">
          <div className="page-title">
            <h2 id="cadastros-title" className="section-card__title">
              {t("title")}
            </h2>
            <TourHelp screen="setup" />
          </div>
        </header>
        <div className="cadastros__tabs">
          <QueryTabs
            name="tab"
            label={t("tabs")}
            value={view === "contas" ? "" : view}
            options={[
              { value: "", label: t("accounts"), tourTarget: "setup-tab-accounts" },
              { value: "categorias", label: t("categories"), tourTarget: "setup-tab-categories" },
              { value: "meios", label: t("methods"), tourTarget: "setup-tab-methods" },
              { value: "arquivadas", tourTarget: "setup-tab-archived", label: archivedCount > 0 ? t("archivedCount", { count: archivedCount }) : t("archived") },
            ]}
          />
        </div>
        {view === "contas" && <CadastrosAccounts page={page} showArchived={false} />}
        {view === "categorias" && <CadastrosCategories page={categoriesPage} showArchived={false} />}
        {view === "meios" && <CadastrosMethods page={methodsPage} accounts={accountChoices} showArchived={false} />}
        {view === "arquivadas" && (
          <>
            <h3 className="cadastros__subtitle">{t("accounts")}</h3>
            <CadastrosAccounts page={page} showArchived />
            <h3 className="cadastros__subtitle">{t("categories")}</h3>
            <CadastrosCategories page={categoriesPage} showArchived />
            <h3 className="cadastros__subtitle">{t("methods")}</h3>
            <CadastrosMethods page={methodsPage} accounts={accountChoices} showArchived />
            <h3 className="cadastros__subtitle">{t("cards")}</h3>
            <ArchivedCards cards={archivedCards} />
          </>
        )}
      </Card>
    </PageShell>
  );
}
