"use client";

import { catchError, type ErrorInfo } from "next/error";
import { useTranslations } from "next-intl";
import { Alert, Card } from "tintora";

interface Props {
  title: string; // the section's own title, so it's clear what failed
  className?: string; // the section's modifier, to keep its place in the grid
}

// Production hides a server error's message; its digest matches the line in the server's log.
export function errorText(error: unknown, t: ReturnType<typeof useTranslations<"errors">>): string {
  const digest = (error as { digest?: string } | null)?.digest;
  if (digest && process.env.NODE_ENV === "production") return t("digest", { digest });
  return error instanceof Error ? error.message : t("unknown");
}

function SectionErrorCard({ title, className }: Props, { error, retry }: ErrorInfo) {
  const t = useTranslations("errors");
  return (
    <Card as="section" className={`section-card section-error ${className ?? ""}`} aria-label={title}>
      <h2 className="section-card__title">{title}</h2>
      <Alert status="error" title={t("title")} action={{ label: t("retry"), onClick: retry }}>
        {errorText(error, t)}
      </Alert>
    </Card>
  );
}

/** Error boundary for one dashboard section: a failing query shows here, the rest of the page stays. */
export const SectionError = catchError(SectionErrorCard);
