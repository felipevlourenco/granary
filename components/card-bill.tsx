"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Button, Card, Table, Tag } from "tintora";
import type { Locale } from "@/i18n/locales";
import type { BillItem, CardBill, CardPage } from "@/lib/domain/cards";
import { dueMonthName, monthName, shortBillMonth } from "@/lib/domain/parcelas";
import type { CategoryOption, MethodOption } from "@/lib/domain/transactions";
import type { Currency } from "@/lib/currency";
import { formatMoney, formatShortDate } from "@/lib/format";
import { type BillPayment, TransactionForm } from "./transaction-form";
import "./card-bill.scss";

interface Props {
  page: CardPage;
  items: BillItem[]; // the current bill's
  month: string; // "YYYY-MM" now: bills up to it are closed or open, later ones still get purchases
  today: string;
  payment: BillPayment | null; // the current bill's, as Registrar pagamento opens it
  categories: CategoryOption[];
  methods: MethodOption[];
}

/** One card's bills: the one to pay with its items, the bills ahead as bars, and the paid ones (T39). */
export function CardBills({ page, items, month, today, payment, categories, methods }: Props) {
  const { card, current, upcoming, paid, debtCents } = page;
  const t = useTranslations("cards");
  const entry = useTranslations("transactions");
  const locale = useLocale() as Locale;
  const money = (cents: number) => formatMoney(cents, card.currency, locale);
  const date = (iso: string) => formatShortDate(iso, locale);

  if (!current && upcoming.length === 0 && paid.length === 0) {
    return (
      <div className="card-bills">
        <Card as="section" className="section-card card-bills__bill" aria-labelledby="card-title">
          <h2 id="card-title" className="section-card__title">
            {card.name}
          </h2>
          <p className="card-bills__muted">{t("noPurchases", { date: date(card.startsOn) })}</p>
        </Card>
      </div>
    );
  }

  const ahead = [...(current ? [current] : []), ...upcoming];
  const largest = Math.max(...ahead.map((b) => b.totalCents), 1);

  return (
    <div className="card-bills">
      <Card as="section" className="section-card card-bills__bill" aria-labelledby="card-title">
        <header id={current ? `fatura-${current.id}` : undefined} className="card-bills__header" data-tour="cards-bill-header">
          <div>
            <p className="card-bills__muted">
              {t.rich("owed", { card: card.name, amount: money(debtCents), debt: (chunks) => <span data-testid="card-debt">{chunks}</span> })}
            </p>
            <h2 id="card-title" className="section-card__title">
              {current ? t("billOf", { month: monthName(current.month, locale) }) : t("noBill")}
            </h2>
          </div>
          {current && payment && current.month < month && (
            <PayBill payment={payment} today={today} categories={categories} methods={methods} />
          )}
        </header>
        {current && (
          <>
            <p className="card-bills__total" data-tour="cards-bill-total">
              <span className="card-bills__amount">{money(current.totalCents)}</span>
              <span className="card-bills__muted">
                {entry("billDetail", { count: items.length, month: dueMonthName(current.month, locale), state: entry(current.month < month ? "closed" : "open") })}
              </span>
              {current.month >= month && (
                <span className="card-bills__muted">
                  {t("closesAt", { month: monthName(current.month, locale), due: dueMonthName(current.month, locale) })}
                </span>
              )}
            </p>
            <Table density="comfortable" className="card-bills__items" scrollLabel={t("itemsScroll")}>
              <thead>
                <tr>
                  <th scope="col">{t("date")}</th>
                  <th scope="col">{t("description")}</th>
                  <th scope="col" className="card-bills__category">
                    {t("category")}
                  </th>
                  <th scope="col" data-align="end">
                    {t("amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={`${item.transactionId}/${item.installment}`}>
                    <td>{date(item.date)}</td>
                    <th scope="row">
                      {item.description}{" "}
                      {item.installments > 1 && (
                        <Tag size="small" variant="card">
                          {item.installment}/{item.installments}
                        </Tag>
                      )}
                    </th>
                    <td className="card-bills__muted card-bills__category">{item.category}</td>
                    <td data-align="end">{money(item.amountCents)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </>
        )}
      </Card>

      <div className="card-bills__side">
        {ahead.length > 0 && (
          <Card as="section" className="section-card card-bills__panel" aria-labelledby="ahead-title">
            <h2 id="ahead-title" data-tour="cards-upcoming" className="section-card__title">
              {t("upcoming")}
            </h2>
            <ul className="bill-bars">
              {ahead.map((bill) => (
                <BillBar key={bill.id} bill={bill} currency={card.currency} share={bill.totalCents / largest} later={bill.month > month} anchor={bill !== current} />
              ))}
            </ul>
            {ahead.some((b) => b.month > month) && <p className="card-bills__muted">{t("striped")}</p>}
          </Card>
        )}
        {paid.length > 0 && (
          <Card as="section" className="section-card card-bills__panel" aria-labelledby="paid-title">
            <h2 id="paid-title" className="section-card__title">
              {t("paid")}
            </h2>
            <ul className="paid-bills">
              {paid.map((bill) => (
                <li key={bill.id}>
                  <span>{t("billOf", { month: monthName(bill.month, locale) })}</span>
                  <span className="paid-bills__amount">{money(bill.totalCents)}</span>
                  <span className="card-bills__muted">{entry("paidOn", { date: date(bill.paidOn!) })}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

    </div>
  );
}

/** A bill ahead: its month, a bar as long as its share of the largest, and its total. */
function BillBar({ bill, currency, share, later, anchor }: { bill: CardBill; currency: Currency; share: number; later: boolean; anchor: boolean }) {
  const locale = useLocale() as Locale;
  return (
    <li id={anchor ? `fatura-${bill.id}` : undefined} className="bill-bars__row">
      <span className="bill-bars__month">{shortBillMonth(bill.month, locale)}</span>
      <span className="bill-bars__track" aria-hidden="true">
        <span className="bill-bars__bar" data-later={later || undefined} style={{ width: `${Math.max(share * 100, 2)}%` }} />
      </span>
      <span className="bill-bars__amount">{formatMoney(bill.totalCents, currency, locale)}</span>
    </li>
  );
}

/** "Registrar pagamento" and the pre-filled Novo lançamento it opens (T39); saving pays the bill. */
export function PayBill({ payment, today, categories, methods, size }: { payment: BillPayment; today: string; categories: CategoryOption[]; methods: MethodOption[]; size?: "small" | "medium" | "large" }) {
  const t = useTranslations("transactions");
  const [opened, setOpened] = useState(0); // a fresh form each opening
  const [paying, setPaying] = useState(false);
  return (
    <>
      <Button
        variant="primary"
        size={size}
        data-tour="cards-pay-bill"
        onClick={() => {
          setOpened((n) => n + 1);
          setPaying(true);
        }}
      >
        {t("pay")}
      </Button>
      <TransactionForm
        key={opened}
        open={paying}
        defaultDate={today}
        categories={categories}
        methods={methods}
        payment={payment}
        onClose={() => setPaying(false)}
      />
    </>
  );
}

/** Lançamentos filtered by a card (T40): that month's bill as a tinted band: its title and detail (due month, state, paid date), total and, once closed and unpaid, Registrar pagamento. */
export function BillBanner({ card, bill, month, today, payment, categories, methods }: {
  card: string;
  bill: (CardBill & { items: number; currency: Currency }) | null;
  month: string; // "YYYY-MM" now
  today: string;
  payment: BillPayment | null;
  categories: CategoryOption[];
  methods: MethodOption[];
}) {
  const t = useTranslations("transactions");
  const locale = useLocale() as Locale;
  if (!bill) return <p className="bill-banner bill-banner--none">{t("noBill", { card })}</p>;
  const state = bill.paidOn ? t("paidOn", { date: formatShortDate(bill.paidOn, locale) }) : bill.month < month ? t("closed") : t("open");
  const name = monthName(bill.month, locale);
  return (
    <section id={`fatura-${bill.id}`} className="bill-banner" aria-label={t("billTitle", { month: name })}>
      <div className="bill-banner__text">
        <p className="bill-banner__title">{t("billText", { month: name, card })}</p>
        <p className="bill-banner__detail">{t("billDetail", { count: bill.items, month: dueMonthName(bill.month, locale), state })}</p>
      </div>
      <p className="bill-banner__total">{formatMoney(bill.totalCents, bill.currency, locale)}</p>
      {payment && !bill.paidOn && bill.month < month && <PayBill payment={payment} today={today} categories={categories} methods={methods} size="small" />}
    </section>
  );
}
