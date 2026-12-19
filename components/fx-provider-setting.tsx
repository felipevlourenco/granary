"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "tintora";
import type { FxStatus } from "./profile-controls";

export function RefreshOnFxUpdate() {
  const router = useRouter();
  useEffect(() => window.granary?.onFxUpdated((_status, changed) => {
    if (changed) router.refresh();
  }), [router]);
  return null;
}

export function FxProviderSetting() {
  const t = useTranslations("desktop");
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<FxStatus>();
  const [notice, setNotice] = useState("");
  const [pending, start] = useTransition();

  useEffect(() => {
    const bridge = window.granary;
    if (!bridge) return;
    let mounted = true;
    const unsubscribe = bridge.onFxUpdated(setStatus);
    void bridge.fxStatus().then((next) => {
      if (mounted && "configured" in next) setStatus(next);
    }).catch(() => { if (mounted) setNotice(t("fxSaveFailed")); });
    return () => { mounted = false; unsubscribe(); };
  }, [t]);

  function save(key: string | null) {
    setNotice("");
    start(async () => {
      try {
        const result = await window.granary?.setFxKey(key);
        if (result?.status) setStatus(result.status);
        if (result?.ok) {
          if (input.current) input.current.value = "";
          setNotice(t(key === null ? "fxRemoved" : "fxSaved"));
        } else {
          setNotice(t(result?.error === "invalidKey" ? "fxInvalidKey"
            : result?.error === "secureStorage" ? "fxSecureStorage" : "fxSaveFailed"));
        }
      } catch { setNotice(t("fxSaveFailed")); }
    });
  }

  const failure = status?.failure && t(status.failure === "secureStorage" ? "fxSecureStorage"
    : status.failure === "providerRejected" ? "fxRejected" : "fxRefreshFailed");
  return (
    <form className="settings__import" method="post" autoComplete="off" onSubmit={(event) => {
      event.preventDefault();
      if (input.current) save(input.current.value.trim());
    }}>
      <label htmlFor="fx-provider-key">{t("fxKey")}</label>
      <input id="fx-provider-key" ref={input} type="password" autoComplete="off" spellCheck={false} required maxLength={128}
        placeholder={status?.configured ? t("fxConfigured") : undefined} disabled={pending || !status} />
      <Button type="submit" variant="secondary" size="small" loading={pending} disabled={!status}>{t("fxSave")}</Button>
      {status?.configured && <Button type="button" variant="secondary" size="small" disabled={pending} onClick={() => save(null)}>{t("fxRemove")}</Button>}
      {(notice || failure) && <small role="status">{notice}{failure && failure !== notice && (notice ? " " : "") + failure}</small>}
    </form>
  );
}
