import { Card } from "tintora";
import "./summary-band.scss";

export interface SummaryCell {
  label: string;
  figure: string; // formatted by the caller, sign included: colour alone never says it
  note: string;
  tone?: "income" | "expense" | "negative" | "muted"; // a money-* class of globals.scss
}

/** One card of headline figures, side by side from a tablet up. `label` names the section. */
export function SummaryBand({ label, cells }: { label: string; cells: SummaryCell[] }) {
  return (
    <Card as="section" className="section-card summary-band" aria-label={label}>
      <dl className="summary-band__cells">
        {cells.map((cell) => (
          <div key={cell.label} className="summary-band__cell">
            <dt className="summary-band__caption">{cell.label}</dt>
            <dd className={cell.tone ? `summary-band__figure money-${cell.tone}` : "summary-band__figure"}>{cell.figure}</dd>
            <dd className="summary-band__caption">{cell.note}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
