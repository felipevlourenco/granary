import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Card } from "tintora";
import { Wordmark } from "@/components/header";
import { PageShell } from "@/components/page-shell";
import "./privacy.css";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("desktop"))("privacy") };
}

export default function PrivacyPage() {
  return (
    <PageShell standalone mainClassName="privacy">
      <Card className="privacy__card">
        <Wordmark />
        <Suspense>
          <PrivacyText />
        </Suspense>
      </Card>
    </PageShell>
  );
}

async function PrivacyText() {
  const t = await getTranslations("desktop");
  return (
    <article className="privacy__text">
      <h1>{t("privacy")}</h1>
      <p>{t("privacyStorage")}</p>
      <p>{t("privacyUpdates")}</p>
      <p>{t("privacyRates")}</p>
      <p>{t("privacyExports")}</p>
    </article>
  );
}
