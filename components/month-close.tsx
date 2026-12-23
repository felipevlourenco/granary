"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { Alert, Button, Modal } from "tintora";
import { changeMonthClosure } from "@/app/months/actions";
import type { Locale } from "@/i18n/locales";
import type { getMonthChecklist } from "@/lib/domain/month-checklist";
import { MONTH_KEYS } from "@/lib/domain/reference-month";
import { monthLabel } from "@/lib/format";
import { MonthLock } from "./month-lock";
import "./month-close.css";

export function MonthClose({ year, month, closed, checklist }: {
  year: number;
  month: number;
  closed: boolean;
  checklist?: Awaited<ReturnType<typeof getMonthChecklist>>;
}) {
  const t = useTranslations("monthClose");
  const locale = useLocale() as Locale;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const reopening = useRef(false);
  // Reopening, the button is disabled while it saves, which drops the focus: give it back.
  useEffect(() => {
    if (pending || !reopening.current) return;
    reopening.current = false;
    if (document.activeElement === document.body) document.getElementById("month-close")?.focus();
  }, [pending]);
  const key = MONTH_KEYS[month - 1];
  const query = `year=${year}&month=${key}`;
  const name = `${monthLabel(key, locale)} ${year}`;

  function change() {
    startTransition(async () => {
      setError(undefined);
      const result = await changeMonthClosure(year, month, !closed).catch(() => ({ ok: false, message: t("failed") }));
      if (result.ok) setOpen(false);
      else setError(result.message);
    });
  }

  return (
    <>
      <Button id="month-close" variant="secondary" size="small" leadingIcon={closed ? <MonthLock label={t("closed")} /> : undefined}
        loading={closed && pending} onClick={() => { if (!closed) return setOpen(true); reopening.current = true; change(); }}>
        {t(closed ? "reopen" : "close")}
      </Button>
      {closed && error && <Alert status="error">{error}</Alert>}
      {!closed && checklist && (
        <Modal open={open} onClose={() => { setOpen(false); setError(undefined); }} size="sm"
          title={t("title", { month: name })} description={t("description")} closeLabel={t("cancel")}
          actions={<>
            <Button variant="secondary" onClick={() => { setOpen(false); setError(undefined); }}>{t("cancel")}</Button>
            <Button variant="primary" loading={pending} onClick={change}>{t("close")}</Button>
          </>}>
          <ul className="month-close__checklist">
            <li>
              {t("bills", { count: checklist.unpaid.length })}
              {checklist.unpaid.length > 0 && (
                <ul>
                  {checklist.unpaid.map((bill) => (
                    <li key={bill.id}><Link href={`/transactions?${query}&card=${encodeURIComponent(bill.code)}#fatura-${bill.id}`} onClick={() => setOpen(false)}>{bill.name}</Link></li>
                  ))}
                </ul>
              )}
            </li>
            <li><Link href={`/transactions?${query}`} onClick={() => setOpen(false)}>{t("archived", { count: checklist.archived })}</Link></li>
            <li><Link href={`/investimentos?tab=evolucao&year=${year}`} onClick={() => setOpen(false)}>{t("investments", { count: checklist.investments })}</Link></li>
            <li><Link href={`/budget?${query}`} onClick={() => setOpen(false)}>{t("unbudgeted", { count: checklist.unbudgeted })}</Link></li>
          </ul>
          {error && <Alert status="error">{error}</Alert>}
        </Modal>
      )}
    </>
  );
}
