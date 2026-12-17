import { PageHead } from "@/components/page-head";
import { PageShell } from "@/components/page-shell";
import { Skeleton } from "tintora";

// The head, and the budget card as one block while the month is read. Without
// this boundary, navigating here waits for the whole server render.
export default function Loading() {
  return (
    <PageShell section="budget" mainClassName="page__rows" loading ownHead>
      <PageHead section="budget">
        <Skeleton width={104} height={36} />
      </PageHead>
      <Skeleton height={766} className="section-card skeleton-block" />
    </PageShell>
  );
}
