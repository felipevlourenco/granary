import type { ReactNode } from "react";
import "./over-budget-tag.css";

/**
 * Tintora has no error Tag: same shape as `<Tag size="large">` (its classes),
 * on the destructive color.
 */
export function OverBudgetTag({ children }: { children: ReactNode }) {
  return <span className="tintora-tag tintora-tag--large over-budget-tag">{children}</span>;
}
