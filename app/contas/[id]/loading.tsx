import { PageShell } from "@/components/page-shell";
import { Skeleton } from "tintora";

export default function Loading() {
  return (
    <PageShell section="account" loading>
      <Skeleton height={450} className="section-card skeleton-block" />
    </PageShell>
  );
}
