import { MonthClose } from "@/components/month-close";
import { SummaryBand } from "@/components/summary-band";
import { getAnalysisYear } from "@/lib/domain/analysis";
import { monthSummary } from "@/lib/domain/month-summary";
import { getClosedMonths, monthHasEnded } from "@/lib/domain/closed-months";
import { getMonthChecklist } from "@/lib/domain/month-checklist";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { BalanceDial } from "@/components/balance-dial";
import { FirstRun, SetupHelp } from "@/components/empty-card";
import { PageHead } from "@/components/page-head";
import { PageShell } from "@/components/page-shell";
import { BillBanner } from "@/components/card-bill";
import { Tour, type TourStep } from "@/components/tour";
import { MonthNav, MonthSelector, QueryChips, QuerySearch, QuerySelect, TypeChips } from "@/components/month-selector";
import { TransactionTable } from "@/components/transaction-table";
import type { Locale } from "@/i18n/locales";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { dashboardAccounts, getAccountBalances, getLastUpdated } from "@/lib/domain/balances";
import { getBillPaymentCategoryId, getCardBill, getNextBills, monthOf } from "@/lib/domain/cards";
import { getExpenseGroupNames } from "@/lib/domain/categories";
import { shortBillMonth } from "@/lib/domain/parcelas";
import { formatAmountInput, formatSignedMoney, monthInText } from "@/lib/format";
import { groupColors } from "@/lib/group-colors";
import { MONTH_KEYS, monthDates, selectedMonth } from "@/lib/domain/reference-month";
import { getToursSeen } from "@/lib/domain/tour";
import { getCategoryOptions, getDescriptionSuggestions, getMonthTransactions, getPaymentMethodOptions, getTransactionYears, getTransferAccounts, searchTransactions } from "@/lib/domain/transactions";
import { appNow } from "@/lib/now";
import { countByType, parseTransactionType } from "@/lib/domain/transaction-type";
import { documentLimits, documentsEnabled } from "@/lib/domain/documents";
import { getAttachableTransactions, getTransactionDocuments } from "@/lib/domain/transaction-documents";

// Lançamentos' tour (T138): each step's copy is `tour.transactions.<key>Title` and `Body`. The entry row is there on a wide
// screen only: on a phone the New button, which opens the form, holds the step. With nothing listed, the row step points at the
// empty state; with no instalments, Parcelas points at where a purchase is entered (PL-04).
const TOUR: TourStep[] = [
  { key: "period", targets: ['[data-tour="transactions-period"]'] },
  { key: "entry", targets: ['[data-tour="transactions-entry"]', "#new-transaction"] },
  { key: "row", targets: ['[data-tour="transactions-row"]', ".transactions__empty"] },
  { key: "parcelas", targets: ['[data-tour="transactions-parcelas"]', '[data-tour="transactions-entry"]', "#new-transaction"] },
];

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("transactions"))("metaTitle") };
}

// Any month of the reference year can be picked, so a month's first
// transaction can be added from here; earlier years with transactions too,
// so December can still be fixed in January. A past year opens on December.
// ?q= lists matches from every year instead (T114); the month stays in the URL for when it is cleared.
export default async function TransactionsPage({ searchParams }: PageProps<"/transactions">) {
  await connection();
  const userId = await requireUser();
  const { year: yearParam, month: param, card: cardParam, type: typeParam, q: qParam } = await searchParams;
  const db = getDb();
  const categories = db ? await getCategoryOptions(db, userId) : [];

  if (!db || categories.length === 0) {
    return (
      <PageShell section="transactions" mainClassName="page__rows" ownHead>
        <PageHead section="transactions" />
        {db ? <FirstRun next="cadastros" /> : <SetupHelp />}
      </PageShell>
    );
  }

  const now = await appNow();
  const today = `${monthOf(now)}-${String(now.getDate()).padStart(2, "0")}`;
  const [transactionYears, lastUpdated, methods, suggestions, accounts, closures, groupNames] = await Promise.all([
    getTransactionYears(db, userId),
    getLastUpdated(db, userId),
    getPaymentMethodOptions(db, userId),
    getDescriptionSuggestions(db, userId),
    getTransferAccounts(db, userId),
    getClosedMonths(db, userId),
    getExpenseGroupNames(db, userId), // for the rows' colour squares
  ]);
  // The year in the URL is also a year (any plausible one) stepped to from December or January, whether or not it has transactions yet.
  const stepped = /^\d{4}$/.test(String(yearParam)) && Number(yearParam) >= 1900 && Number(yearParam) <= 2100 ? [Number(yearParam)] : [];
  const years = [...new Set([...transactionYears, ...closures.map(({ year }) => year), now.getFullYear(), ...stepped])].sort((a, b) => a - b);
  const year = years.find((y) => String(y) === yearParam) ?? now.getFullYear();
  const isCurrentYear = year === now.getFullYear();
  const month = isCurrentYear ? selectedMonth(param, MONTH_KEYS, now) : (MONTH_KEYS.find((key) => key === param) ?? "dez");
  const index = MONTH_KEYS.indexOf(month);
  // New transactions default to today in the current month, else the month's 1st.
  const defaultDate =
    isCurrentYear && index === now.getMonth()
      ? `${year}-${String(index + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
      : monthDates(year, index)[0];

  // ?card=CC: that card's purchases and its bill for the month (T40).
  const cards = methods.filter((m) => m.startsOn);
  const card = cards.find((m) => m.value === cardParam);
  const query = typeof qParam === "string" ? qParam.slice(0, 120) : ""; // 120: a description's longest
  const searching = query.trim() !== "";
  const billMonth = `${year}-${String(index + 1).padStart(2, "0")}`;
  const [found, monthRows, bill, billCategoryId, balances, nextBills, analysis] = await Promise.all([
    searching ? searchTransactions(db, userId, query) : null,
    searching ? [] : getMonthTransactions(db, userId, year, month),
    card && !searching ? getCardBill(db, userId, card.value, billMonth) : null,
    getBillPaymentCategoryId(db, userId),
    getAccountBalances(db, userId, now), // today's, whatever month is listed
    getNextBills(db, userId, now),
    searching ? null : getAnalysisYear(db, userId, year), // the Dashboard's own figures for the band (TX-V04)
  ]);
  // TX-V05: ?type= filters after the card; the chips count the card's rows. Search lists every kind, so it ignores the type.
  const type = parseTransactionType(typeParam);
  const cardRows = card ? monthRows.filter((r) => r.paymentMethodCode === card.value) : monthRows;
  const rows = found?.rows ?? (type ? cardRows.filter((r) => r.kind === type) : cardRows);
  // T189: with PDFs on, each row's documents and which rows can take one (two queries for the whole list, no files).
  const documents = documentsEnabled()
    ? await (async () => {
        const ids = rows.map((r) => r.id);
        const [found, attachable] = await Promise.all([getTransactionDocuments(db, userId, ids), getAttachableTransactions(db, userId, ids)]);
        return {
          maxBytes: documentLimits().maxFileBytes,
          byTransaction: Object.fromEntries([...found].map(([id, docs]) => [id, docs])),
          attachable: [...attachable],
        };
      })()
    : undefined;
  const period = { year, month: index + 1 };
  const closedMonths = closures.filter((p) => p.year === year).map((p) => p.month);
  const closed = closedMonths.includes(period.month);
  const canClose = !searching && monthHasEnded(period, now);
  const checklist = canClose && !closed ? await getMonthChecklist(db, userId, period) : undefined;
  const t = await getTranslations("transactions");
  const tour = !(await getToursSeen(db, userId)).has("transactions") && <Tour screen="transactions" steps={TOUR} />;
  const locale = (await getLocale()) as Locale;
  const payment = bill && {
    billId: bill.id,
    description: t("billDescription", { month: shortBillMonth(bill.month, locale) }),
    amount: formatAmountInput(bill.totalCents, locale),
    categoryId: String(billCategoryId ?? ""),
    paymentMethodCode: bill.paysWith,
  };
  const keepCard: Record<string, string> = card ? { card: card.value } : {};
  const keepType: Record<string, string> = type ? { type } : {};
  const keep = { ...keepCard, ...keepType }; // what every control but its own carries over

  // TX-V04: the band is the Dashboard's month (instalments one per month from the purchase month; transfers, bill payments, non-EUR
  // and tracking-only accounts out), so it need not add up to the rows below. Counts are the month's rows of each kind, all methods.
  const summary = analysis && (() => {
    const { incomeCents, spentCents, balanceCents, phase } = monthSummary(analysis.lines, analysis.income, year, index, now);
    const money = (kind: "income" | "expense", amountCents: number) => formatSignedMoney({ kind, amountCents, currency: "EUR" }, locale);
    const count = (kind: "income" | "expense") => t("summary.count", { count: monthRows.filter((r) => r.kind === kind).length });
    const note = monthRows.length === 0
      ? t("summary.count", { count: 0 })
      : card
        ? t("summary.allMethods")
        : phase === "current"
          ? t("summary.day", { day: now.getDate(), days: new Date(year, index + 1, 0).getDate() })
          : t("summary.wholeMonth");
    return (
      <SummaryBand
        label={t("summary.label", { month: monthInText(month, locale), year })}
        cells={[
          { label: t("summary.income"), figure: money("income", incomeCents), note: count("income"), tone: incomeCents > 0 ? "income" : "muted" },
          { label: t("summary.expenses"), figure: money("expense", spentCents), note: count("expense"), tone: "expense" },
          { label: t("summary.balance"), figure: money("income", balanceCents), note, tone: balanceCents > 0 ? "income" : balanceCents < 0 ? "negative" : "muted" },
        ]}
      />
    );
  })();

  return (
    <PageShell section="transactions" tour={tour} ownHead mainClassName="page__rows">
      <TransactionTable
        rows={rows}
        closed={!searching && closed}
        closures={closures}
        accounts={accounts}
        matches={found?.total}
        documents={documents}
        lastUpdated={lastUpdated}
        summary={summary}
        search={<QuerySearch name="q" label={t("search")} placeholder={t("searchPlaceholder")} value={query} keep={{ year: String(year), month, ...keep }} />}
        filter={
          !searching && (
            <>
              <TypeChips type={type ?? ""} counts={countByType(cardRows)} keep={{ year: String(year), month, ...keepCard }} />
              {cards.length > 0 && (
                <div className="transactions__filter">
                  <span className="transactions__filter-label" aria-hidden="true">
                    {t("card")}
                  </span>
                  <QueryChips
                    name="card"
                    label={t("card")}
                    value={card?.value ?? ""}
                    options={[{ value: "", label: t("allCards") }, ...cards.map((m) => ({ value: m.value, label: m.name }))]}
                    keep={{ year: String(year), month, ...keepType }}
                  />
                </div>
              )}
            </>
          )
        }
        bill={
          !searching && card && (
            <BillBanner
              card={card.name}
              bill={bill}
              month={monthOf(now)}
              today={today}
              payment={payment}
              categories={categories}
              methods={methods}
            />
          )
        }
        type={type}
        month={month}
        defaultDate={defaultDate}
        today={today}
        colors={groupColors(groupNames)}
        categories={categories}
        methods={methods}
        suggestions={suggestions}
        selector={
          <>
            <MonthNav year={year} month={month} keep={keep}>
              <MonthSelector month={month} available={[...MONTH_KEYS]} closedMonths={closedMonths} showClosedMonthText={false} keep={{ year: String(year), ...keep }} />
              <QuerySelect
                name="year"
                label={t("year")}
                value={String(year)}
                options={years.map((y) => ({ value: String(y), label: String(y) }))}
                keep={keep}
              />
            </MonthNav>
            {(closed || canClose) && <MonthClose key={`${year}-${month}`} {...period} closed={closed} checklist={checklist} />}
          </>
        }
      />
      <BalanceDial accounts={dashboardAccounts(balances)} bills={nextBills} />
    </PageShell>
  );
}
