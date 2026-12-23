"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Button } from "tintora";
import { setTimeZone } from "@/app/configuracoes/actions";

type DesktopResult = { ok?: boolean; error?: string; cancelled?: boolean; count?: number };
export type FxFailure = "secureStorage" | "providerRejected" | "refreshFailed";
export type FxStatus = { configured: boolean; failure?: FxFailure };
export type AppUpdateStatus = "idle" | "checking" | "downloading" | "current" | "ready" | "failed" | "unavailable";

declare global {
  interface Window {
    granary?: {
      profile(): Promise<{ name?: string; kind?: "local" | "demo" }>;
      manageProfiles(): Promise<DesktopResult>;
      onResume(callback: () => void): () => void;
      saveBackup(): Promise<DesktopResult>;
      importBudget(year: number): Promise<DesktopResult>;
      appUpdateInfo(): Promise<{ version: string; status: AppUpdateStatus } | { error: string }>;
      checkAppUpdate(): Promise<DesktopResult>;
      onAppUpdateStatus(callback: (status: AppUpdateStatus) => void): () => void;
      fxStatus(): Promise<FxStatus | { error: string }>;
      setFxKey(key: string | null): Promise<DesktopResult & { status?: FxStatus }>;
      onFxUpdated(callback: (status: FxStatus, ratesChanged: boolean) => void): () => void;
    };
  }
}

export function ProfileButton({ showName = false }: { showName?: boolean }) {
  const t = useTranslations("desktop");
  const [name, setName] = useState<string>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (showName) void window.granary?.profile().then((profile) => setName(profile.name)).catch(() => setError(true));
  }, [showName]);
  return (
    <>
      <Button variant="secondary" size="small" aria-label={t("manage")} title={t("manage")} onClick={async () => {
        try {
          const result = await window.granary?.manageProfiles();
          setError(!result || Boolean(result.error));
        } catch { setError(true); }
      }}>{name ?? t("manage")}</Button>
      {error && <small role="alert">{t("unavailable")}</small>}
    </>
  );
}

export function BudgetImport({ year }: { year: number }) {
  const t = useTranslations("desktop");
  const router = useRouter();
  const [notice, setNotice] = useState("");
  const [pending, start] = useTransition();
  return (
    <form className="settings__import" onSubmit={(event) => {
      event.preventDefault();
      const selectedYear = Number(new FormData(event.currentTarget).get("year"));
      setNotice("");
      start(async () => {
        try {
          const result = await window.granary?.importBudget(selectedYear);
          if (result?.cancelled) return;
          if (result?.count !== undefined) {
            setNotice(t("budgetImported", { count: result.count }));
            router.refresh();
          } else {
            const key = result?.error;
            setNotice(t(key === "existing" ? "budgetExists" : key === "closed" ? "budgetClosed" : key === "year" ? "budgetWrongYear" : "importError"));
          }
        } catch { setNotice(t("importError")); }
      });
    }}>
      <input type="number" min={1900} max={2100} required name="year" defaultValue={year} aria-label={t("budgetYear")} />
      <Button type="submit" variant="secondary" size="small" loading={pending}>{t("chooseCSV")}</Button>
      {notice && <small role="status">{notice}</small>}
    </form>
  );
}

export function ProfileBackup() {
  const t = useTranslations("desktop");
  const [notice, setNotice] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="settings__import">
      <Button variant="secondary" size="small" loading={pending} onClick={() => {
        setNotice("");
        start(async () => {
          try {
            const result = await window.granary?.saveBackup();
            if (!result?.cancelled) setNotice(t(result?.ok ? "backupSaved" : "backupError"));
          } catch { setNotice(t("backupError")); }
        });
      }}>{t("backupSave")}</Button>
      {notice && <small role="status">{notice}</small>}
    </div>
  );
}

export function TimeZoneSetting({ value }: { value: string | null }) {
  const t = useTranslations("desktop");
  const locale = useLocale();
  const router = useRouter();
  const [notice, setNotice] = useState("");
  const [pending, start] = useTransition();
  return (
    <form className="settings__import" onSubmit={(event) => {
      event.preventDefault();
      const zone = new FormData(event.currentTarget).get("zone");
      if (typeof zone !== "string") return;
      start(async () => {
        if (await setTimeZone(zone)) {
          setNotice(t("timeZoneSaved"));
          router.refresh();
        } else setNotice(t("timeZoneInvalid"));
      });
    }}>
      <input name="zone" defaultValue={value ?? ""} list="profile-time-zones" maxLength={100} aria-label={t("timeZone")} placeholder={t("deviceZone")} />
      <datalist id="profile-time-zones" lang={locale}>
        {Intl.supportedValuesOf("timeZone").map((zone) => <option key={zone} value={zone} />)}
      </datalist>
      <Button type="submit" variant="secondary" size="small" loading={pending}>{t("save")}</Button>
      {notice && <small role="status">{notice}</small>}
    </form>
  );
}
