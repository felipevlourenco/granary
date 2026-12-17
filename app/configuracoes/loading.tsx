import { PageShell } from "@/components/page-shell";
import { Skeleton } from "tintora";

export default function Loading() {
  return (
    <PageShell section="settings" loading>
      <Skeleton height={220} className="section-card skeleton-block" />
    </PageShell>
  );
}
