import { buttonClasses, cx } from "@technova/ui";
import Image from "next/image";
import type { Locale } from "next-intl";
import type { serviceHighlights } from "../highlights.ts";
import { SearchForm, type HeaderT } from "../shell/Header.tsx";
import {
  ArtworkLink,
  artworkName,
  focus,
  isArtwork,
  outlined,
  type HeroSlide,
  type Link,
} from "./HeroParts.tsx";

/**
 * Hero B (Figma 246:14460; desktop frame only, tablet and phone are built from it): one offer on
 * a scene, search first, shortcuts, and the trust row under it. Everything it says is the shop's
 * own: the first slide of hero A (client.json `home.heroSlides`), the other slides as shortcuts,
 * the header's search (same form, suggestions and results page) and the service highlights from
 * admin settings. The scene is the slide's product photo until the shop has a scene photo of its
 * own. Figma's "price in 30 seconds" button waits for the Package Builder.
 */
export function HeroB({
  slides,
  locale,
  tHeader,
  searchLabel,
  shortcutsLabel,
  showroom,
  trustLabel,
  trust,
}: {
  slides: HeroSlide[];
  locale: Locale;
  tHeader: HeaderT;
  /** Accessible name of the hero's search, apart from the header's. */
  searchLabel: string;
  /** Accessible name of the shortcut links. */
  shortcutsLabel: string;
  /** "Visit our showroom", only when the shop published a showroom address. */
  showroom?: Link | undefined;
  /** Accessible name of the trust row. */
  trustLabel: string;
  trust: ReturnType<typeof serviceHighlights>;
}) {
  const slide = slides[0];
  if (!slide) return null;
  // The shop's banner photo when it has one (issue 848), else the category's product photo.
  // Finished artwork (the words are in the image) is shown as it is, the whole banner a link, in
  // place of the scene and the text; the search and the shortcuts stay under it.
  const art = isArtwork(slide);
  const scene = art ? null : (slide.image ?? slide.photo);
  return (
    <section className="flex flex-col gap-4 lg:gap-5">
      <div className="relative overflow-hidden rounded-2xl bg-surface-hero text-fg-inverse md:rounded-auth">
        {art ? (
          <h1>
            <ArtworkLink
              href={slide.cta.href}
              name={artworkName(slide.title, slide.subtitle, slide.cta.label)}
              src={slide.image!}
              mobile={slide.imageMobile}
              kind="slide"
              sizes="(min-width: 90rem) 1200px, 100vw"
              priority
            />
          </h1>
        ) : null}
        {scene ? (
          <div
            aria-hidden="true"
            className="relative h-40 bg-surface-card md:absolute md:inset-y-0 md:right-0 md:h-auto md:w-2/5"
          >
            <Image
              src={scene}
              alt=""
              width={670}
              height={670}
              sizes="(min-width: 90rem) 576px, (min-width: 48rem) 40vw, 100vw"
              priority
              fetchPriority="high"
              unoptimized={scene.endsWith(".svg")}
              className={cx(
                "size-full",
                slide.image ? "object-cover object-right" : "object-contain",
              )}
            />
            {/* 246:14465: the scene fades into the navy the text sits on. */}
            <span className="absolute inset-0 bg-linear-to-t from-surface-hero to-transparent to-40% md:bg-linear-to-r" />
          </div>
        ) : null}
        <div
          className={cx(
            "relative flex flex-col items-start gap-4 p-4.5 md:gap-4.5 md:p-8 lg:justify-center lg:px-14 lg:py-12",
            art ? null : "lg:min-h-130",
            scene ? "md:w-3/5" : null,
          )}
        >
          {slide.eyebrow && !art ? (
            <p className="rounded-full bg-brand-primary px-3 py-1.5 text-body-sm font-semibold text-brand-on-primary">
              {slide.eyebrow}
            </p>
          ) : null}
          {art ? null : (
            <h1 className="text-hero-sm md:text-h1 md:font-extrabold lg:text-hero-lg">
              {slide.title}
            </h1>
          )}
          {slide.subtitle && !art ? (
            <p className="max-w-140 text-body-lg text-fg-inverse-muted">{slide.subtitle}</p>
          ) : null}
          {/* The header's own search form: the wide one from tablet up, the phone one (full-screen
              suggestions) below. */}
          <div className="flex w-full max-w-150 text-fg-primary max-md:hidden">
            <SearchForm locale={locale} t={tHeader} idPrefix="hero-search" label={searchLabel} />
          </div>
          <div className="flex min-h-11 w-full md:hidden">
            <SearchForm
              locale={locale}
              t={tHeader}
              idPrefix="hero-search"
              label={searchLabel}
              compact
            />
          </div>
          {slides.length > 1 ? (
            <nav aria-label={shortcutsLabel}>
              <ul className="flex flex-wrap gap-2">
                {slides.slice(1).map((s) => (
                  <li key={s.cta.href}>
                    <a
                      href={s.cta.href}
                      className={cx(
                        "tap-target block rounded-full border border-fg-inverse/50 px-3 py-1.5 text-body-sm font-semibold hover:bg-fg-inverse/10",
                        focus,
                      )}
                    >
                      {s.tab}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
          <p className="flex flex-wrap gap-3">
            {art ? null : (
              <a href={slide.cta.href} className={buttonClasses({ size: "lg", className: focus })}>
                {slide.cta.label}
              </a>
            )}
            {showroom ? (
              <a
                href={showroom.href}
                // 246:14491: outlined in white, the size of the button beside it.
                className={cx(outlined, focus)}
              >
                {showroom.label}
              </a>
            ) : null}
          </p>
        </div>
      </div>
      {trust.length ? (
        <section aria-label={trustLabel} className="rounded-2xl bg-surface-card px-6 py-4">
          <ul className="flex flex-wrap gap-x-7 gap-y-3">
            {trust.map((h) => (
              <li
                key={h.title}
                className="flex items-center gap-2 text-body font-semibold text-fg-primary"
              >
                <span className="shrink-0 text-brand-primary-text">
                  <h.Icon size={20} />
                </span>
                {h.title}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
