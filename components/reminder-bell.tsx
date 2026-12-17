"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { IconButton, Popover } from "tintora";
import { loadReminders, readAlert, readAllReminders, readReminder, type ReminderResult } from "@/app/reminders/actions";
import type { Locale } from "@/i18n/locales";
import { formatEuro, formatMoney } from "@/lib/format";
import { invoiceHref } from "@/lib/invoice-links";
import "./reminder-bell.scss";


/** Profile-local invoice reminders and account alerts. */
export function ReminderBell() {
  const t = useTranslations("reminders");
  const alertText = useTranslations("attention");
  const locale = useLocale() as Locale;
  const [state, setState] = useState<ReminderResult>();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  const run = useCallback((work: Promise<ReminderResult>) => work.then((next) => { setFailed(false); setState(next); }, () => setFailed(true)), []);
  useEffect(() => {
    void run(loadReminders());
    const again = () => document.visibilityState === "visible" && void run(loadReminders());
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    const stopResume = window.granary?.onResume(again);
    const refresh = window.setInterval(again, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
      window.clearInterval(refresh);
      stopResume?.();
    };
  }, [run]);

  if (!state?.enabled) return null;
  const { items, alerts, unread } = state;
  const money = (cents: number) => formatEuro(cents, locale);
  const when = (days: number) => (days > 0 ? t("dueIn", { count: days }) : days === 0 ? t("dueToday") : t("overdue", { count: -days }));

  const invoiceRow = (item: (typeof items)[number]) => (
    <li key={`${item.invoiceId}-${item.occurrence}`} className="reminder-bell__item" data-unread={item.read ? undefined : ""}>
      <Link
        href={invoiceHref(item)}
        onClick={() => {
          setOpen(false);
          if (!item.read) void run(readReminder(item.invoiceId, item.occurrence));
        }}
      >
        <strong>{item.title}</strong>
        <span>{when(item.days)} · {t("owed", { amount: money(item.outstandingCents) })}</span>
        {!item.read && <span className="visually-hidden">{t("unreadMark")}</span>}
      </Link>
      {!item.read && (
        <button type="button" className="reminder-bell__action" onClick={() => void run(readReminder(item.invoiceId, item.occurrence))}>
          {t("markRead")}
        </button>
      )}
    </li>
  );
  const alertRow = (alert: (typeof alerts)[number]) => (
    <li key={alert.key} className="reminder-bell__item" data-unread={alert.read ? undefined : ""}>
      <Link
        href={alert.href}
        onClick={() => {
          setOpen(false);
          if (!alert.read) void run(readAlert(alert.key));
        }}
      >
        <div>
          {alertText.rich(alert.kind, {
            amount: formatMoney(alert.kind === "account" ? -alert.cents : alert.cents, "currency" in alert ? alert.currency : "EUR", locale),
            days: alert.kind === "bill" ? alert.days : 0,
            name: alert.name,
            link: (chunks) => <strong>{chunks}</strong>,
          })}
        </div>
        {!alert.read && <span className="visually-hidden">{t("unreadMark")}</span>}
      </Link>
      {!alert.read && (
        <button type="button" className="reminder-bell__action" onClick={() => void run(readAlert(alert.key))}>
          {t("markRead")}
        </button>
      )}
    </li>
  );

  return (
    <>
      <Popover
        className="reminder-bell"
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) void run(loadReminders());
        }}
        title={t("title")}
        placement="bottom"
        trigger={<IconButton size="medium" icon={<BellIcon />} badge={unread || undefined} aria-label={t("label", { count: unread })} />}
      >
        {failed && <p role="alert">{t("failed")}</p>}
        {items.length + alerts.length === 0 ? (
          <p className="reminder-bell__empty">{t("empty")}</p>
        ) : (
          <ul className="reminder-bell__list">
            {/* Unread first; within each half, invoices before alerts. */}
            {[false, true].flatMap((read) => [
              ...items.filter((item) => item.read === read).map(invoiceRow),
              ...alerts.filter((alert) => alert.read === read).map(alertRow),
            ])}
          </ul>
        )}
        {unread > 0 && (
          <button type="button" className="reminder-bell__action" onClick={() => void run(readAllReminders())}>
            {t("markAllRead")}
          </button>
        )}
      </Popover>
      <span className="visually-hidden" role="status" aria-live="polite">{t("status", { count: unread })}</span>
    </>
  );
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 8H4c0-1 2-2 2-8zM10 20a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
