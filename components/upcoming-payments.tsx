import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Card } from "tintora";
import type { Locale } from "@/i18n/locales";
import type { UpcomingPayments as Upcoming } from "@/lib/domain/invoice-overview";
import { formatDate, formatEuro } from "@/lib/format";
import { invoiceHref } from "@/lib/invoice-links";
import "./upcoming-payments.scss";

/**
 * T192: what is overdue and what falls due in the next 30 days, as one amount to pay. Overdue is in the total and said so. It is its own
 * card, never mixed into spending or the balances: an invoice moves no money until it is paid. Server-rendered, and nothing here reads a PDF.
 */
export async function UpcomingPayments({ data }: { data: Upcoming }) {
  const t = await getTranslations("dashboard.upcoming");
  const locale = (await getLocale()) as Locale;
  const money = (cents: number) => formatEuro(cents, locale);
  if (data.count === 0) return null;
  return (
    <Card as="section" className="section-card upcoming-payments" aria-labelledby="upcoming-title">
      <header className="upcoming-payments__header">
        <h2 id="upcoming-title" className="section-card__title">{t("title")}</h2>
        <Link href="/documents" className="upcoming-payments__all">{t("all")}</Link>
      </header>
      <p className="upcoming-payments__caption">{t("lead")}</p>
      <ul className="upcoming-payments__list">
        {data.items.map((item) => (
          <li key={item.id} data-overdue={item.overdue ? "" : undefined}>
            <Link href={invoiceHref({ cell: item.cell, invoiceId: item.id })}>
              <span>
                <strong>{item.title}</strong>
                <span className="upcoming-payments__due">{t(item.overdue ? "late" : "due", { date: formatDate(item.dueDate, locale) })}</span>
              </span>
              <span className="upcoming-payments__amount">{money(item.outstandingCents)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {/* Over every payment counted, listed or not. */}
      <p className="upcoming-payments__total">
        <span>
          {t("total")}
          {data.count > data.items.length && <small className="upcoming-payments__caption">{t("shown", { shown: data.items.length, count: data.count })}</small>}
        </span>
        <strong>{money(data.totalCents)}</strong>
      </p>
    </Card>
  );
}
