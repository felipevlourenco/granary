"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, useSyncExternalStore } from "react";
import { IconButton, Modal } from "tintora";
import { SHORTCUTS, type ShortcutPage, keyLabel } from "@/lib/shortcuts";
import "./shortcuts-legend.scss";

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/** The "Atalhos" button (wide screens) and its panel of the page's keys; `?` opens it too. */
export function ShortcutsLegend({ page }: { page: ShortcutPage }) {
  const t = useTranslations("shortcuts");
  const [open, setOpen] = useState(false);
  // ⌘ or Ctrl: known only in the browser, so the server render says Ctrl.
  const mac = useSyncExternalStore(
    () => () => {},
    () => /Mac|iPhone|iPad/.test(navigator.platform),
    () => false,
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
      if (!window.matchMedia("(min-width: 900px)").matches) return;
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <span className="shortcuts-legend__button">
        <IconButton
          icon={
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true">
              <circle cx="10" cy="10" r="7.25" stroke="currentColor" strokeWidth="1.6" />
              <path d="M7.9 8a2.2 2.2 0 1 1 3.3 1.9c-.8.5-1.2.9-1.2 1.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <circle cx="10" cy="14.2" r=".95" fill="currentColor" />
            </svg>
          }
          size="small" // the compass's, which it sits beside in the page head
          aria-label={t("button")}
          onClick={() => setOpen(true)}
        />
      </span>
      <Modal open={open} onClose={() => setOpen(false)} size="md" title={t("button")} closeLabel={t("close")}>
        <dl className="shortcuts-legend__list">
          {SHORTCUTS[page].map((s) => (
            <div key={s.does}>
              <dt>
                {s.keys.map((k) => (
                  <kbd key={k}>{k === "type" || k === "doubleClick" ? t(k) : keyLabel(k, mac)}</kbd>
                ))}
              </dt>
              <dd>{t(s.does)}</dd>
            </div>
          ))}
        </dl>
      </Modal>
    </>
  );
}
