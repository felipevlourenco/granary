import { PageShell } from "@/components/page-shell";
import { Skeleton } from "tintora";

// The list as one block while it is read, like the other pages.
export default function Loading() {
  return (
    <PageShell section="documents" loading>
      <Skeleton height={420} className="section-card skeleton-block" />
    </PageShell>
  );
}
