/**
 * The shared settings schemas from `@technova/clients/settings` (TypeScript ESM, loaded by Node's
 * type stripping at runtime and by Jest's transform in tests). Required by a non-literal
 * specifier so tsc does not pull the package into the backend's CommonJS program; the types
 * below are the part the backend uses.
 */
export const SETTING_KEYS = [
  "business",
  "stock",
  "pricing",
  "demand",
  "tax",
  "order_alerts",
  "couriers",
  "theme",
  "payments",
  "seo",
  "robots",
  "seo_templates",
  "home_banners",
  "builder",
  "campaign_pages",
  "shop_by_need",
  "notifications",
  "staff_login",
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

type Validation = { ok: true; value: Record<string, unknown> } | { ok: false; error: string };

type SettingsPackage = {
  validateSetting(key: string, value: unknown): Validation;
  validateDelivery(
    value: unknown,
  ): { ok: true; value: { free_over: number | null } } | { ok: false; error: string };
  defaultSettings(client: unknown): Record<SettingKey, Record<string, unknown>>;
  COURIER_SLUGS: readonly string[];
  BUILDER_ACCESSORY_KEYS: readonly string[];
  defaultTheme(client: unknown): Record<string, unknown>;
  PAYMENT_MARKS: readonly string[];
  PAYMENT_METHOD_CODES: readonly ["cod", "showroom", "sslcommerz", "bkash", "nagad"];
  paymentRules(saved: unknown): PaymentMethodRule[];
  DEFAULT_ON_FLAGS: readonly DefaultOnFlag[];
  themeFlagValue(flags: unknown, flag: string): boolean;
};

/**
 * Theme switches that read as on when a saved theme has no value (`DEFAULT_ON_FLAGS` in
 * @technova/clients; a unit test keeps this type equal to that list).
 */
export type DefaultOnFlag =
  "store_pickup" | "wishlist" | "compare" | "reviews" | "qna" | "bangla_site";

/** One payment method's admin rules (#494; `paymentMethodRuleSchema` in @technova/clients). */
export type PaymentMethodRule = {
  code: string;
  name: { en: string; bn: string };
  min_order: number | null;
  max_order: number | null;
  districts: string[];
  /** Customer's fee for an online method (issue 494), percent; always 0 for COD and showroom. */
  fee_percent: number;
  /** The method's logo uploaded in Admin → Payments (issue 1115); absent = the built-in icon. */
  logo?: { url: string; width: number; height: number };
};

const specifier: string = "@technova/clients/settings";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg = require(specifier) as SettingsPackage;

export const validateSetting = pkg.validateSetting;
/** `{free_over}` of the free-delivery form (issue 964): a whole amount from 1, or null. */
export const validateDelivery = pkg.validateDelivery;
export const defaultSettings = pkg.defaultSettings;
/** Couriers with a tracking URL template (#684); the shipment form adds "other". */
export const COURIER_SLUGS = pkg.COURIER_SLUGS;
/** The Builder rules accessory slots (#1341), from the shared defaults. */
export const BUILDER_ACCESSORY_KEYS = pkg.BUILDER_ACCESSORY_KEYS;

export const defaultTheme = pkg.defaultTheme;
/** Default-on theme switches and how a saved theme's flag reads (issues 1426, 1427, 1434). */
export const DEFAULT_ON_FLAGS = pkg.DEFAULT_ON_FLAGS;
export const themeFlagValue = pkg.themeFlagValue;
/** The footer's online payment marks, in display order (issue 945). */
export const PAYMENT_MARKS = pkg.PAYMENT_MARKS;
/** Admin → Payments rules for every method, in checkout order (saved list, then defaults). */
export const paymentRules = pkg.paymentRules;
/** The payment methods the checkout can offer, by Store API code (#494). */
export const PAYMENT_METHOD_CODES = pkg.PAYMENT_METHOD_CODES;

type PaymentFeePackage = {
  paymentFee(base: number, percent: number): number;
  paymentFeeOf(line: { metadata?: unknown } | null | undefined): {
    code: string;
    percent: number;
  } | null;
  withoutPaymentFee<T extends { metadata?: unknown }>(
    lines: readonly T[] | null | undefined,
  ): { items: T[]; fee: number; percent: number };
};
const feeSpecifier: string = "@technova/clients/payment-fee";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const feePkg = require(feeSpecifier) as PaymentFeePackage;
/** The online-payment fee (issue 494): ceil(base × percent / 100) in whole taka. */
export const paymentFee = feePkg.paymentFee;
/** `metadata.payment_fee` of a cart or order line, or null for a product line. */
export const paymentFeeOf = feePkg.paymentFeeOf;
/** Lines without the fee line, the fee and its percent. */
export const withoutPaymentFee = feePkg.withoutPaymentFee;

type ReturnedItemsPackage = {
  returnedItems<
    T extends {
      quantity: unknown;
      unit_price?: unknown;
      subtotal?: unknown;
      adjustments?: ({ amount?: unknown } | null)[] | null;
      detail?: { return_received_quantity?: unknown; return_dismissed_quantity?: unknown } | null;
    },
  >(
    lines: readonly T[],
  ): {
    items: { line: T; returned: number; remaining: number; ordered: number }[];
    subtotal: number;
    discount: number;
    total: number;
  };
};
const returnedSpecifier: string = "@technova/clients/returned-items";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const returnedPkg = require(returnedSpecifier) as ReturnedItemsPackage;
/** An order's lines as ordered, and what came back (issue 2047). */
export const returnedItems = returnedPkg.returnedItems;

type CouponPartPackage = {
  couponPart(
    lines: readonly {
      adjustments?: ({ code?: string | null; amount?: unknown } | null)[] | null;
    }[],
    code: string | null | undefined,
    discount: number,
  ): number;
  discountLines(
    discount: number,
    couponDiscount: number,
    sum?: { others: readonly number[]; total: number },
  ): { automatic: number; coupon: number };
};
const couponPartSpecifier: string = "@technova/clients/coupon-part";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const couponPartPkg = require(couponPartSpecifier) as CouponPartPackage;
/** How much of a discount the typed coupon gave (issue 2045). */
export const couponPart = couponPartPkg.couponPart;
/** The discount lines in whole taka, so that every line adds up to the total. */
export const discountLines = couponPartPkg.discountLines;

export const isSettingKey = (k: string): k is SettingKey =>
  (SETTING_KEYS as readonly string[]).includes(k);
