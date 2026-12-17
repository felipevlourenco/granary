import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton } from "tintora";
import type { Locale } from "@/i18n/locales";
import { formatShortDate } from "@/lib/format";
import { AppNav } from "./app-nav";
import { ProfileButton } from "./profile-controls";
import { ReminderBell } from "./reminder-bell";
import "./header.scss";

/** The logo and wordmark link back to the dashboard. */
export function Wordmark() {
  return (
    <Link href="/" className="wordmark">
      {/* Logo mark, decorative: the text already names the app. Colored via currentColor. */}
      <svg className="wordmark__mark" viewBox="10 10 44 44" aria-hidden="true" focusable="false">
        <path
          d="M44.26 21.72A16 16 0 1 0 48 32H40C36 32 35 38 30 38"
          fill="none"
          stroke="currentColor"
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      Granary
    </Link>
  );
}

interface Props {
  lastUpdated: string | null;
}

function Shell({ end }: { end?: React.ReactNode }) {
  return (
    <header className="app-header">
      <div className="app-header__brand">
        <Wordmark />
        <AppNav updated={end} />
      </div>
      <div className="app-header__end">
        {end && <div className="app-header__updated">{end}</div>}
        <ReminderBell />
        <ProfileButton showName />
      </div>
    </header>
  );
}

export function UpdatedAt({ date }: { date: string }) {
  const t = useTranslations("shell");
  const locale = useLocale() as Locale;
  return <p className="updated-at">{t.rich("updatedAt", { date: formatShortDate(date, locale), time: (chunks) => <time dateTime={date}>{chunks}</time> })}</p>;
}

/** Logo mark, wordmark and the section links, the date of the most recent transaction when there is data, and Sair. */
export function Header({ lastUpdated }: Props) {
  return <Shell end={lastUpdated && <UpdatedAt date={lastUpdated} />} />;
}

/** The same header while the page's data is read: the date is a block, the nav and the avatar stay. */
export function LoadingHeader({ date = true }: { date?: boolean }) {
  return <Shell end={date && <Skeleton width={140} />} />;
}
