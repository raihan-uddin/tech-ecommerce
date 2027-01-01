import { z } from "zod";
import {
  allOrNoneArtwork,
  ARTWORK_NEEDS_IMAGE,
  BN_SLIDE_NEEDS_PHONE_BN,
  SLIDE_ARTWORK_NEEDS_PHONE,
} from "./home-banners.ts";

// Everything that differs per client installation. Business details under `seed` are
// only the first values written into admin settings (#367); at runtime admin is the source.

const address = z.strictObject({
  street: z.string().min(1),
  locality: z.string().min(1),
  country: z.string().length(2),
  geo: z.strictObject({ lat: z.number(), lng: z.number() }).optional(),
});

const showroom = z.strictObject({
  name: z.string().min(1),
  address,
  phone: z.string().min(1).optional(),
  openingHours: z.string().min(1).optional(),
  pickup: z.boolean().default(true),
});

export const featureFlagsSchema = z.strictObject({
  installation: z.boolean().default(false),
  packageBuilder: z.boolean().default(false),
  onlinePayments: z.boolean().default(false),
  courierApi: z.boolean().default(false),
  darkMode: z.boolean().default(false),
  bangla: z.boolean().default(true),
  emi: z.boolean().default(false),
  quantityPrices: z.boolean().default(false),
  dealerMode: z.boolean().default(false),
  smsOtp: z.boolean().default(false),
});

/**
 * A banner photo in the client's own brand folder (`clients/<id>/brand/banners/…`, served at
 * `/brand/banners/…`): the hero slides' and side banners' optional background (issue 848).
 */
const bannerImage = z
  .string()
  .regex(
    /^\/brand\/banners\/[a-z0-9-]+\.(?:webp|avif|jpg|png)$/,
    "a /brand/banners/<name>.webp path",
  );

/** Short text in English, with optional বাংলা (English shows when it is missing). */
const l10nText = z.strictObject({ en: z.string().min(1), bn: z.string().min(1).optional() });

export const clientSchema = z.strictObject({
  $schema: z.string().optional(),
  id: z.string().regex(/^[a-z0-9-]+$/, "lowercase letters, digits and dashes only"),
  displayName: z.string().min(1),
  legalName: z.string().min(1),
  domains: z.array(z.string().min(1)).min(1),
  /** True once the installation is live: the uptime workflow (`uptime.yml`) checks `domains[0]`. */
  monitoring: z.boolean().default(false),
  locales: z
    .array(z.enum(["en", "bn"]))
    .min(1)
    .default(["en", "bn"]),
  defaultLocale: z.enum(["en", "bn"]).default("en"),
  currency: z.literal("BDT").default("BDT"),
  theme: z.strictObject({
    preset: z.string().min(1),
    appearance: z.enum(["light", "dark"]).default("light"),
    homeLayout: z.string().min(1).default("default"),
    /** Header logo option from clients/<id>/brand/logos.json (issue 51). */
    logo: z.enum(["A", "B", "C", "D", "E"]).default("A"),
    header: z.string().min(1).default("default"),
    loginStyle: z.enum(["A", "B", "C"]).default("A"),
    cardStyle: z.string().min(1).default("default"),
  }),
  features: featureFlagsSchema.default(featureFlagsSchema.parse({})),
  /**
   * Package Builder presets: the first value of the admin setting (Builder rules), and the value
   * a saved setting that has none falls back to. `installationPricing`: `bands` (by package value,
   * the default) or `phone` (the shop confirms the installation price over the phone, owner
   * decision 16 Dec 2026). `doorCategories`: handles of the categories (with their subcategories)
   * whose products are door products for the Security builder, so the admin offers their door
   * fields (issue 2400); a product that already has a door value is one anywhere.
   */
  builder: z
    .strictObject({
      installationPricing: z.enum(["bands", "phone"]).default("bands"),
      doorCategories: z.array(z.string().min(1)).optional(),
    })
    .default({ installationPricing: "bands" }),
  // Home page content kept in the client config until the CMS (Payload) holds it (issue 140).
  home: z
    .strictObject({
      /**
       * Up to 3 promo banners; each links to a category of the catalogue by handle and shows a
       * product photo from it. `tone`: Figma's campaign gradient (198:241); by position if unset.
       */
      promoBanners: z
        .array(
          z.strictObject({
            category: z.string().regex(/^[a-z0-9-]+$/),
            eyebrow: l10nText.optional(),
            title: l10nText,
            cta: l10nText,
            tone: z.enum(["orange", "teal", "purple"]).optional(),
          }),
        )
        .max(3)
        .default([]),
      /** Subtitle under "Featured Products" (198:216); shown only when staff flagged products. */
      featuredSubtitle: l10nText.optional(),
      /**
       * Hero A slides (Figma 198:8), up to 4, one slide tab each (198:20). Each promotes a category
       * of the catalogue by handle; its product photo and "Starting" price come from that category.
       * `secondary` is the outlined second button: a path on this site.
       */
      heroSlides: z
        .array(
          z
            .strictObject({
              category: z.string().regex(/^[a-z0-9-]+$/),
              tab: l10nText,
              eyebrow: l10nText.optional(),
              title: l10nText,
              subtitle: l10nText.optional(),
              /** After the price: "per camera · 2MP and 4MP" (198:15). */
              priceNote: l10nText.optional(),
              cta: l10nText,
              secondary: z
                .strictObject({ label: l10nText, path: z.string().regex(/^\/[a-z0-9/-]*$/) })
                .optional(),
              /**
               * A banner photo shown full-bleed behind the text instead of the category's product
               * photo (dark gradient from the left keeps the text readable). `imageMobile`: a
               * narrower crop for phones (768 wide); the desktop image is used when absent.
               */
              image: bannerImage.optional(),
              imageMobile: bannerImage.optional(),
              /** The banner's finished artwork with its words drawn in (needs `image`). */
              artwork: z.boolean().optional(),
              /** The Bangla artwork for /bn (and its phone crop); `image` / `imageMobile` when absent. */
              imageBn: bannerImage.optional(),
              imageMobileBn: bannerImage.optional(),
              /** The banner's target when it is not its category: a page path, like the admin's `link`. */
              link: z
                .string()
                .regex(/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/, "a path on this site, like /delivery")
                .optional(),
            })
            .refine(...ARTWORK_NEEDS_IMAGE)
            .refine(...SLIDE_ARTWORK_NEEDS_PHONE)
            .refine(...BN_SLIDE_NEEDS_PHONE_BN),
        )
        .max(4)
        .refine(...allOrNoneArtwork("The hero slides"))
        .default([]),
      /**
       * The two side banners next to the slider (198:33), each with a category's product photo,
       * or `image` (a banner photo behind the text, as on the slides).
       */
      heroBanners: z
        .array(
          z
            .strictObject({
              category: z.string().regex(/^[a-z0-9-]+$/),
              eyebrow: l10nText.optional(),
              title: l10nText,
              cta: l10nText,
              image: bannerImage.optional(),
              artwork: z.boolean().optional(),
              imageBn: bannerImage.optional(),
              /** The banner's target when it is not its category: a page path, like the admin's `link`. */
              link: z
                .string()
                .regex(/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/, "a path on this site, like /delivery")
                .optional(),
            })
            .refine(...ARTWORK_NEEDS_IMAGE),
        )
        .max(2)
        .refine(...allOrNoneArtwork("The side banners"))
        .default([]),
      /**
       * Optional mega menu promo tiles (F-07b 252:44870): one per top-level category handle,
       * linking to an existing category of the catalogue. Omitted when absent.
       */
      menuPromos: z
        .array(
          z.strictObject({
            menuCategory: z.string().regex(/^[a-z0-9-]+$/),
            category: z.string().regex(/^[a-z0-9-]+$/),
            eyebrow: l10nText.optional(),
            title: l10nText,
            subtitle: l10nText.optional(),
            cta: l10nText,
          }),
        )
        .default([]),
      /**
       * Shop by place tiles (T-01 198:178): up to 4 cards (e.g. Home, Shop & Office), each linking
       * to an existing category of the catalogue. Omitted when empty. `package`: while the
       * package builder is on, the tile opens that ready-made package on the builder hub instead
       * (issue 563); the category stays the link while it is off.
       */
      shopByPlace: z
        .array(
          z.strictObject({
            category: z.string().regex(/^[a-z0-9-]+$/),
            package: z.enum(["home", "shop", "office", "factory"]).optional(),
            title: l10nText,
            subtitle: l10nText.optional(),
            icon: z.string().min(1).optional(),
          }),
        )
        .max(4)
        .default([]),
      /**
       * Shop by need tiles (T-01 198:194): up to 5 photo tiles, each linking to an existing
       * category of the catalogue. Omitted when empty.
       */
      shopByNeed: z
        .array(
          z.strictObject({
            category: z.string().regex(/^[a-z0-9-]+$/),
            title: l10nText,
            /** One short line under the title on the colour tile (a true fact, no offer). */
            subtitle: l10nText.optional(),
            icon: z.string().min(1).optional(),
          }),
        )
        .max(5)
        .default([]),
    })
    .default({
      promoBanners: [],
      heroSlides: [],
      heroBanners: [],
      shopByPlace: [],
      shopByNeed: [],
      menuPromos: [],
    }),
  /**
   * The sign-in pages' dark panel: `panelImage` fills its upper area (its bottom should fade to
   * near-black, under the panel's text) instead of the grid of product photos. A file in the
   * client's brand folder: `/brand/banners/<name>.webp` (`clients/<id>/brand/banners/`).
   */
  auth: z
    .strictObject({
      panelImage: z
        .string()
        .regex(
          /^\/brand\/banners\/[a-z0-9-]+\.(?:webp|avif|jpg|png)$/,
          "a /brand/banners/<name>.webp path",
        )
        .optional(),
    })
    .default({}),
  seed: z.strictObject({
    contact: z.strictObject({
      phone: z.string().min(1),
      email: z.email().optional(),
      address,
    }),
    showrooms: z.array(showroom).min(1),
    // VAT is configurable (owner decision 3 Dec 2026): 0 % and tax-inclusive prices until confirmed.
    tax: z
      .strictObject({
        vatRatePct: z.number().min(0).max(100),
        pricesIncludeTax: z.boolean(),
      })
      .default({ vatRatePct: 0, pricesIncludeTax: true }),
    // Home-delivery fees in whole BDT; store pickup is free. Editable in admin after seeding.
    delivery: z
      .strictObject({
        insideDhaka: z.number().int().min(0),
        outsideDhaka: z.number().int().min(0),
      })
      .default({ insideDhaka: 60, outsideDhaka: 120 }),
    legal: z
      .strictObject({
        tradeLicence: z.string().optional(),
        tin: z.string().optional(),
        bin: z.string().optional(),
        dbid: z.string().optional(),
      })
      .default({}),
    social: z.record(z.string(), z.url()).default({}),
    analytics: z.record(z.string(), z.string()).default({}),
    /** Service promises the shop makes; the storefront mentions returns only with a policy. */
    support: z
      .strictObject({
        returnPolicySummary: l10nText.optional(),
        returnPeriodDays: z.number().int().min(1).max(365).optional(),
        surveyArea: l10nText.optional(),
      })
      .default({}),
  }),
});

export type Client = z.output<typeof clientSchema>;
export type FeatureFlag = keyof z.output<typeof featureFlagsSchema>;
