"use client";

import { useTranslations } from "next-intl";
import { EmptyCard, EmptyLink } from "@/components/empty-card";
import { PageShell } from "@/components/page-shell";

// Next's own 404 is in English whatever the person chose.
export default function NotFound() {
  const t = useTranslations("shell");
  return (
    <PageShell title={t("notFoundTitle")}>
      <EmptyCard title={t("notFoundTitle")} description={t("notFoundText")} action={<EmptyLink href="/" label={t("notFoundAction")} />} />
    </PageShell>
  );
}
