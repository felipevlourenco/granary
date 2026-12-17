import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Card, Tag } from "tintora";
import type { Locale } from "@/i18n/locales";
import type { DiagnosisReport } from "@/lib/domain/analysis";
import { DIAGNOSIS, type Verdict } from "@/lib/domain/diagnosis";
import { formatEuro } from "@/lib/format";
import "./analysis-diagnosis.scss";

// The plan itself is off (accent), worth a look (neutral), or fine (success). The words say which; colour only repeats it.
const ACCENT: Verdict[] = ["season", "base", "recent"];

/**
 * "What to adjust": per category, whether the budget or the spending is the problem, and what to do. It only suggests
 * (nothing is written): each suggestion links to the category's row in Budget's year grid, where the plan is edited.
 */
export function AnalysisDiagnosis({ report, year, colors }: { report: DiagnosisReport; year: number; colors: Record<string, string> }) {
  const t = useTranslations("analysis");
  const locale = useLocale() as Locale;

  return (
    <Card className="section-card analysis-diagnosis">
      {!report.enough ? (
        <p className="analysis-diagnosis__empty">{t("diagnosisFew", { count: report.months, year: String(year), min: DIAGNOSIS.minMonths })}</p>
      ) : (
        <ul className="analysis-diagnosis__list">
          {report.rows.map((row) => {
            const { verdict, suggestionCents } = row.diagnosis;
            return (
              <li key={row.categoryId} className="analysis-diagnosis__row">
                <span className="analysis-diagnosis__name">
                  <span className="analysis-diagnosis__dot" style={{ background: colors[row.group] }} />
                  {row.subgroup}
                </span>
                <span className="analysis-diagnosis__verdict">
                  <Tag variant={verdict === "ok" ? "success" : "neutral"} size="large" className={ACCENT.includes(verdict) ? "analysis-diagnosis__tag--accent" : undefined}>
                    {t(`verdict.${verdict}`)}
                  </Tag>
                </span>
                <span className="analysis-diagnosis__advice">{t(`advice.${verdict}`, { amount: formatEuro(suggestionCents ?? 0, locale), count: DIAGNOSIS.recentMonths })}</span>
                {verdict !== "ok" && (
                  <Link className="analysis-diagnosis__link" href={`/budget?year=${year}#categoria-${row.categoryId}`}>
                    {t("seeBudget")}
                    <span className="visually-hidden">: {row.subgroup}</span>
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
