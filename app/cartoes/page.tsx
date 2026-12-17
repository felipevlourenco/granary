import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { Card } from "tintora";
import { CardBills } from "@/components/card-bill";
import { CardMenu, NewCardButton } from "@/components/new-card-button";
import { QueryChips } from "@/components/month-selector";
import { EmptyCard, SetupHelp } from "@/components/empty-card";
import { Tour } from "@/components/tour";
import { TourHelp } from "@/components/tour-help";
import { PageShell } from "@/components/page-shell";
import type { Locale } from "@/i18n/locales";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { getLastUpdated } from "@/lib/domain/balances";
import { getActiveCards, getBillItems, getBillPaymentCategoryId, getCardPage, monthOf } from "@/lib/domain/cards";
import { shortBillMonth } from "@/lib/domain/parcelas";
import { getCategoryOptions, getPaymentMethodOptions } from "@/lib/domain/transactions";
import { formatAmountInput } from "@/lib/format";

import { getToursSeen } from "@/lib/domain/tour";
import { TOUR_STEPS } from "./tour-steps";
import { appNow } from "@/lib/now";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("cards"))("metaTitle") };
}

// The card's bill to pay, the bills after it and the paid ones (T39, ADR-018).
export default async function CardsPage({ searchParams }: PageProps<"/cartoes">) {
  await connection();
  const userId = await requireUser();
  const { card: cardParam } = await searchParams;
  const db = getDb();
  const now = await appNow();
  const t = await getTranslations("cards");
  const locale = (await getLocale()) as Locale;
  const page = db && (await getCardPage(db, userId, now, typeof cardParam === "string" ? cardParam : undefined));

  if (!db) {
    return (
      <PageShell section="cards">
        <SetupHelp />
      </PageShell>
    );
  }
  if (!page) {
    // No active card: every one is archived (Cadastros › Arquivadas), or none was made yet.
    const methods = await getPaymentMethodOptions(db, userId);
    return (
      <PageShell section="cards">
        <EmptyCard
          title={t("emptyTitle")}
          description={t("emptyText")}
          action={<NewCardButton primary methods={methods.filter((m) => m.kind === "spend" && !m.retired)} />}
        />
      </PageShell>
    );
  }

  const [lastUpdated, items, categoryOptions, methods, billCategoryId, allCards] = await Promise.all([
    getLastUpdated(db, userId),
    page.current ? getBillItems(db, userId, page.current.id) : [],
    getCategoryOptions(db, userId),
    getPaymentMethodOptions(db, userId),
    getBillPaymentCategoryId(db, userId),
    getActiveCards(db, userId),
  ]);
  // Paying a bill = a DB transaction in the bill-payment category, the bill's total (ADR-018).
  const entry = await getTranslations("transactions");
  const payment = page.current && {
    billId: page.current.id,
    description: entry("billDescription", { month: shortBillMonth(page.current.month, locale) }),
    amount: formatAmountInput(page.current.totalCents, locale),
    categoryId: String(billCategoryId ?? ""),
    paymentMethodCode: page.card.paysWith,
  };

  const tour = !(await getToursSeen(db, userId)).has("cards") && <Tour screen="cards" steps={TOUR_STEPS} />;

  return (
    <PageShell section="cards" lastUpdated={lastUpdated} tour={tour}>
      <Card as="section" className="section-card cards-title" aria-labelledby="cards-title">
        <header className="section-card__header">
          <div className="page-title">
            <h2 id="cards-title" className="section-card__title">
              {t("title")}
            </h2>
            <TourHelp screen="cards" />
            {allCards.length > 1 && <QueryChips name="card" label={t("switcher")} value={page.card.code} options={allCards.map((c) => ({ value: c.code, label: c.name }))} />}
          </div>
          <div className="section-card__end">
            <NewCardButton methods={methods.filter((m) => m.kind === "spend" && !m.retired)} />
            <CardMenu key={page.card.id} cardId={page.card.id} name={page.card.name} />
          </div>
        </header>
      </Card>
      <CardBills
        page={page}
        items={items}
        month={monthOf(now)}
        today={`${monthOf(now)}-${String(now.getDate()).padStart(2, "0")}`}
        payment={payment}
        categories={categoryOptions}
        methods={methods}
      />
    </PageShell>
  );
}
