"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { IconButton } from "tintora";
import { repeatTour } from "@/app/tour-actions";
import type { TourScreen } from "@/lib/domain/tour";

// A compass: not a "?", which is the keyboard shortcuts button's on the screens that have one.
const Compass = () => (
  <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true">
    <circle cx="10" cy="10" r="7.25" stroke="currentColor" strokeWidth="1.6" />
    <path d="M12.9 7.1 11.3 11.3 7.1 12.9 8.7 8.7z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>
);

/** The compass in a card's header (T137): shows that screen's tour again, and only that one's. */
export function TourHelp({ screen }: { screen: TourScreen }) {
  const t = useTranslations("tour");
  const [pending, restart] = useTransition();
  return <IconButton icon={<Compass />} size="small" aria-label={t("help")} disabled={pending} onClick={() => restart(() => repeatTour(screen))} />;
}
