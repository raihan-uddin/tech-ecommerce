import { formatPrice } from "@technova/ui";

// Coupon codes on the offers hub (issue 243): pure rules, no server-only imports. The backend
// (GET /store/offers/coupons) lists only real, public Medusa promotions with a code; the
// words on a card come from the promotion's own rule, never from free text.

export interface Coupon {
  code: string;
  type: "fixed" | "percentage";
  value: number;
  /** The promotion covers only some products. */
  selectedProducts: boolean;
  /** Minimum order in taka, or null. */
  minimum: number | null;
  /** ISO end, or null when open-ended. */
  endsAt: string | null;
}

type Raw = {
  code?: unknown;
  type?: unknown;
  value?: unknown;
  selected_products?: unknown;
  minimum?: unknown;
  ends_at?: unknown;
};

/** The backend's list as cards, dropping anything malformed and anything that ended by `now`. */
export function toCoupons(raw: unknown, now: number): Coupon[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Raw[]).flatMap((c) => {
    const value = Number(c.value);
    if (typeof c.code !== "string" || !c.code) return [];
    if ((c.type !== "fixed" && c.type !== "percentage") || !(value > 0)) return [];
    const endsAt = typeof c.ends_at === "string" ? c.ends_at : null;
    if (endsAt && !(Date.parse(endsAt) > now)) return [];
    const minimum = Number(c.minimum);
    return [
      {
        code: c.code,
        type: c.type,
        value,
        selectedProducts: c.selected_products === true,
        minimum: c.minimum != null && minimum > 0 ? minimum : null,
        endsAt,
      },
    ];
  });
}

type CouponT = (key: string, values?: Record<string, string>) => string;

/**
 * What the code gives, from its rule: "৳500 off" / "10% off", "on selected products", and the
 * minimum order. Prices in Latin digits on both locales.
 */
export function couponDescription(c: Coupon, t: CouponT): string {
  const off =
    c.type === "fixed"
      ? t("couponOffAmount", { amount: formatPrice(c.value) })
      : t("couponOffPercent", { n: String(c.value) });
  return [
    c.selectedProducts ? t("couponSelected", { off }) : off,
    ...(c.minimum ? [t("couponMinimum", { amount: formatPrice(c.minimum) })] : []),
  ].join(" · ");
}
