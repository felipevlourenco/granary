"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { UpdatedAt } from "./header";
import { TourHelp } from "./tour-help";
import "./page-head.scss";

interface Props {
  section: "dashboard" | "transactions" | "budget" | "analysis"; // names the page, and whose tour the compass repeats
  lastUpdated?: string | null;
  tour?: boolean;
  help?: ReactNode; // beside the compass
  children?: ReactNode; // the selects and actions
}

/**
 * The page's visible title, with its controls. Pair it with PageShell's `ownHead`.
 * A client component, so loading.tsx translates from the provider: on the server that reads the request, outside any Suspense.
 */
export function PageHead({ section, lastUpdated, tour, help, children }: Props) {
  const t = useTranslations("shell");
  return (
    <div className={`page-head page-head--${section}`}>
      <div>
        <div className="page-head__heading">
          <h1 className="page-head__title">{t(section)}</h1>
          {tour && <TourHelp screen={section} />}
          {help}
        </div>
        {lastUpdated && <UpdatedAt date={lastUpdated} />}
      </div>
      {children && <div className="page-head__controls">{children}</div>}
    </div>
  );
}
