import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import Link from "next/link";
import { Button, Card, SettingsRow } from "tintora";
import { EXPORTS } from "@/lib/domain/export";
import { repeatAllTours } from "@/app/configuracoes/actions";
import { PageShell } from "@/components/page-shell";
import { AppUpdateSetting } from "@/components/app-update-setting";
import { LanguageSetting } from "@/components/language-setting";
import { FxProviderSetting } from "@/components/fx-provider-setting";
import { BudgetImport, ProfileBackup, ProfileButton, TimeZoneSetting } from "@/components/profile-controls";
import { Tour } from "@/components/tour";
import { TourHelp } from "@/components/tour-help";
import { getProfileName, requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { getLastUpdated } from "@/lib/domain/balances";
import { getExchangeRates, getRatesUpdatedAt } from "@/lib/domain/exchange-rates";
import { getToursSeen } from "@/lib/domain/tour";
import { currentLocale } from "@/lib/locale";
import { appNow, profileTimeZone } from "@/lib/now";
import { formatShortDate } from "@/lib/format";
import { SETTINGS_TOUR_STEPS } from "./tour-steps";
import "./configuracoes.css";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings"))("metaTitle") };
}

export default async function SettingsPage() {
  await connection();
  const [t, desktop, exportT, userId, now, zone, locale] = await Promise.all([
    getTranslations("settings"), getTranslations("desktop"), getTranslations("export"), requireUser(), appNow(), profileTimeZone(), currentLocale(),
  ]);
  const db = getDb()!;
  const [lastUpdated, tours, rates, updatedAt] = await Promise.all([
    getLastUpdated(db, userId), getToursSeen(db, userId), getExchangeRates(db, userId), getRatesUpdatedAt(db, userId),
  ]);
  return (
    <PageShell section="settings" lastUpdated={lastUpdated} tour={!tours.has("settings") && <Tour screen="settings" steps={SETTINGS_TOUR_STEPS} />}>
      <Card as="section" className="section-card settings" aria-labelledby="settings-title">
        <header className="section-card__header page-title">
          <h2 id="settings-title" className="section-card__title">{t("title")}</h2>
          <TourHelp screen="settings" />
        </header>
        <AppUpdateSetting />
        <SettingsRow title={desktop("profile")} description={getProfileName()}><ProfileButton /></SettingsRow>
        <SettingsRow title={desktop("backup")} description={desktop("backupHelp")}><ProfileBackup /></SettingsRow>
        <SettingsRow data-tour="settings-language" title={t("language")} description={t("languageHelp")}><LanguageSetting /></SettingsRow>
        <SettingsRow title={desktop("timeZone")} description={desktop("timeZoneHelp")}><TimeZoneSetting value={zone} /></SettingsRow>
        <SettingsRow title={t("exchangeRates")} description={desktop("offlineRates")}>
          <span className="settings__rates">
            {(["BRL", "USD"] as const).map((currency) => rates[currency] && (
              <span key={currency}>1 € = {new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(rates[currency])} {currency}</span>
            ))}
            {updatedAt ? <small>{t("ratesUpdated", { date: formatShortDate(updatedAt.toISOString().slice(0, 10), locale) })}</small> : <small>{t("ratesNone")}</small>}
          </span>
        </SettingsRow>
        <SettingsRow className="settings__export" title={desktop("fxTitle")} description={desktop("fxHelp")}>
          <FxProviderSetting />
        </SettingsRow>
        <SettingsRow title={desktop("budgetImport")} description={desktop("budgetImportHelp")}><BudgetImport year={now.getFullYear()} /></SettingsRow>
        <SettingsRow className="settings__export" title={exportT("title")} description={exportT("help")}>
          <span className="settings__downloads">
            {EXPORTS.map((kind) => (
              <Button key={kind} as="a" href={`/configuracoes/export/${kind}.csv`} download variant="secondary" size="small">
                {exportT(`labels.${kind}`)}
              </Button>
            ))}
          </span>
        </SettingsRow>
        <SettingsRow title={t("tour")} description={t("tourHelp")}>
          <form action={repeatAllTours}><Button type="submit" variant="secondary" size="small">{t("repeatTour")}</Button></form>
        </SettingsRow>
        <SettingsRow title={desktop("privacy")}><Button as={Link} href="/privacy" variant="secondary" size="small">{desktop("privacy")}</Button></SettingsRow>
      </Card>
    </PageShell>
  );
}
