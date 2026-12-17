import { PageHead } from "@/components/page-head";
import { PageShell } from "@/components/page-shell";
import { Skeleton } from "tintora";

// The transactions card as one block while the month's rows are read. Without
// this boundary, navigating here waits for the whole server render.
export default function Loading() {
  return (
    <PageShell section="transactions" loading ownHead mainClassName="page__rows">
      <PageHead section="transactions">
        <Skeleton width={320} height={36} />
      </PageHead>
      <Skeleton height={884} className="section-card skeleton-block" />
    </PageShell>
  );
}
