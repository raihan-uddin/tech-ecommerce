import { z } from "zod";
import {
  EVERYONE,
  HERO_SEGMENTS,
  selectHeroSlides,
  usesHeroRules,
  type HeroBucket,
} from "./hero-rules.ts";

/**
 * Home banners edited in admin (issues 1081, 848): the hero slides, the two side banners and the
 * promo banners, with the same fields as client.json `home` plus a link, a switch and dates.
 * Stored as the `home_banners` setting. A list the setting does not hold comes from client.json,
 * so an installation that never saved banners looks exactly as before.
 *
 * Shared by the setting's validation (backend), the admin form and the storefront.
 */

const handle = z.string().regex(/^[a-z0-9-]+$/, "a category handle");
const productHandle = z.string().regex(/^[a-z0-9-]+$/, "a product handle");
/**
 * A banner text: at most 120 characters as the shop shows it. A placeholder such as
 * `{{delivery.insideDhaka}}` (issue 1544: filled with the current fee) counts as the amount it
 * becomes, so naming both fees still leaves room for the sentence.
 */
const PLACEHOLDER = /\{\{\s*[\w.]+\s*\}\}/g;
const shownText = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(300)
    .refine((v) => v.replace(PLACEHOLDER, "৳0,000").length <= 120, {
      message: "Too long: at most 120 characters",
    });
const text = z.strictObject({
  en: shownText(),
  bn: shownText().optional(),
});
/**
 * A path on this site, for a button that should not go to the banner's category: lowercase
 * segments, no empty segment (`//x` is another site to a browser), no trailing slash. The
 * storefront also uses it only when it is a page the shop has (else the category page).
 */
const path = z
  .string()
  .regex(/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/, "a path on this site, like /deals");

/**
 * A banner photo: one of the client's own files (`/brand/banners/<name>.webp`, from #848) or an
 * https URL. The backend accepts URLs on the public media host only and checks type and size
 * when the setting is saved (lib/home-banners.ts).
 */
export const bannerImage = z
  .string()
  .max(500)
  .regex(
    /^(?:\/brand\/banners\/[a-z0-9-]+\.(?:webp|avif|jpg|png)|https:\/\/[^\s"'<>]+)$/,
    "an uploaded image or a /brand/banners/<name>.webp path",
  );

type Art = {
  artwork?: boolean | undefined;
  image?: string | undefined;
  imageMobile?: string | undefined;
  imageBn?: string | undefined;
  imageMobileBn?: string | undefined;
  enabled?: boolean | undefined;
};
type Rule<T> = [(b: T) => boolean, { message: string; path?: string[] }];

/**
 * `artwork`: the image is a finished banner with its words drawn in (shown as it is: no shade,
 * no text on top, no price tile), so there must be an image. `imageBn` (and `imageMobileBn` on
 * slides) are the Bangla versions for /bn; the English ones show when they are absent.
 */
export const ARTWORK_NEEDS_IMAGE: Rule<Art> = [
  (b) => !b.artwork || !!b.image,
  { message: "artwork needs an image", path: ["image"] },
];
/**
 * A slide's phone shows `imageMobile` (16:9). Without it the phone would get the 2:1 file
 * cropped, and the drawn text is cut off: artwork slides need their phone image.
 */
export const SLIDE_ARTWORK_NEEDS_PHONE: Rule<Art> = [
  (b) => !b.artwork || !!b.imageMobile,
  { message: "artwork needs a phone image", path: ["imageMobile"] },
];
/** A Bangla slide with a phone image needs its Bangla phone image: /bn never shows English art. */
export const BN_SLIDE_NEEDS_PHONE_BN: Rule<Art> = [
  (b) => !(b.imageBn && b.imageMobile) || !!b.imageMobileBn,
  { message: "a Bangla image needs a Bangla phone image too", path: ["imageMobileBn"] },
];
/**
 * The shown slides (or side banners) are all artwork or none: the layouts differ (artwork has no
 * overlay text, and its row is sized by the images), so a mix looks broken. Entries switched off
 * are not counted, so staff can keep a normal banner off while an artwork one runs.
 */
export const allOrNoneArtwork = (what: string): Rule<Art[]> => [
  (list) => {
    const shown = list.filter((b) => b.enabled !== false);
    return shown.every((b) => b.artwork === true) || !shown.some((b) => b.artwork === true);
  },
  { message: `${what} must be all artwork or none (switch the others off)` },
];

const iso = z.iso.datetime({ offset: true });
const schedule = {
  /** Off = kept for later, not shown. */
  enabled: z.boolean().default(true),
  /** Shown from / until (ISO date-time); open-ended when absent. */
  startsAt: iso.optional(),
  endsAt: iso.optional(),
  /** The button's target when it should not be the banner's category page. */
  link: path.optional(),
};
const window = <T extends z.ZodType<{ startsAt?: string; endsAt?: string }>>(s: T) =>
  s.refine((b) => !b.startsAt || !b.endsAt || Date.parse(b.endsAt) > Date.parse(b.startsAt), {
    message: "the end must be after the start",
  });

/**
 * Who a hero slide is for (issue 139): new visitors, returning visitors, or returning visitors
 * who viewed a category. Read in the visitor's browser only (hero-rules.ts).
 */
const heroAudience = z
  .strictObject({ segment: z.enum(HERO_SEGMENTS), category: handle.optional() })
  .refine((a) => !a.category || a.segment === "returning", {
    message: "a viewed category needs the returning audience",
    path: ["category"],
  });
/**
 * The first slide's B version (issue 139): what differs from the slide itself. Half of the
 * visitors who accepted cookies see it; everyone else sees the slide as saved.
 */
const heroAlternative = z
  .strictObject({
    title: text.optional(),
    subtitle: text.optional(),
    cta: text.optional(),
    link: path.optional(),
    image: bannerImage.optional(),
    imageMobile: bannerImage.optional(),
    imageBn: bannerImage.optional(),
    imageMobileBn: bannerImage.optional(),
  })
  .refine((a) => Object.values(a).some((v) => v !== undefined), {
    message: "the alternative needs at least one field",
  });

export const heroSlideSchema = window(
  z
    .strictObject({
      category: handle,
      tab: text,
      eyebrow: text.optional(),
      title: text,
      subtitle: text.optional(),
      priceNote: text.optional(),
      cta: text,
      secondary: z.strictObject({ label: text, path }).optional(),
      image: bannerImage.optional(),
      imageMobile: bannerImage.optional(),
      artwork: z.boolean().optional(),
      imageBn: bannerImage.optional(),
      imageMobileBn: bannerImage.optional(),
      /**
       * A linked product, by handle (issue 330): the slide shows only while that product is
       * published and in stock. Without it the slide does not depend on stock.
       */
      product: productHandle.optional(),
      /** Who sees the slide (issue 139); without it, everyone. */
      audience: heroAudience.optional(),
      /** The B version of an A/B test; only the first slide may have one. */
      alternative: heroAlternative.optional(),
      ...schedule,
    })
    .refine(...ARTWORK_NEEDS_IMAGE)
    .refine(...SLIDE_ARTWORK_NEEDS_PHONE)
    .refine(...BN_SLIDE_NEEDS_PHONE_BN)
    // The alternative takes the first version's place after the page has loaded, so it must fill
    // the same box: a photo only where the slide has one, and each phone photo with it.
    .refine((s) => !s.alternative?.image || !!s.image, {
      message: "an alternative photo needs the slide to have a photo",
      path: ["alternative", "image"],
    })
    .refine((s) => !(s.alternative?.image && s.imageMobile) || !!s.alternative.imageMobile, {
      message: "an alternative photo needs its phone photo too",
      path: ["alternative", "imageMobile"],
    })
    .refine((s) => !s.alternative || BN_SLIDE_NEEDS_PHONE_BN[0]({ ...s, ...s.alternative }), {
      message: BN_SLIDE_NEEDS_PHONE_BN[1].message,
      path: ["alternative", "imageMobileBn"],
    }),
);
export const heroBannerSchema = window(
  z
    .strictObject({
      category: handle,
      eyebrow: text.optional(),
      title: text,
      cta: text,
      image: bannerImage.optional(),
      artwork: z.boolean().optional(),
      imageBn: bannerImage.optional(),
      ...schedule,
    })
    .refine(...ARTWORK_NEEDS_IMAGE),
);
export const PROMO_TONES = ["orange", "teal", "purple"] as const;
export const promoBannerSchema = window(
  z.strictObject({
    category: handle,
    eyebrow: text.optional(),
    title: text,
    cta: text,
    /** Figma 198:241's campaign colour; by position when unset. */
    tone: z.enum(PROMO_TONES).optional(),
    /** Shown in the photo circle instead of the category's product photo. */
    image: bannerImage.optional(),
    ...schedule,
  }),
);

/** How many the home page shows at once (the layouts are drawn for these). */
export const SHOWN = { heroSlides: 4, heroBanners: 2, promoBanners: 3 } as const;
/** How many may be stored, so staff can prepare and schedule more than are shown. */
export const STORED_MAX = 8;

export const homeBannersSchema = z.strictObject({
  heroSlides: z
    .array(heroSlideSchema)
    .max(STORED_MAX)
    .refine(...allOrNoneArtwork("The hero slides"))
    .refine((list) => list.every((s, i) => i === 0 || !s.alternative), {
      message: "only the first slide can have an alternative",
    })
    .optional(),
  heroBanners: z
    .array(heroBannerSchema)
    .max(STORED_MAX)
    .refine(...allOrNoneArtwork("The side banners"))
    .optional(),
  promoBanners: z.array(promoBannerSchema).max(STORED_MAX).optional(),
});
export type HomeBanners = z.output<typeof homeBannersSchema>;
export type HeroSlideSetting = z.output<typeof heroSlideSchema>;
export type HeroBannerSetting = z.output<typeof heroBannerSchema>;
export type PromoBannerSetting = z.output<typeof promoBannerSchema>;

/**
 * A hero slide as the rules see it: the saved slide, or one version of the first slide's A/B
 * pair (`bucket`; the B version has the alternative's fields in place of the slide's).
 */
export type HeroSlideCandidate = Omit<HeroSlideSetting, "alternative"> & { bucket?: HeroBucket };

function slideVersions(slide: HeroSlideSetting): HeroSlideCandidate[] {
  const { alternative, ...a } = slide;
  return alternative
    ? [
        { ...a, bucket: "a" },
        { ...a, ...alternative, bucket: "b" },
      ]
    : [slide];
}

type Scheduled = { enabled?: boolean; startsAt?: string; endsAt?: string };

/** Switched on and inside its date window at `now`. */
export function isActive(b: Scheduled, now: number): boolean {
  if (b.enabled === false) return false;
  if (b.startsAt && Date.parse(b.startsAt) > now) return false;
  if (b.endsAt && Date.parse(b.endsAt) <= now) return false;
  return true;
}

type ClientHome = {
  heroSlides: readonly object[];
  heroBanners: readonly object[];
  promoBanners: readonly object[];
};

/** The products the setting's hero slides are linked to (issue 330), each handle once. */
export function linkedSlideProducts(setting: unknown): string[] {
  const parsed = setting == null ? null : homeBannersSchema.safeParse(setting);
  const slides = parsed?.success ? (parsed.data.heroSlides ?? []) : [];
  return [...new Set(slides.flatMap((s) => (s.product ? [s.product] : [])))];
}

/** Whether a hero slide of the setting has an audience or an alternative (issue 139). */
export function heroRulesInUse(setting: unknown): boolean {
  const parsed = setting == null ? null : homeBannersSchema.safeParse(setting);
  return parsed?.success
    ? usesHeroRules((parsed.data.heroSlides ?? []).flatMap(slideVersions))
    : false;
}

/**
 * The banners the home page shows at `now`: per list, the setting's active entries (in their
 * order, at most SHOWN) when the setting holds that list, else client.json's. An invalid setting
 * is ignored as a whole (`valid: false`), so a bad value never breaks the home page.
 *
 * `productShown` (issue 330): whether a linked product is published and in stock now. A hero
 * slide whose product is not is left out before the cut to SHOWN, so the next stored slide takes
 * its place. When none is left the list is empty, not client.json's: the home page then shows its
 * own slide for the whole shop, as when staff switch every slide off. Without `productShown`
 * (stock could not be read) no slide is left out.
 */
export function effectiveHomeBanners<H extends ClientHome>(
  setting: unknown,
  home: H,
  now: number,
  productShown?: (handle: string) => boolean,
): {
  heroSlides: (H["heroSlides"][number] | HeroSlideCandidate)[];
  /**
   * Issue 139: every slide a visitor may see (shown now, in stock; both versions of an A/B
   * pair), when a slide has an audience or an alternative; else empty. `heroSlides` is what a
   * visitor nothing is known about sees (`selectHeroSlides` with `EVERYONE`).
   */
  heroCandidates: HeroSlideCandidate[];
  heroBanners: (H["heroBanners"][number] | HeroBannerSetting)[];
  promoBanners: (H["promoBanners"][number] | PromoBannerSetting)[];
  valid: boolean;
} {
  const parsed = setting == null ? null : homeBannersSchema.safeParse(setting);
  const value = parsed?.success ? parsed.data : {};
  const pick = <K extends "heroBanners" | "promoBanners">(key: K) =>
    value[key]?.filter((b) => isActive(b, now)).slice(0, SHOWN[key]) ?? home[key];
  const slides = value.heroSlides
    ?.filter((b) => isActive(b, now) && (!b.product || !productShown || productShown(b.product)))
    .flatMap(slideVersions);
  return {
    heroSlides: (slides
      ? selectHeroSlides(slides, EVERYONE, SHOWN.heroSlides)
      : home.heroSlides) as never,
    heroCandidates: slides && usesHeroRules(slides) ? slides : [],
    heroBanners: pick("heroBanners") as never,
    promoBanners: pick("promoBanners") as never,
    valid: parsed === null || parsed.success,
  };
}
