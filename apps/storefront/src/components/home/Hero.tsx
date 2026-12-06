import { buttonClasses, cx, formatPrice } from "@technova/ui";
import Image from "next/image";
import type { ReactNode } from "react";
import { HeroSlider } from "./HeroSlider.tsx";

interface Link {
  label: string;
  href: string;
}

/** One hero slide: client.json `home.heroSlides` now, the Payload hero later (issue 574). */
export interface HeroSlide {
  /** Label of its slide tab (198:20). */
  tab: string;
  eyebrow?: string | undefined;
  title: string;
  subtitle?: string | undefined;
  /** Lowest price in the slide's category ("Starting ৳1,180") and what follows it. */
  from?: number | null | undefined;
  priceNote?: string | undefined;
  /** Product photo of the category (206:4355), on a white tile. */
  photo?: string | null | undefined;
  cta: Link;
  /** The outlined second button (198:18). */
  secondary?: Link | undefined;
}

/** A side banner next to the slider (198:33). */
export interface HeroBanner {
  eyebrow?: string | undefined;
  title: string;
  photo?: string | null | undefined;
  /** Shown in the photo's place when the category has no photo yet (as the promo banners do). */
  art?: ReactNode;
  cta: Link;
}

export interface HeroLabels {
  /** Accessible name of the slide tabs. */
  tabs: string;
  /** "Starting {price}" (desktop) and "From {price} {note}" (phone), price already formatted. */
  starting: (price: string) => string;
  from: (price: string, note?: string) => string;
}

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
// Figma 198:8 / 198:10560: navy with a brand-primary glow from the left (40 % on the phone).
const glow = "bg-linear-to-r from-brand-primary/35 to-transparent max-md:from-brand-primary/40";
const tile = "absolute overflow-hidden bg-surface-card";

function Photo({
  src,
  className,
  sizes,
  priority,
}: {
  src: string;
  className: string;
  sizes: string;
  priority?: boolean;
}) {
  return (
    <div aria-hidden="true" className={cx(tile, className)}>
      <Image
        src={src}
        alt=""
        width={670}
        height={670}
        sizes={sizes}
        priority={priority ?? false}
        unoptimized={src.endsWith(".svg")}
        className="size-full object-contain"
      />
    </div>
  );
}

/**
 * One slide, laid out per frame: phone M01 (198:10560: 170 high, title and price, photo 112, the
 * whole card a link), tablet TT-01 (255:32832: 300 high, title and two buttons) and desktop T-01
 * (198:8: 440 high, every line, photo 335). Tablet's Hero C uses a campaign photo; until the
 * Payload hero brings one, it shows the product photo on the navy slide.
 */
function Slide({ slide, first, labels }: { slide: HeroSlide; first: boolean; labels: HeroLabels }) {
  const Title = first ? "h1" : "h2";
  const price = slide.from ? formatPrice(slide.from) : null;
  return (
    <div
      className={cx(
        glow,
        "relative flex h-full flex-col justify-end gap-2 p-4.5 text-fg-inverse",
        "max-md:h-42.5 md:h-75 md:gap-2.5 md:p-6 lg:h-110 lg:justify-center lg:gap-3.5 lg:px-12 lg:py-0",
      )}
    >
      {slide.photo ? (
        <Photo
          src={slide.photo}
          priority={first}
          // 335 from xl (the desktop frame). Between lg and xl the slide is too narrow for that
          // photo beside the text column, so the panel is spacing 40 (issue 972).
          sizes="(min-width: 80rem) 335px, (min-width: 64rem) 160px, (min-width: 48rem) 200px, 112px"
          className="top-3.5 right-3.5 size-28 rounded-tile md:top-1/2 md:right-6 md:size-50 md:-translate-y-1/2 md:rounded-2xl lg:max-xl:size-40 xl:size-83.75"
        />
      ) : null}
      {slide.eyebrow ? (
        <p className="self-start rounded-full bg-brand-accent px-2.5 py-1.25 text-micro text-brand-on-accent md:max-lg:hidden lg:px-3 lg:text-caption lg:font-semibold">
          {slide.eyebrow}
        </p>
      ) : null}
      <Title className="w-50 text-hero-sm md:w-130 md:text-h2 md:font-extrabold lg:w-100 lg:text-hero lg:font-bold">
        <a
          href={slide.cta.href}
          // The phone card has no buttons: the whole card is the link.
          className={cx("rounded-sm after:absolute after:inset-0 md:after:hidden", focus)}
        >
          {slide.title}
        </a>
      </Title>
      {slide.subtitle ? (
        <p className="max-w-100 text-body-lg text-fg-inverse-muted max-lg:hidden">
          {slide.subtitle}
        </p>
      ) : null}
      {price ? (
        <>
          <p className="flex items-baseline gap-2.5 max-lg:hidden">
            <span className="text-h2">{labels.starting(price)}</span>
            {slide.priceNote ? (
              <span className="text-body font-medium">{slide.priceNote}</span>
            ) : null}
          </p>
          <p className="text-body-sm font-medium text-fg-inverse/85 md:hidden">
            {labels.from(price, slide.priceNote)}
          </p>
        </>
      ) : null}
      <p className="flex gap-2.5 max-md:hidden lg:gap-3">
        <a
          href={slide.cta.href}
          className={buttonClasses({
            size: "lg",
            // Tablet (255:32837): the first button is white.
            className: cx(
              "max-lg:rounded-lg max-lg:bg-surface-card max-lg:px-4.5 max-lg:text-fg-primary max-lg:hover:bg-surface-page",
              focus,
            ),
          })}
        >
          {slide.cta.label}
        </a>
        {slide.secondary ? (
          <a
            href={slide.secondary.href}
            className={cx(
              buttonClasses({ size: "lg" }),
              // Desktop 198:18: outlined, 1 px white at 50 %. Tablet 255:32839: the primary button.
              "lg:border lg:border-fg-inverse/50 lg:bg-transparent lg:px-5.5 lg:hover:bg-fg-inverse/10",
              "max-lg:rounded-lg max-lg:px-4.5",
              focus,
            )}
          >
            {slide.secondary.label}
          </a>
        ) : null}
      </p>
    </div>
  );
}

/**
 * Hero A (246:14418 as used in T-01 198:7): the slider with slide tabs and two side banners on
 * desktop; one slide on tablet (TT-01) and phone (M01), without the side banners. Server-rendered
 * text, so the first title is the LCP element.
 */
export function Hero({
  slides,
  banners,
  labels,
}: {
  slides: HeroSlide[];
  banners: HeroBanner[];
  labels: HeroLabels;
}) {
  return (
    <section className="flex flex-col gap-4 lg:flex-row">
      <HeroSlider
        label={labels.tabs}
        tabs={slides.map((s) => s.tab)}
        slides={slides.map((s, i) => (
          <Slide key={i} slide={s} first={i === 0} labels={labels} />
        ))}
        className="min-w-0 overflow-hidden rounded-2xl bg-surface-hero md:rounded-3xl lg:flex-51 lg:rounded-hero"
      />
      {banners.length ? (
        <ul className="flex min-w-0 flex-col gap-4 max-lg:hidden lg:flex-23">
          {banners.map((b, i) => (
            <li
              key={b.cta.href}
              className={cx(
                glow,
                i % 2 ? "bg-surface-hero" : "bg-brand-primary-dark",
                "relative flex flex-1 flex-col justify-center gap-1.5 overflow-hidden rounded-hero px-6 text-fg-inverse",
              )}
            >
              {b.photo ? (
                <Photo
                  src={b.photo}
                  sizes="124px"
                  className="top-1/2 right-4 size-31 max-xl:hidden -translate-y-1/2 rounded-2xl"
                />
              ) : b.art ? (
                <span
                  aria-hidden="true"
                  className={cx(
                    tile,
                    "top-1/2 right-4 flex size-31 max-xl:hidden -translate-y-1/2 items-center justify-center rounded-2xl text-brand-primary-text [&_svg]:size-14",
                  )}
                >
                  {b.art}
                </span>
              ) : null}
              {b.eyebrow ? (
                <p className="text-caption font-semibold uppercase">{b.eyebrow}</p>
              ) : null}
              {/* Beside the photo (or the icon in its place) the title keeps Figma's 170 px column.
                  With neither, and below 1280 where the tile would cover the text and is hidden,
                  it has the whole banner (issue 963). */}
              <h2 className={cx("text-h2", b.photo || b.art ? "xl:w-42.5" : null)}>{b.title}</h2>
              <a
                href={b.cta.href}
                className={cx(
                  // The whole banner is the link.
                  "self-start rounded-sm text-body font-semibold after:absolute after:inset-0 after:rounded-hero",
                  focus,
                )}
              >
                {b.cta.label} <span aria-hidden="true">→</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
