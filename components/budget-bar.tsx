import "./budget-bar.scss";

/** Positions on the track, in %. `plan` and `today` are null when there is no tick to draw. */
export function barSegments(spentCents: number, plannedCents: number, scaleCents: number, todayShare?: number) {
  const spent = Math.max(spentCents, 0);
  const planned = Math.max(plannedCents, 0);
  const scale = scaleCents > 0 ? scaleCents : Math.max(spent, planned, 1);
  const at = (cents: number) => Math.min((cents / scale) * 100, 100);
  return {
    fill: at(Math.min(spent, planned)),
    over: at(spent) - at(Math.min(spent, planned)),
    plan: planned > 0 ? at(planned) : null,
    today: planned > 0 && todayShare !== undefined ? at(planned * todayShare) : null,
  };
}

/** What a month row says against its plan: null with no plan and nothing spent, else how far past the plan it went (0 when it did not). */
export function monthSpend(plannedCents: number, spentCents: number) {
  if (plannedCents <= 0 && spentCents <= 0) return null;
  return { over: Math.max(spentCents - Math.max(plannedCents, 0), 0) };
}

interface Props {
  spentCents: number;
  plannedCents: number;
  scaleCents: number; // what the whole track stands for, so rows of a list compare
  todayShare?: number; // share of the month gone, 0 to 1
  size: "hero" | "group" | "row" | "sub";
  income?: boolean; // going past the plan is good news: the overshoot is not red
  label?: string; // left out when the row already writes the numbers
}

/** Spent against plan: ink up to the plan, red past it. */
export function BudgetBar({ spentCents, plannedCents, scaleCents, todayShare, size, income, label }: Props) {
  const { fill, over, plan, today } = barSegments(spentCents, plannedCents, scaleCents, todayShare);
  return (
    <div className={`budget-bar budget-bar--${size}${income ? " budget-bar--income" : ""}`} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      <span className="budget-bar__track">
        <span className="budget-bar__fill" style={{ width: `${fill}%` }} />
        <span className="budget-bar__over" style={{ width: `${over}%` }} />
      </span>
      {plan !== null && <span className="budget-bar__tick" style={{ left: `${plan}%` }} />}
      {today !== null && <span className="budget-bar__tick budget-bar__tick--today" style={{ left: `${today}%` }} />}
    </div>
  );
}
