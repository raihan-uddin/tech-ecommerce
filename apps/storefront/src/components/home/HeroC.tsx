import { buttonClasses, cx, formatPrice } from "@technova/ui";
import Image from "next/image";
import type { ReactNode } from "react";
import {
  ARTWORK_ROW,
  ArtworkLink,
  focus,
  HeroBanners,
  isArtwork,
  outlined,
  type HeroBanner,
  type HeroLabels,
  type HeroSlide,
} from "./HeroParts.tsx";

/**
 * Hero C (Figma 246:14516; desktop frame only, tablet and phone are built from it): the story
 * card. While the Package Builder is on, its Quick quote widget (`widget`) takes the column on
 * the right; otherwise (per issue 138) the two side banners of hero A stay there, since no place
 * picker is drawn that cannot answer with a real price. The story is the slide's own text and
 * product photo, not the design's sample night-vision claim.
 */
export function HeroC({
  slides,
  banners,
  labels,
  widget,
}: {
  slides: HeroSlide[];
  banners: HeroBanner[];
  labels: HeroLabels;
  /** The Quick quote widget (package builder on): takes the banners' column. */
  widget?: ReactNode;
}) {
  const slide = slides[0];
  if (!slide) return null;
  if (isArtwork(slide)) {
    // Finished artwork (the words are in the image): the story card is the artwork, the whole
    // banner a link; from lg it and the two 5:4 side banners are one row of equal height.
    return (
      <section
        className={cx(
          "flex flex-col gap-5",
          (widget !== undefined || banners.length > 0) && ARTWORK_ROW.heroC,
        )}
      >
        <h1 className="min-w-0 overflow-hidden rounded-2xl md:rounded-auth">
          <ArtworkLink
            href={slide.cta.href}
            name={slide.title}
            src={slide.image!}
            mobile={slide.imageMobile}
            kind="slide"
            sizes="(min-width: 90rem) 1100px, (min-width: 64rem) 75vw, 100vw"
            priority
          />
        </h1>
        {widget ?? <HeroBanners banners={banners} className="" />}
      </section>
    );
  }
  // The shop's banner photo when it has one (issue 848), else the category's product photo.
  const scene = slide.image ?? slide.photo;
  const price = slide.from ? formatPrice(slide.from) : null;
  const line = price ? labels.from(price, slide.priceNote) : slide.subtitle;
  return (
    <section className="flex flex-col gap-5 lg:flex-row">
      <div className="flex min-w-0 flex-col overflow-hidden rounded-2xl bg-surface-hero text-fg-inverse focus-inverse md:rounded-auth lg:min-h-125 lg:flex-39">
        <div className="relative h-40 bg-surface-card md:h-60 lg:h-auto lg:flex-1">
          {scene ? (
            <Image
              src={scene}
              alt=""
              width={670}
              height={670}
              sizes="(min-width: 90rem) 936px, (min-width: 64rem) 65vw, 100vw"
              priority
              fetchPriority="high"
              unoptimized={scene.endsWith(".svg")}
              className={cx(
                "absolute inset-0 size-full",
                slide.image ? "object-cover object-right" : "object-contain",
              )}
            />
          ) : null}
          {/* 246:14522: the photo fades into the navy the story sits on. */}
          <span
            aria-hidden="true"
            className="absolute inset-0 bg-linear-to-b from-transparent from-65% to-surface-hero"
          />
          {slide.eyebrow ? (
            <p className="absolute top-4 left-4 rounded-full bg-surface-hero px-3 py-1.5 text-body-sm font-semibold md:top-6 md:left-6">
              {slide.eyebrow}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col items-start gap-3 p-4.5 md:p-8">
          <h1 className="max-w-160 text-hero-sm md:text-h1 md:font-extrabold">{slide.title}</h1>
          {line ? <p className="text-body-lg font-medium text-fg-inverse-muted">{line}</p> : null}
          <p className="flex flex-wrap gap-3">
            <a
              href={slide.cta.href}
              // 246:14531: the first button is white.
              className={buttonClasses({ variant: "secondary", size: "lg", className: focus })}
            >
              {slide.cta.label}
            </a>
            {slide.secondary ? (
              <a
                href={slide.secondary.href}
                // 246:14533: outlined in white, the size of the button beside it.
                className={cx(outlined, focus)}
              >
                {slide.secondary.label}
              </a>
            ) : null}
          </p>
        </div>
      </div>
      {widget ?? <HeroBanners banners={banners} className="lg:flex-20" />}
    </section>
  );
}
