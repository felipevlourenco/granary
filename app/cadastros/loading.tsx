import { PageShell } from "@/components/page-shell";
import { Skeleton } from "tintora";

// The Cadastros card as one block while the accounts are read.
export default function Loading() {
  return (
    <PageShell section="setup" loading>
      <Skeleton height={450} className="section-card skeleton-block" />
    </PageShell>
  );
}
