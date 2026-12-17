"use client";

import { useTranslations } from "next-intl";
import { Alert } from "tintora";
import { PageShell } from "@/components/page-shell";
import { errorText } from "@/components/section-error";

// A query every section needs (or anything outside a SectionError) failing lands here.
export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations("errors");
  return (
    <PageShell title={t("pageTitle")}>
      <Alert
        status="error"
        title={t("pageTitle")}
        action={{ label: t("retry"), onClick: retry }}
      >
        {errorText(error, t)}
      </Alert>
    </PageShell>
  );
}
