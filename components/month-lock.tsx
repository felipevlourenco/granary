/** A padlock (inline SVG, the text colour). With a `label` it names the closed state for screen readers; without, it is decorative. */
export function MonthLock({ label }: { label?: string }) {
  return (
    <span title={label}>
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <rect x="3" y="7" width="10" height="7" rx="1.5" />
        <path d="M5 7V5a3 3 0 0 1 6 0v2" />
      </svg>
      {label && <span className="visually-hidden">{label}</span>}
    </span>
  );
}
