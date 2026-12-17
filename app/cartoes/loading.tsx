import { PageShell } from "@/components/page-shell";
import { Skeleton } from "tintora";

// The bill as one block while it's read, like Lançamentos.
export default function Loading() {
  return (
    <PageShell section="cards" loading>
      <Skeleton height={130} className="section-card skeleton-block" />
    </PageShell>
  );
}
