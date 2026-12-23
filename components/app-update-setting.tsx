"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { Button, SettingsRow } from "tintora";
import type { AppUpdateStatus } from "./profile-controls";

export function AppUpdateSetting() {
  const t = useTranslations("desktop.appUpdates");
  const [version, setVersion] = useState<string>();
  const [status, setStatus] = useState<AppUpdateStatus>();
  const [requesting, start] = useTransition();

  useEffect(() => {
    const bridge = window.granary;
    if (!bridge) return;
    let active = true;
    let hasStatusEvent = false;
    const unsubscribe = bridge.onAppUpdateStatus((next) => {
      hasStatusEvent = true;
      setStatus(next);
    });
    void bridge.appUpdateInfo().then((info) => {
      if (!active) return;
      if ("version" in info) {
        setVersion(info.version);
        if (!hasStatusEvent) setStatus(info.status);
      } else if (!hasStatusEvent) {
        setStatus("unavailable");
      }
    }).catch(() => { if (active && !hasStatusEvent) setStatus("unavailable"); });
    return () => { active = false; unsubscribe(); };
  }, []);

  const busy = requesting || status === "checking" || status === "downloading";
  return (
    <SettingsRow
      title={t("title")}
      description={
        <>
          {version && <span>{t("version", { version })}</span>}
          <span className="settings__update-status" role="status">
            {status && status !== "idle" && t(status)}
          </span>
        </>
      }
    >
      <Button
        variant="secondary"
        size="small"
        loading={busy}
        disabled={busy || !status || status === "unavailable" || status === "ready"}
        onClick={() => start(async () => {
          try {
            const result = await window.granary?.checkAppUpdate();
            if (!result?.ok) setStatus("unavailable");
          } catch { setStatus("failed"); }
        })}
      >
        {t("check")}
      </Button>
    </SettingsRow>
  );
}
