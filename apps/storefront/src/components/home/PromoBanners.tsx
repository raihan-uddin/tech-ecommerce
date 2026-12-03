import { cx } from "@technova/ui";
import { IconChevronRight } from "@technova/ui/icons";
import type { ReactNode } from "react";

export interface PromoBanner {
  eyebrow?: string | undefined;
  title: string;
  cta: { label: string; href: string };
  /** Decorative picture in the circle (the linked category's icon until banners carry photos). */
  art: ReactNode;
}

// Figma 198:241 paints each banner in its own campaign gradient; those colours are not palette
// tokens, so the banners use the theme's brand surfaces (designed palettes only, HANDOFF §2).
const SURFACES = [
  "bg-brand-accent text-brand-on-accent",
  "bg-brand-primary-dark text-fg-inverse",
  "bg-surface-dark text-fg-inverse",
];

/**
 * Promo banners (T-01 198:241): up to three in a row, stacked on phones (no mobile frame: built
 * from desktop). The whole banner is one link. Content: client.json `home.promoBanners`.
 */
export function PromoBanners({ label, banners }: { label: string; banners: PromoBanner[] }) {
  if (!banners.length) return null;
  return (
    <section aria-label={label}>
      <ul className="grid gap-4 md:grid-cols-3">
        {banners.map((b, i) => (
          <li
            key={b.cta.href}
            className={cx(
              SURFACES[i % SURFACES.length],
              "relative flex min-h-45 items-center gap-4 rounded-2xl p-7",
              "has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-focus-ring",
            )}
          >
            <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
              {b.eyebrow ? (
                <p className="text-caption font-semibold uppercase">{b.eyebrow}</p>
              ) : null}
              <h2 className="text-h2">{b.title}</h2>
              <a
                href={b.cta.href}
                className="inline-flex items-center gap-1 rounded-md bg-surface-card px-3.5 py-2 text-body font-semibold text-fg-primary outline-none after:absolute after:inset-0 after:rounded-2xl"
              >
                {b.cta.label}
                <IconChevronRight size={16} />
              </a>
            </div>
            <span
              aria-hidden
              className="flex size-24 shrink-0 items-center justify-center rounded-full border-6 border-surface-card/50 bg-surface-card text-brand-primary-text shadow-card md:max-xl:hidden xl:size-35 [&_svg]:size-10 xl:[&_svg]:size-14"
            >
              {b.art}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
