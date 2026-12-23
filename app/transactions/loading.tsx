import { PageHead } from "@/components/page-head";
import { PageShell } from "@/components/page-shell";
import { Skeleton } from "tintora";
import "@/components/page-skeleton.scss";

// The head, the month's band and the list card while the rows are read. Without
// this boundary, navigating here waits for the whole server render.
export default function Loading() {
  return (
    <PageShell section="transactions" loading ownHead mainClassName="page__rows page-skeleton">
      <PageHead section="transactions">
        <Skeleton className="page-skeleton__period" />
        <div className="page-skeleton__actions">
          <Skeleton className="page-skeleton__search" />
          <Skeleton className="page-skeleton__new" />
        </div>
      </PageHead>
      <Skeleton className="section-card skeleton-block page-skeleton__band" />
      <Skeleton height={884} className="section-card skeleton-block" />
    </PageShell>
  );
}
