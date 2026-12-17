"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Button, Pagination, Table, Tag } from "tintora";
import type { Locale } from "@/i18n/locales";
import type { OverviewRow } from "@/lib/domain/invoice-overview";
import { MONTH_KEYS } from "@/lib/domain/reference-month";
import { formatDate, formatEuro, monthAbbr } from "@/lib/format";
import { AttachmentPopover } from "./attachment-popover";
import { type CategoryChoice, PlannedInvoicesDialog } from "./planned-invoices";
import "./documents-table.scss";

interface Props {
  rows: OverviewRow[];
  categories: CategoryChoice[];
  maxBytes: number;
  /** An invoice whose dialog opens on arrival (a reminder's link). */
  openId?: number;
  /** The page's own words when nothing matches. */
  empty: string;
}

type Manage = { kind: "invoice"; id: number; title: string } | { kind: "new" } | null;

/**
 * T192: the overview's table, its "New invoice" button and the dialog that does everything else to one invoice (the same dialog the
 * budget cell uses: edit, payments, settle, cancel, PDFs, delete with its confirmation). A status is a word as well as a colour.
 * The dialog's own actions revalidate the page, so the rows follow without a reload.
 */
export function DocumentsTable({ rows, categories, maxBytes, openId, empty }: Props) {
  const t = useTranslations("documents.overview");
  const planned = useTranslations("documents.planned");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const money = (cents: number) => formatEuro(cents, locale);
  const [manage, setManage] = useState<Manage>(() => {
    const row = openId === undefined ? undefined : rows.find((r) => r.id === openId);
    return row ? { kind: "invoice", id: row.id, title: row.title } : openId !== undefined ? { kind: "invoice", id: openId, title: "" } : null;
  });

  const close = () => {
    setManage(null);
    if (!search.has("invoice")) return;
    const rest = new URLSearchParams(search);
    rest.delete("invoice");
    router.replace(rest.size ? `${pathname}?${rest}` : pathname);
  };
  const where = (row: OverviewRow) => (row.cell ? `${row.category ?? ""} · ${monthAbbr(MONTH_KEYS[row.cell.month - 1], locale)} ${row.cell.year}` : null);

  return (
    <div className="documents-table">
      <div className="documents-table__bar">
        <Button variant="primary" size="small" onClick={() => setManage({ kind: "new" })}>{t("new")}</Button>
      </div>
      {rows.length === 0 ? (
        <p className="documents-table__empty">{empty}</p>
      ) : (
        <Table className="documents-table__table" density="comfortable" caption={t("caption")} captionHidden scrollLabel={t("scroll")}>
          <thead>
            <tr>
              <th scope="col">{t("colInvoice")}</th>
              <th scope="col">{t("colDue")}</th>
              <th scope="col" className="num">{t("colAmount")}</th>
              <th scope="col" className="num">{t("colOutstanding")}</th>
              <th scope="col">{t("colStatus")}</th>
              <th scope="col">{t("colPdfs")}</th>
              <th scope="col"><span className="visually-hidden">{t("colActions")}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const variant = row.status === "paid" ? "success" : row.status === "unpaid" || row.status === "partial" ? "accent" : "neutral";
              return (
                <tr key={row.id} data-status={row.status}>
                  <th scope="row">
                    <strong>{row.title}</strong>
                    {(row.reference || where(row)) && <small>{[row.reference && planned("reference", { reference: row.reference }), where(row)].filter(Boolean).join(" · ")}</small>}
                  </th>
                  <td data-label={t("colDue")}>{row.dueDate ? formatDate(row.dueDate, locale) : "—"}</td>
                  <td className="num">{row.expectedCents === null ? "—" : money(row.expectedCents)}</td>
                  <td className="num" data-label={t("colOutstanding")}>{row.kind === "receipt" ? "—" : money(row.outstandingCents)}</td>
                  <td>
                    <span className="documents-table__tags">
                      <Tag size="small" variant={variant}>{planned(`status.${row.status}`)}</Tag>
                      {row.overdue && <Tag size="small" variant="accent">{planned("status.overdue")}</Tag>}
                    </span>
                  </td>
                  <td>
                    {row.documents.length > 0 ? <AttachmentPopover documents={row.documents} subject={row.title} /> : <span aria-label={t("noPdfs")}>—</span>}
                  </td>
                  <td>
                    <Button variant="secondary" size="small" aria-label={t("manageName", { name: row.title })} onClick={() => setManage({ kind: "invoice", id: row.id, title: row.title })}>{t("manage")}</Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
      {manage && (
        <PlannedInvoicesDialog
          key={manage.kind === "new" ? "new" : manage.id}
          invoiceId={manage.kind === "invoice" ? manage.id : undefined}
          categories={categories}
          subject={manage.kind === "new" ? t("newSubject") : manage.title}
          maxBytes={maxBytes}
          onClose={close}
        />
      )}
    </div>
  );
}

/** Page links for the list: a real link each (they survive a reload and open in a new tab), the other filters carried over. */
export function DocumentsPager({ page, pageCount }: { page: number; pageCount: number }) {
  const t = useTranslations("documents.overview");
  const pathname = usePathname();
  const search = useSearchParams();
  const href = (next: number) => {
    const params = new URLSearchParams(search);
    if (next > 1) params.set("page", String(next));
    else params.delete("page");
    const text = params.toString();
    return text ? `${pathname}?${text}` : pathname;
  };
  if (pageCount <= 1) return null;
  return <Pagination page={page} pageCount={pageCount} getHref={href} linkAs={Link} aria-label={t("pages")} previousLabel={t("previous")} nextLabel={t("next")} pageLabel={(n) => t("page", { n })} />;
}
