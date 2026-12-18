"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { Header, LoadingHeader } from "./header";
import "./page-shell.scss";

type Section = "dashboard" | "transactions" | "budget" | "analysis" | "cards"
  | "documents" | "investments" | "setup" | "settings" | "account" | "signInTitle";

interface PageShellProps {
  section?: Section;
  title?: string;
  lastUpdated?: string | null;
  mainClassName?: string;
  loading?: boolean;
  standalone?: boolean;
  tour?: ReactNode;
  ownHead?: boolean; // the page draws its title and date itself (PageHead)
  children?: ReactNode;
}

export function PageShell({ section, title, lastUpdated = null, mainClassName, loading, standalone, tour, ownHead, children }: PageShellProps) {
  const t = useTranslations("shell");
  const desktop = useTranslations("desktop");
  const [readOnly, setReadOnly] = useState<boolean>();
  useEffect(() => {
    let cancelled = false;
    const profile = window.granary?.profile();
    if (!profile) return;
    void profile.then(({ kind }) => {
      if (!cancelled) setReadOnly(kind === "mirror");
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  // <html lang> is the default until <HtmlLang> runs (the root layout is a static shell and cannot know the person's language),
  // so the page marks its own language: screen readers get it from the streamed HTML, before any script.
  const lang = useLocale();
  const heading = title ?? (section && t(section));

  const content = (
    <>
      <a className="skip-link" href="#main" lang={standalone ? lang : undefined}>{t("skipToContent")}</a>
      {!standalone && (loading ? <LoadingHeader date={!ownHead} /> : <Header lastUpdated={ownHead ? null : lastUpdated} />)}
      <main
        id="main"
        lang={standalone ? lang : undefined}
        tabIndex={-1}
        className={mainClassName}
        aria-busy={loading || undefined}
        aria-label={loading ? t("loading") : undefined}
      >
        {heading && !ownHead && <h1 className="visually-hidden">{heading}</h1>}
        {readOnly && <p className="mirror-notice">{desktop("readOnlyMirror")}</p>}
        {children}
      </main>
      {!readOnly && tour}
    </>
  );
  return standalone ? content : <div className="page" lang={lang}>{content}</div>;
}
