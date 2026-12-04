import { buttonClasses, cx } from "@technova/ui";
import { IconChevronRight } from "@technova/ui/icons";

/** One hero slide. Payload (issue 574) supplies these later; until then the home page builds one. */
export interface HeroSlide {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  cta: { label: string; href: string };
}

/** A side campaign banner next to the slider. */
export interface HeroBanner {
  eyebrow?: string;
  title: string;
  cta: { label: string; href: string };
}

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
// Figma 198:8: dark navy with a brand-primary glow from the left.
const panel = "bg-surface-dark bg-linear-to-r from-brand-primary/35 to-transparent text-fg-inverse";

/**
 * Hero A (246:14418 as used in T-01 198:7): main slide + up to two side banners; one column below
 * lg (TM-01). Server-rendered text, so the title is the LCP element and needs no image or JS.
 * Rotation and slide tabs come with more than one slide (Payload hero, issue 137).
 */
export function Hero({ slide, banners }: { slide: HeroSlide; banners: HeroBanner[] }) {
  return (
    <section className="grid gap-4 lg:grid-cols-3">
      <div
        className={cx(
          panel,
          "flex flex-col justify-center gap-3.5 rounded-2xl px-6 py-10 lg:col-span-2 lg:min-h-110 lg:px-12",
        )}
      >
        {slide.eyebrow ? (
          <p className="self-start rounded-full bg-brand-accent px-3 py-1 text-caption font-semibold text-brand-on-accent">
            {slide.eyebrow}
          </p>
        ) : null}
        <h1 className="max-w-140 text-h1 lg:text-display">{slide.title}</h1>
        {slide.subtitle ? (
          <p className="max-w-140 text-body-lg text-fg-inverse-muted">{slide.subtitle}</p>
        ) : null}
        <p className="mt-1">
          <a href={slide.cta.href} className={buttonClasses({ size: "lg", className: focus })}>
            {slide.cta.label}
          </a>
        </p>
      </div>
      {banners.length ? (
        <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-1">
          {banners.map((b, i) => (
            <li
              key={b.cta.href}
              className={cx(
                i % 2
                  ? panel
                  : "bg-brand-primary-dark bg-linear-to-r from-brand-primary/35 to-transparent text-fg-inverse",
                "relative flex flex-col justify-center gap-1.5 rounded-2xl px-6 py-8",
              )}
            >
              {b.eyebrow ? (
                <p className="text-caption font-semibold uppercase">{b.eyebrow}</p>
              ) : null}
              <h2 className="text-h2">{b.title}</h2>
              <a
                href={b.cta.href}
                className={cx(
                  "inline-flex items-center gap-1 text-body font-semibold after:absolute after:inset-0 after:rounded-2xl",
                  focus,
                )}
              >
                {b.cta.label}
                <IconChevronRight size={16} />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
