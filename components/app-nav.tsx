"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useId, useState } from "react";
import { Drawer, IconButton } from "tintora";

const SECTIONS = [
  { href: "/", key: "dashboard" },
  { href: "/transactions", key: "transactions" },
  { href: "/documents", key: "documents" },
  { href: "/budget", key: "budget" },
  { href: "/analise", key: "analysis" },
  { href: "/cartoes", key: "cards" },
  { href: "/investimentos", key: "investments" },
  { href: "/cadastros", key: "setup" },
  { href: "/configuracoes", key: "settings" },
] as const;

const lines = (d: string) => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

/**
 * The section links. The current one comes from the URL, so loading and error screens can show the nav too.
 * From a tablet up they are a row in the header; below it a burger opens them in a drawer, with `updated` under them.
 */
export function AppNav({ updated }: { updated?: ReactNode }) {
  const path = usePathname();
  const t = useTranslations("shell");
  const [open, setOpen] = useState(false);
  const drawer = useId();
  const links = (onPick?: () => void) =>
    SECTIONS.map(({ href, key }) => (
      <Link key={href} href={href} className="app-nav__link press-feedback" onClick={onPick} aria-current={(href === "/" ? path === "/" : path.startsWith(href)) ? "page" : undefined}>
        {t(key)}
      </Link>
    ));
  return (
    <>
      <IconButton className="app-burger" icon={lines("M4 7h16M4 12h16M4 17h16")} aria-label={t("openMenu")} aria-expanded={open} aria-controls={drawer} onClick={() => setOpen(true)} />
      <nav aria-label={t("sections")} className="app-nav">
        {links()}
      </nav>
      {/* A modal <dialog>: focus is trapped in it, Esc and the backdrop close it, and focus goes back to the burger. */}
      <Drawer id={drawer} open={open} onClose={() => setOpen(false)} from="left" width={320} aria-label={t("menu")} className="app-drawer">
        <div className="app-drawer__body">
          <IconButton className="app-drawer__close" icon={lines("M6 6l12 12M18 6L6 18")} aria-label={t("closeMenu")} onClick={() => setOpen(false)} />
          <nav aria-label={t("sections")} className="app-drawer__nav">
            {links(() => setOpen(false))}
          </nav>
          {updated && <div className="app-drawer__updated">{updated}</div>}
        </div>
      </Drawer>
    </>
  );
}
