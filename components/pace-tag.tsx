import { useTranslations } from "next-intl";
import { Tag } from "tintora";
import type { PaceStatus } from "@/lib/domain/pace";
import { OverBudgetTag } from "./over-budget-tag";
import "./pace-tag.scss";

/** Where a category stands this month, in words; the colour only repeats it. */
export function PaceTag({ status }: { status: PaceStatus }) {
  const label = useTranslations("analysis.status")(status);
  if (status === "over") return <OverBudgetTag>{label}</OverBudgetTag>;
  return (
    <Tag variant={status === "ok" ? "success" : "neutral"} size="large" className={status === "ahead" ? "pace-tag--ahead" : undefined}>
      {label}
    </Tag>
  );
}
