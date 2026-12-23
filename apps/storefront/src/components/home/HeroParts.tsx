import { cx } from "@technova/ui";
import Image, { getImageProps } from "next/image";
import type { ReactNode } from "react";
import { preload } from "react-dom";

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
  /**
   * A banner photo (client.json `image`, issue 848): full-bleed behind the text instead of the
   * product photo; `imageMobile` is the phone crop.
   */
  image?: string | undefined;
  imageMobile?: string | undefined;
  /**
   * `image` is a finished banner with its words drawn in: shown as it is (no shade, no text on
   * top, no price tile), in the slot of its own shape. `image` and `imageMobile` are already the
   * Bangla files on /bn when the shop has them.
   */
  artwork?: boolean | undefined;
  cta: Link;
  /** The outlined second button (198:18). */
  secondary?: Link | undefined;
}

/** A side banner next to the slider (198:33). */
export interface HeroBanner {
  eyebrow?: string | undefined;
  title: string;
  photo?: string | null | undefined;
  /** A banner photo behind the text instead of the product photo (issue 848). */
  image?: string | undefined;
  /** As on the slides: `image` is finished artwork, shown as it is. */
  artwork?: boolean | undefined;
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
  /** The artwork carousel's Pause / Play and "Slide n of N" labels. */
  carousel?: {
    pause: string;
    play: string;
    choose: string;
    goTo: (n: number, total: number) => string;
  };
}

export const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
/**
 * Focus ring for artwork links, drawn inside the box: the banner's wrappers are `overflow-hidden`
 * (rounded corners), which would clip an outside ring. Same ring token as `focus`.
 */
export const focusInset =
  "focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-focus-ring";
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

/**
 * The shade over a banner photo, so the hero's white text stays readable on any photo
 * (test/hero-banner-image.test.ts: 4.5:1 for the muted subtitle over a white photo, every theme).
 * Where text can run across the whole banner (slides on phones, side banners below xl) the shade
 * is even; elsewhere it is a gradient from the left that stays at 80 % or more over the text
 * column (at most 70 % of the width: the slide's 400 px title at lg) and lets the photo's subject
 * on the right show.
 */
export const BACKDROP_ALPHA = { even: 0.75, textColumn: 0.8 } as const;
const shade = {
  gradient: "bg-linear-to-r from-surface-hero/95 via-surface-hero/85 via-70% to-surface-hero/20",
  even: "bg-surface-hero/75",
};
const below = { md: ["max-md:hidden", "md:hidden"], xl: ["max-xl:hidden", "xl:hidden"] } as const;

/** The `<source>` media of the phone crops (below md). */
const PHONE = "(max-width: 767px)";

type PictureSource = {
  src?: string | undefined;
  srcSet?: string | undefined;
  sizes?: string | undefined;
};

/**
 * Preloads the first slide's `<picture>` from the head (issue 1098), as `next/image`'s `priority`
 * does for a plain image: the request then starts with the stylesheet instead of when the parser
 * reaches the hero. With a phone crop, each file gets its own `media`, so a browser fetches only
 * the one its `<picture>` will show.
 */
function preloadPicture(img: PictureSource, phone: PictureSource | null) {
  const one = (p: PictureSource, media?: string) => {
    if (!p.src) return;
    preload(p.src, {
      as: "image",
      fetchPriority: "high",
      ...(p.srcSet ? { imageSrcSet: p.srcSet, imageSizes: p.sizes } : {}),
      ...(media ? { media } : {}),
    });
  };
  if (phone) one(phone, PHONE);
  one(img, phone ? "(min-width: 768px)" : undefined);
}

/**
 * A banner photo full-bleed behind the text (issue 848): `object-cover`, kept to the right, where
 * the photos put their subject. The first slide's is the page's likely LCP image (eager, high
 * priority); the others load lazily. With `mobile`, phones get the narrower crop. The parent
 * must be `relative isolate`.
 */
export function Backdrop({
  src,
  mobile,
  width,
  height,
  sizes,
  priority,
  evenBelow,
}: {
  src: string;
  mobile?: string | undefined;
  width: number;
  height: number;
  sizes: string;
  priority?: boolean;
  /** Below this width the text spans the banner: an even shade instead of the gradient. */
  evenBelow: keyof typeof below;
}) {
  const load = priority
    ? ({ loading: "eager", fetchPriority: "high" } as const)
    : ({ loading: "lazy" } as const);
  const { props: img } = getImageProps({ src, alt: "", width, height, sizes, ...load });
  const phone = mobile
    ? getImageProps({ src: mobile, alt: "", width: 768, height: 432, sizes: "100vw", ...load })
        .props
    : null;
  if (priority) preloadPicture(img, phone);
  const [hideGradient, hideEven] = below[evenBelow];
  return (
    // Behind the text: the parent is `isolate`, so -z-10 stays inside it.
    <div aria-hidden="true" data-backdrop className="absolute inset-0 -z-10">
      <picture>
        {phone ? <source media={PHONE} srcSet={phone.srcSet} sizes={phone.sizes} /> : null}
        <img {...img} alt="" className="size-full object-cover object-right" />
      </picture>
      <span className={cx("absolute inset-0", shade.gradient, hideGradient)} />
      <span className={cx("absolute inset-0", shade.even, hideEven)} />
    </div>
  );
}

/** A slide or banner that is finished artwork: it needs its image. */
export const isArtwork = (b: { artwork?: boolean | undefined; image?: string | undefined }) =>
  b.artwork === true && !!b.image;

/**
 * Artwork banners (their words are drawn in the image, so they are never cropped or covered).
 * The slots take the files' own shape: slide 2:1 (files 1600x800) and 16:9 on phones (1080x608),
 * side banner 5:4 (800x640).
 */
export const ARTWORK = {
  slide: { width: 1600, height: 800, ratio: "aspect-video md:aspect-2/1" },
  slideMobile: { width: 1080, height: 608 },
  side: { width: 800, height: 640, ratio: "aspect-5/4" },
} as const;

/**
 * From lg the slide and the two stacked 5:4 side banners are one row of equal height. With the
 * row W wide, a gap g and the slider's tab bar T under the slide: the slide is Ws/2 + T high and
 * the banners 2 x 0.8 Wb + 16, so Wb = (W - g - 32 + 2T) / 4.2 and the slide gets the rest.
 * The lengths are tied to the classes the layout uses (Tailwind needs whole class names, so they
 * are written out): 32 = twice the 16 gap (`gap-4`) between the stacked banners, T = 3.25rem is
 * the tab bar's `h-13` (HeroSlider), g = 1rem is hero A's `gap-4`, 1.25rem hero C's `gap-5`.
 *   tabs   : -g - 32 + 2T = -16 - 32 + 104 =  +56 px = +3.5rem
 *   single : -g - 32      = -16 - 32       =  -48 px = -3rem
 *   heroC  : -g - 32      = -20 - 32       =  -52 px = -3.25rem
 */
export const ARTWORK_ROW = {
  /** Hero A with several slides: gap 1rem, tab bar 3.25rem under the slide. */
  tabs: "lg:grid lg:grid-cols-[minmax(0,1fr)_calc((100%_+_3.5rem)/4.2)]",
  /** Hero A with one slide: gap 1rem, no tab bar. */
  single: "lg:grid lg:grid-cols-[minmax(0,1fr)_calc((100%_-_3rem)/4.2)]",
  /** Hero C: gap 1.25rem, no tab bar. */
  heroC: "lg:grid lg:grid-cols-[minmax(0,1fr)_calc((100%_-_3.25rem)/4.2)]",
} as const;

/**
 * The files to show: on /bn the Bangla ones when the shop has them, each falling back to its
 * English file (so a missing Bangla phone crop shows the English phone crop).
 */
export function localisedImages(
  b: {
    image?: string | undefined;
    imageMobile?: string | undefined;
    imageBn?: string | undefined;
    imageMobileBn?: string | undefined;
  },
  locale: string,
): { image: string | undefined; imageMobile: string | undefined } {
  return locale === "bn"
    ? { image: b.imageBn ?? b.image, imageMobile: b.imageMobileBn ?? b.imageMobile }
    : { image: b.image, imageMobile: b.imageMobile };
}

/** What a screen reader says for a banner whose words are in the image: title, subtitle, button. */

/**
 * An artwork banner: the whole banner is the link, and its name is `name` (the image's alt).
 * No shade, no overlaid text. With `mobile`, phones get that file. The first slide is the page's
 * likely LCP image (eager, high priority), the rest load lazily.
 */
export function ArtworkLink({
  href,
  name,
  src,
  mobile,
  kind,
  sizes,
  priority,
}: {
  href: string;
  name: string;
  src: string;
  mobile?: string | undefined;
  kind: "slide" | "side";
  sizes: string;
  priority?: boolean;
}) {
  const load = priority
    ? ({ loading: "eager", fetchPriority: "high" } as const)
    : ({ loading: "lazy" } as const);
  const shape = kind === "slide" ? ARTWORK.slide : ARTWORK.side;
  const { props: img } = getImageProps({
    src,
    alt: "",
    width: shape.width,
    height: shape.height,
    sizes,
    ...load,
  });
  const phone =
    kind === "slide" && mobile
      ? getImageProps({
          src: mobile,
          alt: "",
          width: ARTWORK.slideMobile.width,
          height: ARTWORK.slideMobile.height,
          sizes: "100vw",
          ...load,
        }).props
      : null;
  if (priority) preloadPicture(img, phone);
  return (
    <a
      href={href}
      data-artwork
      className={cx("relative block overflow-hidden", shape.ratio, focusInset)}
    >
      <picture>
        {phone ? <source media={PHONE} srcSet={phone.srcSet} sizes={phone.sizes} /> : null}
        <img {...img} alt="" className="size-full object-cover" />
      </picture>
      {/* The banner's title as text: the link's name, and the heading's whole text where the banner
          sits in the h1 or an h2 (search engines read heading text; the image is decorative). */}
      <span className="sr-only">{name}</span>
    </a>
  );
}

/** The two side banners (198:33), desktop only; `className` is their share of the row. */
export function HeroBanners({ banners, className }: { banners: HeroBanner[]; className: string }) {
  if (!banners.length) return null;
  return (
    <ul className={cx("flex min-w-0 flex-col gap-4 max-lg:hidden", className)}>
      {banners.map((b, i) =>
        isArtwork(b) ? (
          // No heading on purpose: the words are in the image, and the link's name is its alt
          // (its title, as hidden text), so a screen reader does not hear the banner twice.
          <li key={b.cta.href} className="min-w-0 overflow-hidden rounded-hero">
            <ArtworkLink
              href={b.cta.href}
              name={b.title}
              src={b.image!}
              kind="side"
              sizes="(min-width: 90rem) 340px, 25vw"
            />
          </li>
        ) : (
          <li
            key={b.cta.href}
            className={cx(
              glow,
              i % 2 ? "bg-surface-hero" : "bg-brand-primary-dark",
              "relative isolate flex flex-1 flex-col justify-center gap-1.5 overflow-hidden rounded-hero px-6 text-fg-inverse focus-inverse",
            )}
          >
            {b.image ? (
              <Backdrop
                src={b.image}
                width={800}
                height={800}
                sizes="(min-width: 90rem) 448px, 30vw"
                evenBelow="xl"
              />
            ) : b.photo ? (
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
            <h2 className={cx("text-h2", b.image || b.photo || b.art ? "xl:w-42.5" : null)}>
              {b.title}
            </h2>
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
        ),
      )}
    </ul>
  );
}
