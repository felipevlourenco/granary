import { type RefObject, useLayoutEffect, useTransition } from "react";

// Several controls can update the same results. Keep the region busy until
// the last pending control settles, including a search with a queued change.
const pendingResults = new WeakMap<HTMLElement, number>();

export function useQueryTransition(control: RefObject<HTMLElement | null>, queued = false) {
  const [isPending, startTransition] = useTransition();
  const busy = queued || isPending;

  useLayoutEffect(() => {
    if (!busy) return;
    const region = control.current?.closest("main");
    if (!region) return;

    pendingResults.set(region, (pendingResults.get(region) ?? 0) + 1);
    region.setAttribute("data-pending", "");
    region.setAttribute("aria-busy", "true");

    return () => {
      const count = pendingResults.get(region) ?? 1;
      if (count > 1) {
        pendingResults.set(region, count - 1);
      } else {
        pendingResults.delete(region);
        region.removeAttribute("data-pending");
        region.removeAttribute("aria-busy");
      }
    };
  }, [busy, control]);

  return startTransition;
}
