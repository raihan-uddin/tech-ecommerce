import { HERO_SLIDES_SHOWN, heroSlidePlaces, type HeroRule } from "@technova/clients/hero-rules";
import { buttonClasses, cx, formatPrice } from "@technova/ui";
import {
  ARTWORK_ROW,
  ArtworkLink,
  Backdrop,
  focus,
  glow,
  HeroBanners,
  isArtwork,
  Photo,
  type HeroBanner,
  type HeroLabels,
  type HeroSlide,
} from "./HeroParts.tsx";
import { HeroRulesLazy } from "./HeroRulesLazy.tsx";
import { HeroSliderLazy } from "./HeroSliderLazy.tsx";

/**
 * Dynamic hero rules (issue 139): every slide some visitor may see, in the saved order, and
 * which of them the cached page shows (`shown`: indexes, what a visitor nothing is known about
 * sees). The browser picks the visitor's own list after the page has loaded (HeroRules).
 */
export interface HeroRulesInput {
  candidates: {
    /** For the GA4 events: stable while the slide's English tab label is. */
    id: string;
    name: string;
    rule: HeroRule;
    slide: HeroSlide;
  }[];
  shown: number[];
}

/**
 * One slide, laid out per frame: phone M01 (198:10560: 170 high, title and price, photo 112, the
 * whole card a link), tablet TT-01 (255:32832: 300 high, title and two buttons) and desktop T-01
 * (198:8: 440 high, every line, photo 335). Tablet's Hero C uses a campaign photo; until the
 * Payload hero brings one, it shows the product photo on the navy slide.
 */
export function Slide({
  slide,
  first,
  labels,
  priority = first,
}: {
  slide: HeroSlide;
  first: boolean;
  labels: HeroLabels;
  /**
   * The page's likely LCP image: preloaded and fetched first. Not for a first slide that only
   * some visitors get (issue 139), or every visitor's browser would fetch it.
   */
  priority?: boolean;
}) {
  const Title = first ? "h1" : "h2";
  if (isArtwork(slide)) {
    // Finished artwork (the words are in the image): shown as it is, the whole slide a link. The
    // heading keeps the page's outline and gives the link its name.
    return (
      <Title>
        <ArtworkLink
          href={slide.cta.href}
          name={slide.title}
          src={slide.image!}
          mobile={slide.imageMobile}
          kind="slide"
          // The slider is the row minus the side banners from lg (about 74 % of 1200 to 1440).
          sizes="(min-width: 90rem) 1100px, (min-width: 64rem) 75vw, 100vw"
          priority={priority}
        />
      </Title>
    );
  }
  const price = slide.from ? formatPrice(slide.from) : null;
  return (
    <div
      className={cx(
        glow,
        "relative isolate flex h-full flex-col justify-end gap-2 p-4.5 text-fg-inverse focus-inverse",
        "max-md:h-42.5 large-text:h-auto large-text:min-h-42.5 md:h-75 md:gap-2.5 md:p-6 lg:h-110 lg:justify-center lg:gap-3.5 lg:px-12 lg:py-0",
      )}
    >
      {slide.image ? (
        // A banner photo behind the text instead of the product photo (issue 848).
        <Backdrop
          src={slide.image}
          mobile={slide.imageMobile}
          width={1536}
          height={864}
          // The slider is 51 of 74 parts of the row from lg (max-w-page), the full width below.
          sizes="(min-width: 90rem) 992px, (min-width: 64rem) 68vw, 100vw"
          priority={priority}
          evenBelow="md"
        />
      ) : slide.photo ? (
        <Photo
          src={slide.photo}
          priority={priority}
          // 335 from xl (the desktop frame). Between lg and xl the slide is too narrow for that
          // photo beside the text column, so the panel is spacing 40 (issue 972).
          sizes="(min-width: 80rem) 335px, (min-width: 64rem) 160px, (min-width: 48rem) 200px, 112px"
          className="top-3.5 right-3.5 size-28 rounded-tile large-text:hidden md:top-1/2 md:right-6 md:size-50 md:-translate-y-1/2 md:rounded-2xl lg:max-xl:size-40 xl:size-83.75"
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
  rules,
}: {
  slides: HeroSlide[];
  banners: HeroBanner[];
  labels: HeroLabels;
  /** With rules, `slides` are the candidates of `rules.shown`, in that order. */
  rules?: HeroRulesInput | undefined;
}) {
  // With artwork the slide and the two side banners are one row of equal height (ARTWORK_ROW);
  // the slide tabs then sit under the slide, so they never cover the artwork.
  const artwork = slides.some(isArtwork) && banners.length > 0;
  const tabsBelow = slides.some(isArtwork) && slides.length > 1;
  const slider = {
    label: labels.tabs,
    tabsBelow,
    className: cx(
      "min-w-0 overflow-hidden rounded-2xl bg-surface-hero md:rounded-3xl lg:rounded-hero",
      // Artwork without side banners: the slider takes the whole row (stable width).
      artwork ? null : slides.some(isArtwork) ? "lg:flex-1" : "lg:flex-51",
    ),
  };
  return (
    <section
      className={cx(
        "flex flex-col gap-4",
        artwork ? (tabsBelow ? ARTWORK_ROW.tabs : ARTWORK_ROW.single) : "lg:flex-row",
      )}
    >
      {rules ? (
        // The same slider, in a chunk that also picks this visitor's slides. A slide is sent in
        // each form it can take: as the first slide (the h1) and as a later one.
        <HeroRulesLazy
          {...slider}
          shown={rules.shown}
          carousel={
            labels.carousel && {
              pause: labels.carousel.pause,
              play: labels.carousel.play,
              choose: labels.carousel.choose,
              // "Slide n of N" for every N the visitor's list can have.
              slides: Array.from({ length: HERO_SLIDES_SHOWN }, (_, n) =>
                Array.from({ length: n + 1 }, (_, i) => labels.carousel!.goTo(i + 1, n + 1)),
              ),
            }
          }
          pool={heroSlidePlaces(rules.candidates.map((c) => c.rule)).map((place, i) => {
            const { id, name, rule, slide } = rules.candidates[i]!;
            return {
              id,
              name,
              rule,
              tab: slide.tab,
              first: place.first ? (
                <Slide slide={slide} first priority={i === rules.shown[0]} labels={labels} />
              ) : null,
              later: place.later ? <Slide slide={slide} first={false} labels={labels} /> : null,
            };
          })}
        />
      ) : (
        <HeroSliderLazy
          {...slider}
          controls={
            labels.carousel && {
              pause: labels.carousel.pause,
              play: labels.carousel.play,
              choose: labels.carousel.choose,
              slides: slides.map((_, i) => labels.carousel!.goTo(i + 1, slides.length)),
            }
          }
          tabs={slides.map((s) => s.tab)}
          slides={slides.map((s, i) => (
            <Slide key={i} slide={s} first={i === 0} labels={labels} />
          ))}
        />
      )}
      <HeroBanners banners={banners} className={artwork ? "" : "lg:flex-23"} />
    </section>
  );
}
