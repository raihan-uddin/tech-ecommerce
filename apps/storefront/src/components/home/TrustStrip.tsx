import type { serviceHighlights } from "../highlights.ts";

/**
 * Trust strip (T-01 198:91): the store's service highlights in one card under the category
 * tiles; two columns on phones (no mobile frame: built from desktop). The claims come from admin
 * settings (components/highlights.ts), never from the design's sample copy.
 */
export function TrustStrip({
  label,
  items,
}: {
  /** Accessible name of the section. */
  label: string;
  items: ReturnType<typeof serviceHighlights>;
}) {
  if (!items.length) return null;
  return (
    <section
      aria-label={label}
      // The footer hides its own highlight band on a page that shows this strip (Footer.tsx).
      data-trust-strip
      className="rounded-card border border-line-default bg-surface-card px-4 py-5 lg:px-8"
    >
      <ul className="grid grid-cols-2 gap-x-4 gap-y-5 lg:flex lg:justify-between">
        {items.map((h) => (
          <li key={h.title} className="flex items-center gap-3">
            <span className="shrink-0 text-brand-primary-text">
              <h.Icon size={24} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-body font-semibold text-fg-primary">{h.title}</span>
              {h.text ? <span className="text-caption text-fg-secondary">{h.text}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
