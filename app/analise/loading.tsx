import { PageHead } from "@/components/page-head";
import { PageShell } from "@/components/page-shell";
import { Skeleton } from "tintora";
import "./analise.scss";

// The four sections' shapes while the year is read.
export default function Loading() {
  return (
    <PageShell section="analysis" loading mainClassName="page__rows analise" ownHead>
      <PageHead section="analysis">
        <Skeleton width={96} height={40} />
        <Skeleton width={120} height={40} />
      </PageHead>
      <Skeleton height={360} className="section-card skeleton-block" />
      <Skeleton height={420} className="section-card skeleton-block" />
      <Skeleton height={420} className="section-card skeleton-block" />
      <Skeleton height={360} className="section-card skeleton-block" />
    </PageShell>
  );
}
