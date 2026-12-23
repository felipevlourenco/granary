import { PageHead } from "@/components/page-head";
import { PageShell } from "@/components/page-shell";
import { Skeleton } from "tintora";
import "@/components/page-skeleton.scss";

// The head, the year's band and the budget card while the month is read. Without
// this boundary, navigating here waits for the whole server render.
export default function Loading() {
  return (
    <PageShell section="budget" mainClassName="page__rows page-skeleton page-skeleton--budget" loading ownHead>
      <PageHead section="budget">
        <Skeleton className="page-skeleton__year" />
        <Skeleton className="page-skeleton__view" />
      </PageHead>
      <Skeleton className="section-card skeleton-block page-skeleton__band" />
      <Skeleton height={766} className="section-card skeleton-block" />
    </PageShell>
  );
}
