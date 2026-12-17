"use client";

import { cellDocuments } from "@/app/transactions/documents-actions";
import type { Locale } from "@/i18n/locales";
import type { CellTransaction } from "@/lib/domain/transaction-documents";
import { formatDate, formatMoney } from "@/lib/format";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";
import {
  AttachmentIndicator,
  Popover,
  Spinner,
  Link as TintoraLink,
} from "tintora";
import { AttachmentList } from "./attachment-list";
import "./attachment-popover.scss";

interface Props {
  categoryId: number;
  year: number;
  month: number; // 1 = jan
  monthKey: string; // for the link to the month's transactions
  count: number;
  /** "Vodafone, March": what the popover is called. */
  subject: string;
}

/**
 * T189: the count of PDFs behind an actual value of the budget. Read-only: opening it lists the transactions that make the actual,
 * each with its documents (preview and download), and a link to that month in Transactions, where they are managed. Nothing is loaded
 * until it opens, and no PDF until a Preview is pressed. Not in the grid's tab order (the cell cursor stays one stop per cell).
 */
export function ActualDocuments({
  categoryId,
  year,
  month,
  monthKey,
  count,
  subject,
}: Props) {
  const t = useTranslations("documents.actual");
  const locale = useLocale() as Locale;
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<CellTransaction[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setRows(null);
    setFailed(false);
    cellDocuments(categoryId, year, month).then(setRows, () => setFailed(true));
  };

  return (
    <Popover
      className="attachment-popover"
      open={open}
      onOpenChange={load}
      title={t("title", { subject })}
      trigger={
        <AttachmentIndicator
          className="year-docs"
          count={count}
          size="small"
          variant="ghost"
          tabIndex={-1}
          label={(n) => t("indicator", { count: n, subject })}
          onClick={() => load(!open)}
        />
      }
    >
      {failed ? (
        <p role="alert">{t("failed")}</p>
      ) : rows === null ? (
        <Spinner size="small" aria-label={t("loading")} />
      ) : (
        <ul className="actual-documents">
          {rows.map((row) => (
            <li key={`${row.transactionId}-${row.date}`}>
              <p className="actual-documents__head">
                <strong>{row.description}</strong>
                <span>
                  {formatDate(row.date, locale)} ·{" "}
                  {formatMoney(row.amountCents, "EUR", locale)}
                </span>
              </p>
              <AttachmentList documents={row.documents} />
            </li>
          ))}
        </ul>
      )}
      <TintoraLink
        as={Link}
        className="actual-documents__link"
        href={`/transactions?year=${year}&month=${monthKey}`}
      >
        {t("open")}
      </TintoraLink>
    </Popover>
  );
}
