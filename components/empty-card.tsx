import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, EmptyState } from "tintora";
import "./empty-card.css";

export const InboxIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 12h-6l-2 3h-4l-2-3H2" />
    <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
  </svg>
);

/** A page with nothing to show: what is missing, what to do, and one button when there is a next step. */
export function EmptyCard({ title, description, action }: { title: string; description: React.ReactNode; action?: React.ReactNode }) {
  return (
    <EmptyState
      className="empty-card"
      icon={<InboxIcon />}
      title={title}
      description={description}
      action={action}
    />
  );
}

/** The empty card's button when the next step is another page. */
export function EmptyLink({ href, label }: { href: string; label: string }) {
  return (
    <Button as={Link} href={href} variant="primary">
      {label}
    </Button>
  );
}

/** No database to read: a setup problem of whoever runs the app, so it speaks of the import. */
export function SetupHelp() {
  const t = useTranslations("empty");
  return <EmptyCard title={t("noDataTitle")} description={t("desktopDataText")} />;
}

/** A person with a database but nothing in it yet: the next step is theirs, in the app. */
export function FirstRun({ next }: { next: "transactions" | "cadastros" }) {
  const t = useTranslations("empty");
  return next === "transactions" ? (
    <EmptyCard title={t("firstTitle")} description={t("firstText")} action={<EmptyLink href="/transactions" label={t("firstAction")} />} />
  ) : (
    <EmptyCard title={t("categoriesTitle")} description={t("categoriesText")} action={<EmptyLink href="/cadastros" label={t("categoriesAction")} />} />
  );
}
