import { cx } from "@technova/ui";
import Image from "next/image";
import type { ReactNode } from "react";

// What the home hero versions share (Figma 246:14417): the slide and banner data, the product
// photo tile and the two side banners of hero A, which hero C shows too. No client code here.

export interface Link {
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

export const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
/** The white outlined button of heroes B and C (246:14491, 246:14533), as tall as a large button. */
export const outlined =
  "inline-flex min-h-12 items-center justify-center rounded-button border border-fg-inverse px-6 text-body font-semibold hover:bg-fg-inverse/10";
// Figma 198:8 / 198:10560: navy with a brand-primary glow from the left (40 % on the phone).
export const glow =
  "bg-linear-to-r from-brand-primary/35 to-transparent max-md:from-brand-primary/40";
const tile = "absolute overflow-hidden bg-surface-card";

export function Photo({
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
        // The likely LCP image: fetched before other images (Next 16 `priority` only preloads).
        fetchPriority={priority ? "high" : undefined}
        unoptimized={src.endsWith(".svg")}
        className="size-full object-contain"
      />
    </div>
  );
}

/** The two side banners (198:33), desktop only; `className` is their share of the row. */
export function HeroBanners({ banners, className }: { banners: HeroBanner[]; className: string }) {
  if (!banners.length) return null;
  return (
    <ul className={cx("flex min-w-0 flex-col gap-4 max-lg:hidden", className)}>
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
          {b.eyebrow ? <p className="text-caption font-semibold uppercase">{b.eyebrow}</p> : null}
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
  );
}
