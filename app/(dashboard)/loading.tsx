import { PageHead } from "@/components/page-head";
import { PageShell } from "@/components/page-shell";
import { Skeleton } from "tintora";
import "./dashboard.scss";

// The dashboard in block shapes while the database is read. In this route
// group so other pages never show it. No text; the
// shimmer stops under prefers-reduced-motion (Tintora's Skeleton does that).
export default function Loading() {
  return (
    <PageShell section="dashboard" loading mainClassName="page__rows" ownHead>
      <PageHead section="dashboard">
        <Skeleton width={120} height={40} />
        <Skeleton width={96} height={40} />
      </PageHead>
      <Skeleton height={190} className="section-card skeleton-block" />
      <div className="dashboard-row">
        <Skeleton height={420} className="section-card skeleton-block" />
        <div className="dashboard-row__stack">
          <Skeleton height={260} className="section-card skeleton-block" />
          <Skeleton height={360} className="section-card skeleton-block" />
        </div>
      </div>
      <div className="dashboard-row dashboard-row--result">
        <Skeleton height={420} className="section-card skeleton-block" />
        <Skeleton height={420} className="section-card skeleton-block" />
      </div>
    </PageShell>
  );
}
