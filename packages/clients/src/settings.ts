import { z } from "zod";
import { DEFAULT_BUILDER_SETTINGS } from "./builder.ts";
import { campaignPagesSchema } from "./campaign-pages.ts";
import { homeBannersSchema } from "./home-banners.ts";
import { notificationsSettingsSchema } from "./notifications.ts";
import { shopByNeedSchema } from "./shop-by-need.ts";
import { builderSettingsSchema } from "./builder-settings.ts";
import { CRAWLER_IDS } from "./robots.ts";
import type { Client } from "./schema.ts";
import {
  emptySeoTemplates,
  SEO_PAGE_TYPE_KEYS,
  templateProblem,
  type SeoField,
  type SeoPageType,
} from "./seo-templates.ts";

/**
 * Admin settings stored by the backend `shop_settings` module (#367, #627; data-model.md §2.8).
 * Shared by the backend (validation on save) and the storefront (types of
 * `GET /store/settings/business`). No `import.meta` here: the backend's Jest loads this file.
 */

/** EN + বাংলা text; Bangla may be empty until translated. */
const text = (max = 300) => z.strictObject({ en: z.string().max(max), bn: z.string().max(max) });
const nullable = <T extends z.ZodType>(t: T) => t.nullable().default(null);

/** BD mobile: 01XXXXXXXXX (spaces/dashes allowed, optional +880 instead of the leading 0). */
export const bdMobile = z
  .string()
  .max(30)
  .refine((v) => /^(?:\+?880|0)1[3-9]\d{8}$/.test(v.replace(/[\s-]/g, "")), {
    message: "BD mobile number like 01XXXXXXXXX",
  });
/** Any phone number (landline hotlines included). */
const phone = z.string().regex(/^\+?[\d][\d\s-]{5,19}$/, "phone number");
const email = nullable(z.email().max(254));
/** "https://shop.com@other.com" leads to other.com. */
const NAME_IN_LINK = "link without a name before an @";
const noNameInLink = (v: string) => {
  try {
    const { username, password } = new URL(v);
    return !username && !password;
  } catch {
    return true; // not a link at all: the check before this one says so
  }
};
const url = nullable(
  z
    .url({ protocol: /^https?$/ })
    .max(500)
    .refine(noNameInLink, NAME_IN_LINK),
);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM");

const addressText = z.strictObject({
  street: z.string().max(200),
  building: z.string().max(100),
  floor: z.string().max(50),
  shop: z.string().max(100),
  area: z.string().max(100),
  city: z.string().max(100),
  postcode: z.string().max(20),
});

export const businessSettingsSchema = z.strictObject({
  trading_name: text(120),
  legal_name: z.string().min(1).max(200),
  short_name: z.string().min(1).max(60),
  tagline: text(160),
  // The footer's about paragraph (Figma 3:204); blank = the storefront shows the tagline there.
  // Settings saved before the field existed load as blank.
  about: text(300).default({ en: "", bn: "" }),
  hotline: bdMobile,
  phones: z
    .array(
      z.strictObject({
        label: z.enum(["sales", "support", "installation", "accounts", "other"]),
        number: phone,
      }),
    )
    .max(10),
  whatsapp: nullable(bdMobile),
  emails: z.strictObject({ info: email, sales: email, support: email }),
  domain: z
    .string()
    .max(253)
    .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, "domain like example.com"),
  // Address: text per language; country and map pin once (lead decision, 3 Dec 2026).
  address: z.strictObject({
    en: addressText,
    bn: addressText,
    country: z.string().length(2),
    lat: nullable(z.number().min(-90).max(90)),
    lng: nullable(z.number().min(-180).max(180)),
    maps_url: url,
  }),
  opening_hours: z
    .array(
      z
        .strictObject({
          day: z.enum(["sat", "sun", "mon", "tue", "wed", "thu", "fri"]),
          open: nullable(time),
          close: nullable(time),
          closed: z.boolean(),
        })
        // A day that is open needs both times (#760, lead decision 3 Dec 2026).
        .superRefine((h, ctx) => {
          if (h.closed) return;
          for (const k of ["open", "close"] as const) {
            if (h[k] === null)
              ctx.addIssue({ code: "custom", path: [k], message: "HH:MM time needed when open" });
          }
        }),
    )
    .max(7),
  holiday_note: text(300),
  social: z.strictObject({
    facebook: url,
    youtube: url,
    instagram: url,
    tiktok: url,
    linkedin: url,
  }),
  // Shown publicly (footer, invoices). TIN: 12 digits; BIN: 9 or 13 digits.
  legal: z.strictObject({
    trade_licence: nullable(z.string().max(60)),
    tin: nullable(z.string().regex(/^\d{12}$/, "TIN: 12 digits")),
    bin: nullable(z.string().regex(/^\d{9}(\d{4})?$/, "BIN: 9 or 13 digits")),
    dbid: nullable(z.string().max(60)),
  }),
  support: z.strictObject({
    hours: z.string().max(120),
    return_policy_summary: text(600),
    // The number in "7-Day Replacement" (home trust strip, issue 880); none = no number shown.
    return_period_days: nullable(z.number().int().min(1).max(365)),
    // Where the free site survey is offered ("Dhaka city & nearby"); blank = no area shown.
    survey_area: text(80).default({ en: "", bn: "" }),
  }),
  // Up to 5 short claims for the service strips (Figma 3:154, 198:91), e.g. "Official warranty" (Owner or Content & SEO).
  highlights: z.array(text(60)).max(5),
});

/**
 * Online payment marks the footer can draw ("We accept", Figma 232:812), in Figma's order. The
 * list a shop shows is never stored: `GET /store/settings/storefront` works it out from the
 * gateways its checkout offers (`payment_marks`).
 */
export const PAYMENT_MARKS = ["bkash", "nagad", "rocket", "visa", "mastercard", "amex"] as const;
export type PaymentMark = (typeof PAYMENT_MARKS)[number];

/**
 * Where listings (category and brand pages) put sold-out products (issue 817): `last` (after the
 * products that can be bought), `natural` (where the sort puts them) or `hide` (left out; the
 * product page and search still have them).
 */
export const OUT_OF_STOCK_LISTING = ["last", "natural", "hide"] as const;
export type OutOfStockListing = (typeof OUT_OF_STOCK_LISTING)[number];

export const stockSettingsSchema = z.strictObject({
  /** Available quantity at or above this is "In stock"; 1 … below is "Low stock". */
  in_stock_min: z.number().int().min(1).max(1000),
  /** Optional so values saved before issue 817 stay valid; absent = `last`. */
  out_of_stock_listing: z.enum(OUT_OF_STOCK_LISTING).optional(),
});

export const pricingSettingsSchema = z.strictObject({
  /** Only the Owner saves a price below cost plus this percent (#2435). 0 = the cost is the limit. */
  min_margin_pct: z.number().int().min(0).max(99),
});

export const demandSettingsSchema = z.strictObject({
  notify_me: z.boolean(),
  product_requests: z.boolean(),
  /**
   * "N people are waiting for this" on a sold-out product page (issue 817). Optional so values
   * saved before it stay valid; absent = off.
   */
  waiting_count: z.boolean().optional(),
  /** Shown only from this many people, never "1 person" (at least 2); absent = 3. */
  waiting_count_min: z.number().int().min(2).max(1000).optional(),
});

export const quotationsSettingsSchema = z.strictObject({
  /**
   * Days after a quotation expires that its share link still opens (issue 1786); null = the link
   * does not end by itself.
   */
  link_days: z.number().int().min(1).max(365).nullable(),
});

/**
 * The payment methods the checkout can offer (#494), by the code the Store API uses. Whether a
 * method is offered at all still comes from the launch rule (COD with delivery, showroom with
 * pickup) and, for an online gateway, its switch and keys under Integrations.
 */
export const PAYMENT_METHOD_CODES = ["cod", "showroom", "sslcommerz", "bkash", "nagad"] as const;
export type PaymentMethodCode = (typeof PAYMENT_METHOD_CODES)[number];

/**
 * An image staff uploaded to the media library (theme logos, payment method logos): an https URL
 * (the backend checks the media host, type and size on save) and its pixel size, read from the
 * file on upload.
 */
export const uploadedImageSchema = z.strictObject({
  url: z.string().max(500).startsWith("https://"),
  width: z.number().int().min(1).max(4096),
  height: z.number().int().min(1).max(4096),
});

/** A district id from the checkout's district list (`@technova/ui` bd-geo), e.g. "dhaka". */
const districtId = z.string().regex(/^[a-z][a-z-]{1,30}$/, "district id");
const taka = z.number().int().min(1).max(100_000_000);
/** The online methods a fee can be set on (issue 494); cash on delivery and showroom never. */
export const FEE_METHOD_CODES: readonly PaymentMethodCode[] = ["sslcommerz", "bkash", "nagad"];
/** Online-payment fee to the customer: 0–10 %, at most 2 decimals; 0 = no fee. */
const feePercent = z
  .number()
  .min(0)
  .max(10)
  .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, "at most 2 decimals");

export const paymentMethodRuleSchema = z
  .strictObject({
    code: z.enum(PAYMENT_METHOD_CODES),
    /** The name the checkout shows. */
    name: z.strictObject({ en: z.string().trim().min(1).max(60), bn: z.string().trim().max(60) }),
    /** Offered only when the cart's items total at least this (whole taka); null = no minimum. */
    min_order: taka.nullable(),
    /** Offered only up to this items total; null = no limit. */
    max_order: taka.nullable(),
    /** Offered only for addresses in these districts; empty = every district. */
    districts: z.array(districtId).max(64),
    /**
     * Fee the customer pays for this online method (issue 494), percent of items + delivery,
     * rounded up to whole taka. Rules saved before the fee existed read as 0.
     */
    fee_percent: feePercent.default(0),
    /**
     * The method's logo on the payment step (issue 1115; Figma T-07 198:7760 "Gateway logo
     * (uploaded in admin)"): an image on the shop's media host and its pixel size. Absent = the
     * built-in icon.
     */
    logo: uploadedImageSchema.optional(),
  })
  .refine((m) => m.min_order === null || m.max_order === null || m.min_order <= m.max_order, {
    message: "the minimum order is above the maximum",
    path: ["max_order"],
  })
  .refine((m) => m.fee_percent === 0 || FEE_METHOD_CODES.includes(m.code), {
    message: "only online payment methods can carry a fee",
    path: ["fee_percent"],
  });
export type PaymentMethodRule = z.output<typeof paymentMethodRuleSchema>;

/**
 * Admin → Payments (#494): one entry per method, in the order the checkout lists them, with the
 * customer's fee for the online ones (issue 494).
 */
export const paymentsSettingsSchema = z
  .strictObject({
    methods: z.array(paymentMethodRuleSchema).max(PAYMENT_METHOD_CODES.length),
    /**
     * Pickup hold time (issue 524): hours an unpaid "Pay at showroom" pickup order is kept from
     * when it was placed; after that it is cancelled and its stock released. null or absent =
     * never (the default; values saved before it stay valid). At most 30 days.
     */
    pickup_hold_hours: z.number().int().min(1).max(720).nullable().optional(),
    /**
     * When the hold time was last switched on (from none to a number), ISO. Written by the
     * backend on save, never taken from the form: an order's hold counts from this moment when it
     * was placed before it, so switching the hold on never cancels old orders at once.
     */
    pickup_hold_since: z.string().max(40).nullable().optional(),
  })
  .refine((v) => new Set(v.methods.map((m) => m.code)).size === v.methods.length, {
    message: "a payment method is listed twice",
    path: ["methods"],
  });
export type PaymentsSettings = z.output<typeof paymentsSettingsSchema>;

/** The built-in names, the same as the storefront's catalogue (messages/*.json `checkout`). */
export const PAYMENT_METHOD_NAMES: Record<PaymentMethodCode, { en: string; bn: string }> = {
  cod: { en: "Cash on Delivery", bn: "ক্যাশ অন ডেলিভারি" },
  showroom: { en: "Pay at showroom", bn: "শোরুমে পেমেন্ট" },
  sslcommerz: {
    en: "Card, mobile banking or net banking",
    bn: "কার্ড, মোবাইল ব্যাংকিং বা নেট ব্যাংকিং",
  },
  bkash: { en: "bKash", bn: "bKash" },
  nagad: { en: "Nagad", bn: "Nagad" },
};

/** Every method with its built-in name and no limits, in the launch order. */
export const defaultPayments = (): PaymentsSettings => ({
  methods: PAYMENT_METHOD_CODES.map((code) => ({
    code,
    name: { ...PAYMENT_METHOD_NAMES[code] },
    min_order: null,
    max_order: null,
    districts: [],
    fee_percent: 0,
  })),
});

/**
 * The saved rules with every method present: a method missing from the saved list (one added
 * in a later release) follows the listed ones with its defaults. `saved` null = nothing saved.
 */
export function paymentRules(saved: PaymentsSettings | null | undefined): PaymentMethodRule[] {
  // Rules saved before the fee existed (issue 494) have no `fee_percent`: no fee. A fee on a
  // method that is paid later is never charged, whatever was stored.
  const listed = (saved?.methods ?? []).map((m) => ({
    ...m,
    fee_percent: FEE_METHOD_CODES.includes(m.code)
      ? ((m as { fee_percent?: number }).fee_percent ?? 0)
      : 0,
  }));
  const missing = defaultPayments().methods.filter((d) => !listed.some((m) => m.code === d.code));
  return [...listed, ...missing];
}

/** Said by the server and, in English and বাংলা, by the VAT form (issue 2122). */
export const VAT_ON_TOP_REFUSED =
  "VAT on top of the prices is not supported. Turn on “Prices already include VAT”, or set the rate to 0.";

export const taxSettingsSchema = z
  .strictObject({
    vat_rate_pct: z.number().min(0).max(100),
    prices_include_tax: z.boolean(),
  })
  .refine((t) => t.vat_rate_pct === 0 || t.prices_include_tax, {
    path: ["prices_include_tax"],
    message: VAT_ON_TOP_REFUSED,
  });

/**
 * Free home delivery (issue 964): a cart whose items total at least `free_over` whole taka pays
 * no delivery fee. null = no free delivery. Store pickup is free either way. Input validation
 * only: the amount is not a stored setting, it lives in the shipping options' prices.
 */
export const deliverySettingsSchema = z.strictObject({
  free_over: z.number().int().min(1).max(10_000_000).nullable(),
});

/** Staff addresses that get the new-order alert. */
export const orderAlertsSettingsSchema = z.strictObject({
  emails: z.array(z.email()).max(10),
});

/**
 * Staff sign-in rules (issue 288). Every field has a default, so `{}` (or no saved value) means
 * the defaults. Lockout: wrong passwords for one account from one network, and from all networks
 * together, inside `lock_minutes`; the lock lasts `lock_minutes`. Sessions: idle and absolute
 * limits (the absolute limit cannot pass the 10-hour session cookie). Passwords: minimum length
 * and how many earlier passwords cannot be used again.
 */
export const staffLoginSettingsSchema = z
  .strictObject({
    lock_network_failures: z.number().int().min(3).max(20).default(5),
    lock_account_failures: z.number().int().min(10).max(500).default(50),
    lock_minutes: z.number().int().min(5).max(1440).default(15),
    idle_minutes: z.number().int().min(5).max(600).default(30),
    absolute_hours: z.number().int().min(1).max(10).default(10),
    password_min_length: z.number().int().min(12).max(64).default(12),
    password_history: z.number().int().min(0).max(10).default(5),
  })
  .refine((v) => v.lock_account_failures > v.lock_network_failures, {
    path: ["lock_account_failures"],
    message: "must be more than lock_network_failures",
  });

/** The Builder rules accessory slots (#1341: 7 with rack and monitor), from the defaults. */
export const BUILDER_ACCESSORY_KEYS: readonly string[] = Object.keys(
  DEFAULT_BUILDER_SETTINGS.accessories,
);

/** Courier slugs with a public tracking page (#624's list in `GET /admin/couriers`, minus "other"). */
export const COURIER_SLUGS = [
  "pathao",
  "steadfast",
  "redx",
  "paperfly",
  "ecourier",
  "sundarban",
] as const;

/** An https link with `{tracking_number}` where the number goes. */
const trackingUrlTemplate = z
  .url({ protocol: /^https$/ })
  .max(500)
  .refine((v) => v.includes("{tracking_number}"), {
    message: "must be an https link containing {tracking_number}",
  })
  .refine(noNameInLink, NAME_IN_LINK);

/** Tracking link per courier; empty until staff set them (we do not guess courier URLs). */
export const couriersSettingsSchema = z.strictObject({
  tracking_url_templates: z.partialRecord(z.enum(COURIER_SLUGS), trackingUrlTemplate),
});

/**
 * Theme & Layout (issue 353): what the shop may switch in admin. Designed options only, never
 * a free colour or size. `palette` is one of the ids in `clients/<id>/theme.json` (the designed
 * Figma modes); the backend checks it against that file on save. A new switch joins this schema
 * as an enum once its options are drawn in Figma. Card style and corner radius are not switches
 * (dropped from epic 855 by the owner, 19 Dec 2026).
 */

/**
 * Feature flag registry (issue 355): the switches a shop may flip at runtime. `seed` is the first
 * value, taken from client.json `features`. A feature joins this list when the storefront reads
 * its flag at runtime; an unknown key is rejected on save.
 */
export const FEATURE_FLAGS = {
  installation: {
    description: "Installation service wording on product pages, home and footer",
    areas: ["storefront"],
    seed: (c: Client) => c.features.installation,
  },
  package_builder: {
    description: "CCTV Package Builder: its pages, links and Store API (off until it is ready)",
    areas: ["storefront", "backend"],
    seed: (c: Client) => c.features.packageBuilder,
  },
  security_builder: {
    description: "Security Package Builder (door access): its Store API (off until it is ready)",
    areas: ["backend"],
    seed: () => false,
  },
  shopper_dark_mode: {
    description: "Light / dark switch for shoppers in the header",
    areas: ["storefront"],
    seed: (c: Client) => c.features.darkMode,
  },
  store_pickup: {
    description:
      "Store pickup at the showroom: the checkout option, Pay at showroom, product and footer lines, Store API",
    areas: ["storefront", "backend"],
    seed: () => true,
  },
  // Wishlist and compare (issues 1426, 1427): on unless the shop switches them off.
  wishlist: {
    description:
      "Wishlist: header heart, card and product page buttons, /account/wishlist, Store API",
    areas: ["storefront", "backend"],
    seed: () => true,
  },
  compare: {
    description: "Compare products: header icon, card and product page buttons, the /compare tool",
    areas: ["storefront"],
    seed: () => true,
  },
  // Product reviews and questions (issues 1428, 1429): on unless the shop switches them off.
  reviews: {
    description: "Product reviews: rating line, Reviews tab, AggregateRating JSON-LD, Store API",
    areas: ["storefront", "backend"],
    seed: () => true,
  },
  qna: {
    description: "Product questions and answers: the Questions tab and its Store API",
    areas: ["storefront", "backend"],
    seed: () => true,
  },
  bangla_site: {
    description:
      "Bangla site at /bn: the language switch, hreflang and the /bn sitemap (off: /bn answers 302 to English)",
    areas: ["storefront", "backend"],
    seed: (c: Client) => c.features.bangla,
  },
} as const;
export type ThemeFlag = keyof typeof FEATURE_FLAGS;

/**
 * Flags that read as on when a saved theme has no value for them: switches added after themes
 * were already published, for a feature the shop had before (issue 1434). Everything else reads
 * a missing flag as before.
 */
export const DEFAULT_ON_FLAGS = [
  "store_pickup",
  // Wishlist and compare (issues 1426, 1427).
  "wishlist",
  "compare",
  // Product reviews and questions (issues 1428, 1429).
  "reviews",
  "qna",
  // Bangla site (issue 1435).
  "bangla_site",
] as const satisfies readonly ThemeFlag[];
export type DefaultOnFlag = (typeof DEFAULT_ON_FLAGS)[number];

/** Whether a saved theme's `flags` leave `flag` on: its value, else on for a default-on flag. */
export function themeFlagValue(flags: unknown, flag: ThemeFlag): boolean {
  const value = (flags as Record<string, unknown> | null | undefined)?.[flag];
  return typeof value === "boolean"
    ? value
    : (DEFAULT_ON_FLAGS as readonly string[]).includes(flag);
}

/** Home hero versions drawn in Figma (246:14417): A slider, B scene + search, C story. */
export const HERO_VARIANTS = ["a", "b", "c"] as const;
export type HeroVariant = (typeof HERO_VARIANTS)[number];

/**
 * Desktop header styles (issue 363): `v2` the master header with a mega menu per category (45:16722,
 * the default), `v1` the alternative header with a "Browse categories" vertical mega menu
 * (12:3164). Phones and tablets keep the same header in both.
 */
export const HEADER_VARIANTS = ["v2", "v1"] as const;
export type HeaderVariant = (typeof HEADER_VARIANTS)[number];

/**
 * Home layout presets (issue 362, Figma 140:2277): `a` Classic grid (140:2278, the default),
 * `b` Editorial (140:3368: photo category tiles, fewer product rows, no deals or promo rows),
 * `c` Deals-first (140:4610: a sale bar above the header, the flash deal first, then three
 * compact campaign tiles from the hero slides instead of the hero).
 */
export const HOME_LAYOUTS = ["a", "b", "c"] as const;
export type HomeLayout = (typeof HOME_LAYOUTS)[number];

/**
 * Sign-in page styles (issue 363): `c` In-site (F-21c 252:47619, the default), `a` Classic
 * (21a 121:16309: dark brand panel and a card), `b` Modern split (21 20:6810: photo panel).
 */
export const LOGIN_STYLES = ["c", "a", "b"] as const;
export type LoginStyle = (typeof LOGIN_STYLES)[number];

/**
 * Heading font (issue 361, Figma A08 144:1531): `inter` (the body font, the default) or one of
 * the display fonts the tokens ship (Poppins, Montserrat). Only the chosen one is downloaded;
 * Bangla and ৳ keep Hind Siliguri.
 */
export const HEADING_FONTS = ["inter", "poppins", "montserrat"] as const;
export type HeadingFont = (typeof HEADING_FONTS)[number];

/**
 * One uploaded logo (issue 357): an https image on the shop's media host (the backend checks the
 * host, type and size on save) and its pixel size, read from the file on upload.
 */
export const themeLogoSchema = uploadedImageSchema;
export type ThemeLogo = z.output<typeof themeLogoSchema>;

/**
 * Logo slots (issue 357, Figma A08 144:1531): `light` for light backgrounds, `dark` for the header
 * bar and other dark surfaces, `footer` (the dark footer; falls back to `dark`), `mark` (issue
 * 1423: the square mark the favicon, apple-touch and web-manifest icons are drawn from; square,
 * at least 512 px). An empty slot keeps the built-in logo or icons.
 */
export const MIN_MARK_SIDE = 512;
export const themeLogosSchema = z.strictObject({
  light: themeLogoSchema.optional(),
  dark: themeLogoSchema.optional(),
  footer: themeLogoSchema.optional(),
  mark: themeLogoSchema
    .refine((m) => m.width === m.height, "the square mark must be square")
    .refine((m) => m.width >= MIN_MARK_SIDE, `the square mark must be at least ${MIN_MARK_SIDE} px`)
    .optional(),
});
export type ThemeLogos = z.output<typeof themeLogosSchema>;

export const themeSettingsSchema = z.strictObject({
  palette: z
    .string()
    .regex(/^[a-z0-9-]+$/, "palette id")
    .max(60),
  /** A theme saved before the hero switch has no `hero`: it reads as hero A (issue 138). */
  hero: z.enum(HERO_VARIANTS).default("a"),
  /** The switches below (issues 361–363) read as the look before they existed when absent. */
  header: z.enum(HEADER_VARIANTS).default("v2"),
  home_layout: z.enum(HOME_LAYOUTS).default("a"),
  login: z.enum(LOGIN_STYLES).default("c"),
  heading_font: z.enum(HEADING_FONTS).default("inter"),
  flags: z.strictObject({
    installation: z.boolean(),
    shopper_dark_mode: z.boolean(),
    /** Optional: a theme saved before the builder existed has none (client.json decides). */
    package_builder: z.boolean().optional(),
    /** Optional and off when absent (issue 606). */
    security_builder: z.boolean().optional(),
    /** Optional: a theme saved before this switch has none and keeps pickup on (issue 1434). */
    store_pickup: z.boolean().optional(),
    /** Optional: a theme saved before these switches keeps them on (DEFAULT_ON_FLAGS; 1426, 1427). */
    wishlist: z.boolean().optional(),
    compare: z.boolean().optional(),
    /** Optional as well (DEFAULT_ON_FLAGS; 1428, 1429). */
    reviews: z.boolean().optional(),
    qna: z.boolean().optional(),
    /** Optional as well (DEFAULT_ON_FLAGS; 1435). */
    bangla_site: z.boolean().optional(),
  }),
  /** Uploaded logos (issue 357); absent = the client's built-in logos. */
  logos: themeLogosSchema.optional(),
});
export type ThemeSettings = z.output<typeof themeSettingsSchema>;

/** The look every installation starts with: the client's own palette. */
export function defaultTheme(client: Client): ThemeSettings {
  return {
    palette: client.theme.preset,
    hero: "a",
    header: "v2",
    home_layout: "a",
    login: "c",
    heading_font: "inter",
    flags: {
      installation: FEATURE_FLAGS.installation.seed(client),
      shopper_dark_mode: FEATURE_FLAGS.shopper_dark_mode.seed(client),
      package_builder: FEATURE_FLAGS.package_builder.seed(client),
      security_builder: FEATURE_FLAGS.security_builder.seed(),
      store_pickup: FEATURE_FLAGS.store_pickup.seed(),
      wishlist: FEATURE_FLAGS.wishlist.seed(),
      compare: FEATURE_FLAGS.compare.seed(),
      reviews: FEATURE_FLAGS.reviews.seed(),
      qna: FEATURE_FLAGS.qna.seed(),
      bangla_site: FEATURE_FLAGS.bangla_site.seed(client),
    },
  };
}

/**
 * Search engine connections (SEO Center, issue 526). `verification`: the `content` value of the
 * Google Search Console and Bing Webmaster verification meta tags (only the token, not the tag);
 * empty = no tag. The storefront renders them on the production host only. `connections`: a
 * manual status and note per account, for staff; API data is #573.
 */
const verificationToken = z
  .string()
  .trim()
  .max(100)
  .regex(/^[A-Za-z0-9_-]*$/, "the token only: letters, digits, - and _");
export const SEO_CONNECTIONS = [
  "search_console",
  "bing_webmaster",
  "merchant_center",
  "business_profile",
] as const;
export const CONNECTION_STATUSES = ["not_connected", "pending", "connected"] as const;
const connection = z.strictObject({
  status: z.enum(CONNECTION_STATUSES).default("not_connected"),
  note: z.string().trim().max(500).default(""),
});
export const seoSettingsSchema = z.strictObject({
  verification: z.strictObject({ google: verificationToken, bing: verificationToken }),
  connections: z.strictObject({
    search_console: connection,
    bing_webmaster: connection,
    merchant_center: connection,
    business_profile: connection,
  }),
});
export type SeoSettings = z.output<typeof seoSettingsSchema>;

export function defaultSeo(): SeoSettings {
  const none = { status: "not_connected" as const, note: "" };
  return {
    verification: { google: "", bing: "" },
    connections: {
      search_console: none,
      bing_webmaster: none,
      merchant_center: none,
      business_profile: none,
    },
  };
}

/** robots.txt (SEO Center, issue 520): the crawlers the shop blocks; [] = every crawler allowed. */
export const robotsSettingsSchema = z.strictObject({
  blocked: z
    .array(z.enum(CRAWLER_IDS))
    .max(CRAWLER_IDS.length)
    .transform((ids) => [...new Set(ids)]),
});
export type RobotsSettings = z.output<typeof robotsSettingsSchema>;

/**
 * Title and description templates per page type (SEO Center, issue 514; seo-templates.ts). "" =
 * the shop's built-in text. Unknown variables, stray braces and over-long text are refused.
 */
const templateText = (type: SeoPageType, field: SeoField) =>
  z
    .string()
    .trim()
    .default("")
    .superRefine((text, ctx) => {
      const problem = templateProblem(type, field, text);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    });
const templatePair = (type: SeoPageType) =>
  z.strictObject({
    title: z.strictObject({ en: templateText(type, "title"), bn: templateText(type, "title") }),
    description: z.strictObject({
      en: templateText(type, "description"),
      bn: templateText(type, "description"),
    }),
  });
export const seoTemplatesSettingsSchema = z.strictObject(
  Object.fromEntries(SEO_PAGE_TYPE_KEYS.map((t) => [t, templatePair(t)])) as {
    [K in SeoPageType]: ReturnType<typeof templatePair>;
  },
);

export const SETTINGS_SCHEMAS = {
  business: businessSettingsSchema,
  stock: stockSettingsSchema,
  pricing: pricingSettingsSchema,
  demand: demandSettingsSchema,
  tax: taxSettingsSchema,
  order_alerts: orderAlertsSettingsSchema,
  couriers: couriersSettingsSchema,
  theme: themeSettingsSchema,
  payments: paymentsSettingsSchema,
  seo: seoSettingsSchema,
  robots: robotsSettingsSchema,
  seo_templates: seoTemplatesSettingsSchema,
  /** The CCTV Package Builder's rules (issue 566, Admin → Builder rules). */
  builder: builderSettingsSchema,
  /** Home hero slides, side banners and promo banners (issue 1081); {} = client.json's. */
  home_banners: homeBannersSchema,
  /** Campaign landing pages and the offers hub (issues 242-244); seeded with none. */
  campaign_pages: campaignPagesSchema,
  /** Home "Shop by need" tiles (issue 1271); {} = client.json's. */
  shop_by_need: shopByNeedSchema,
  /** Notification templates per event and channel (issue 368). {} = built-in emails, SMS and push off. */
  notifications: notificationsSettingsSchema,
  /** When quotation share links end (issue 1786); off by default. */
  quotations: quotationsSettingsSchema,
  /** Staff sign-in rules (issue 288). {} = the defaults. */
  staff_login: staffLoginSettingsSchema,
} as const;

export type SettingKey = keyof typeof SETTINGS_SCHEMAS;
export type BusinessSettings = z.output<typeof businessSettingsSchema>;
export type DeliverySettings = z.output<typeof deliverySettingsSchema>;
export type ShopSettings = { [K in SettingKey]: z.output<(typeof SETTINGS_SCHEMAS)[K]> };

const blank = { en: "", bn: "" };

/**
 * First values for a fresh installation, from `clients/<id>/client.json` (#367). The seed
 * writes them only where a key is missing; after that the admin is the source.
 */
export function defaultSettings(client: Client): ShopSettings {
  const { contact, legal, social, tax } = client.seed;
  // Absent when client.json is read without the schema defaults (backend tests).
  const support = client.seed.support ?? {};
  const addr = { building: "", floor: "", shop: "", area: "", postcode: "" };
  return {
    business: {
      trading_name: { en: client.legalName, bn: "" },
      legal_name: client.legalName,
      short_name: client.displayName,
      tagline: blank,
      about: blank,
      hotline: contact.phone,
      phones: [],
      whatsapp: null,
      emails: { info: contact.email ?? null, sales: null, support: null },
      domain: client.domains[0]!,
      address: {
        en: { ...addr, street: contact.address.street, city: contact.address.locality },
        bn: { ...addr, street: "", city: "" },
        country: contact.address.country,
        lat: contact.address.geo?.lat ?? null,
        lng: contact.address.geo?.lng ?? null,
        maps_url: null,
      },
      opening_hours: [],
      holiday_note: blank,
      social: {
        facebook: social.facebook ?? null,
        youtube: social.youtube ?? null,
        instagram: social.instagram ?? null,
        tiktok: social.tiktok ?? null,
        linkedin: social.linkedin ?? null,
      },
      legal: {
        trade_licence: legal.tradeLicence ?? null,
        tin: legal.tin ?? null,
        bin: legal.bin ?? null,
        dbid: legal.dbid ?? null,
      },
      support: {
        hours: "",
        return_policy_summary: support.returnPolicySummary
          ? { en: support.returnPolicySummary.en, bn: support.returnPolicySummary.bn ?? "" }
          : blank,
        return_period_days: support.returnPeriodDays ?? null,
        survey_area: support.surveyArea
          ? { en: support.surveyArea.en, bn: support.surveyArea.bn ?? "" }
          : blank,
      },
      highlights: [],
    },
    stock: { in_stock_min: 4, out_of_stock_listing: "last" },
    pricing: { min_margin_pct: 0 },
    demand: { notify_me: true, product_requests: true, waiting_count: false, waiting_count_min: 3 },
    tax: { vat_rate_pct: tax.vatRatePct, prices_include_tax: tax.pricesIncludeTax },
    order_alerts: { emails: contact.email ? [contact.email] : [] },
    couriers: { tracking_url_templates: {} },
    theme: defaultTheme(client),
    payments: defaultPayments(),
    seo: defaultSeo(),
    robots: { blocked: [] },
    seo_templates: emptySeoTemplates(),
    home_banners: {},
    campaign_pages: { campaigns: [] },
    // The spec's starting values; the owner confirms the real installation bands before the
    // customer builder is switched on.
    // Read through the schema, so fields added since the contract's defaults get their own.
    builder: builderSettingsSchema.parse({
      ...structuredClone(DEFAULT_BUILDER_SETTINGS),
      installation: {
        ...structuredClone(DEFAULT_BUILDER_SETTINGS.installation),
        // The client's preset (client.json `builder`); absent when client.json is read without
        // the schema defaults (backend tests).
        pricing: client.builder?.installationPricing ?? "bands",
      },
    }),
    shop_by_need: {},
    notifications: { templates: {} },
    quotations: { link_days: null },
    staff_login: staffLoginSettingsSchema.parse({}),
  };
}

/** Readable validation errors for the free-delivery form (issue 964). */
export function validateDelivery(value: unknown) {
  const result = deliverySettingsSchema.safeParse(value);
  return result.success
    ? { ok: true as const, value: result.data }
    : { ok: false as const, error: z.prettifyError(result.error) };
}

/** A value that passes, in the place of a saved one that the rules of today would refuse. */
const STANDS_IN: Record<string, string | null> = {
  "business.address.maps_url": null,
  "business.social.facebook": null,
  "business.social.youtube": null,
  "business.social.instagram": null,
  "business.social.tiktok": null,
  "business.social.linkedin": null,
  ...Object.fromEntries(
    COURIER_SLUGS.map((slug) => [
      `couriers.tracking_url_templates.${slug}`,
      "https://example.com/{tracking_number}",
    ]),
  ),
};
type Fields = Record<PropertyKey, unknown>;
const at = (value: unknown, path: readonly PropertyKey[]): unknown =>
  path.reduce<unknown>(
    (o, k) => (o && typeof o === "object" ? (o as Fields)[k] : undefined),
    value,
  );
const put = (value: unknown, path: readonly PropertyKey[], to: unknown) => {
  (at(value, path.slice(0, -1)) as Fields)[path.at(-1)!] = to;
};

/**
 * The setting by its schema. A link that is saved already and comes back as it was is accepted,
 * also when the rules for links are stricter today: it must not keep the rest from being saved.
 */
export function parseSetting<K extends SettingKey>(
  key: K,
  value: unknown,
  saved?: unknown,
): z.ZodSafeParseResult<ShopSettings[K]> {
  const schema = SETTINGS_SCHEMAS[key] as unknown as z.ZodType<ShopSettings[K]>;
  const result = schema.safeParse(value);
  if (result.success) return result;
  const kept = result.error.issues
    .map((i) => i.path)
    .filter((path) => {
      const now = at(value, path);
      return (
        [key, ...path].join(".") in STANDS_IN && typeof now === "string" && now === at(saved, path)
      );
    });
  if (!kept.length) return result;
  const copy = structuredClone(value);
  for (const path of kept) put(copy, path, STANDS_IN[[key, ...path].join(".")]);
  const rest = schema.safeParse(copy);
  if (rest.success) for (const path of kept) put(rest.data, path, at(value, path));
  return rest;
}

/** Readable validation errors for an admin form. */
export function validateSetting(key: string, value: unknown, saved?: unknown) {
  if (!Object.hasOwn(SETTINGS_SCHEMAS, key))
    return { ok: false as const, error: `Unknown setting: ${key}` };
  const result = parseSetting(key as SettingKey, value, saved);
  return result.success
    ? { ok: true as const, value: result.data }
    : { ok: false as const, error: z.prettifyError(result.error) };
}
