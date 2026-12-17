import "./section-header.scss";

/** A section's h2 and its one-line description, on the page background above the section's card. `id` labels the section. */
export function SectionHeader({ id, title, description }: { id: string; title: string; description?: string }) {
  return (
    <header className="section-header">
      <h2 id={id} className="section-header__title">
        {title}
      </h2>
      {description && <p className="section-header__description">{description}</p>}
    </header>
  );
}
