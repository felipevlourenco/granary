import { getClosedMonths } from "@/lib/domain/closed-months";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { Card, Table, Tag } from "tintora";
import { TileLabel } from "@/components/balance-cards";
import { PageShell } from "@/components/page-shell";
import { MonthSelector, QuerySelect } from "@/components/month-selector";
import type { Locale } from "@/i18n/locales";
import { requireUser } from "@/lib/auth";
import { outsideBudget } from "@/lib/currency";
import { getDb } from "@/lib/db/client";
import { getAccountView } from "@/lib/domain/account-view";
import { getLastUpdated } from "@/lib/domain/balances";
import { MONTH_KEYS, selectedMonth } from "@/lib/domain/reference-month";
import { getTransactionYears } from "@/lib/domain/transactions";
import { formatMoney, formatShortDate } from "@/lib/format";
import "./account.scss";
import { appNow } from "@/lib/now";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("accountView"))("metaTitle") };
}

// The month of one account, in its own currency (T98).
export default async function AccountPage({ params, searchParams }: PageProps<"/contas/[id]">) {
  await connection();
  const userId = await requireUser();
  const { id } = await params;
  const { year: yearParam, month: monthParam } = await searchParams;
  const db = getDb();
  if (!db) notFound();

  const now = await appNow();
  const [transactionYears, lastUpdated] = await Promise.all([getTransactionYears(db, userId), getLastUpdated(db, userId)]);
  const years = [...new Set([...transactionYears, now.getFullYear()])].sort((a, b) => a - b);
  const year = years.find((y) => String(y) === yearParam) ?? now.getFullYear();
  const month = year === now.getFullYear() ? selectedMonth(monthParam, MONTH_KEYS, now) : (MONTH_KEYS.find((key) => key === monthParam) ?? "dez");
  const view = /^\d{1,9}$/.test(id) ? await getAccountView(db, userId, Number(id), year, month, now) : null;
  if (!view) notFound();

  const closures = await getClosedMonths(db, userId, year);
  const t = await getTranslations("accountView");
  const locale = (await getLocale()) as Locale;
  const money = (cents: number) => formatMoney(cents, view.account.currency, locale);

  return (
    <PageShell title={view.account.name} lastUpdated={lastUpdated}>
      <Card as="section" className="section-card account" aria-labelledby="account-title">
        <header className="section-card__header">
          <div className="page-title">
            <h2 id="account-title" className="section-card__title account__title">
              <TileLabel label={view.account.name} icon={view.account.bankIcon} />
            </h2>
            <QuerySelect name="year" label={t("year")} value={String(year)} options={years.map((y) => ({ value: String(y), label: String(y) }))} />
            <MonthSelector month={month} available={[...MONTH_KEYS]} closedMonths={closures.map(({ month }) => month)} keep={{ year: String(year) }} />
          </div>
        </header>
        {(outsideBudget(view.account) || view.cards.length > 0) && (
          <p className="account__note">
            {outsideBudget(view.account) && t("outside")} {view.cards.length > 0 && t("cards", { cards: view.cards.join(", ") })}
          </p>
        )}
        <dl className="account__totals">
          <div>
            <dt>{t("balance")}</dt>
            <dd>{money(view.account.balanceCents)}</dd>
          </div>
          <div>
            <dt>{t("spent")}</dt>
            <dd>{money(view.spentCents)}</dd>
          </div>
          {view.receivedCents !== 0 && (
            <div>
              <dt>{t("received")}</dt>
              <dd>{money(view.receivedCents)}</dd>
            </div>
          )}
        </dl>

        {view.entries.length === 0 ? (
          <p className="account__note">{t("empty")}</p>
        ) : (
          <>
            <h3 className="account__heading">{t("byCategory")}</h3>
            {view.spent.length === 0 ? (
              <p className="account__note">{t("noSpending")}</p>
            ) : (
              <Table density="comfortable" scrollLabel={t("categoryScroll")}>
                <thead>
                  <tr>
                    <th scope="col">{t("category")}</th>
                    <th scope="col" data-align="end">
                      {t("amount")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {view.spent.map((line) => (
                    <tr key={`${line.group}/${line.category}`}>
                      <th scope="row">
                        {line.category} <small className="account__muted">{line.group}</small>
                      </th>
                      <td data-align="end">{money(line.cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}

            <h3 className="account__heading">{t("entries")}</h3>
            <Table density="comfortable" scrollLabel={t("entriesScroll")}>
              <thead>
                <tr>
                  <th scope="col">{t("date")}</th>
                  <th scope="col">{t("description")}</th>
                  <th scope="col" className="account__category">
                    {t("category")}
                  </th>
                  <th scope="col" data-align="end">
                    {t("amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.entries.map((entry) => (
                  <tr key={`${entry.transactionId}/${entry.installment}`}>
                    <td>{formatShortDate(entry.date, locale)}</td>
                    <th scope="row">
                      {entry.description}{" "}
                      {entry.installments > 1 && (
                        <Tag size="small" variant="card">
                          {entry.installment}/{entry.installments}
                        </Tag>
                      )}
                      {entry.via !== view.account.name && <small className="account__muted"> {entry.via}</small>}
                    </th>
                    <td className="account__muted account__category">{entry.category}</td>
                    <td data-align="end">{entry.incoming ? `+${money(entry.cents)}` : money(entry.cents)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </>
        )}
        <Link href={`/transactions?year=${year}&month=${month}`} className="account__edit">
          {t("edit")}
        </Link>
      </Card>
    </PageShell>
  );
}
