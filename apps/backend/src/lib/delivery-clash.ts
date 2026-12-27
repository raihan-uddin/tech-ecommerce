/**
 * Two promotions that both reduce one delivery charge (issue 2073). Medusa keeps one adjustment per
 * delivery of an order, so an order with two can't be saved: the customer can never check out.
 */
export type DeliveryPromotion = {
  id: string;
  code?: string | null;
  status?: string | null;
  is_automatic?: boolean | null;
  application_method?: {
    type?: string | null;
    target_type?: string | null;
    value?: unknown;
    currency_code?: string | null;
  } | null;
  campaign?: { starts_at?: string | Date | null; ends_at?: string | Date | null } | null;
};
type Text = { en: string; bn: string };

/** The fields to read for a `DeliveryPromotion`. */
export const DELIVERY_PROMOTION_FIELDS = [
  "id",
  "code",
  "status",
  "is_automatic",
  "application_method.type",
  "application_method.target_type",
  "application_method.value",
  "application_method.currency_code",
  "campaign.starts_at",
  "campaign.ends_at",
];

export const reducesDelivery = (p: DeliveryPromotion) =>
  p.status === "active" && p.application_method?.target_type === "shipping_methods";

const time = (at: string | Date | null | undefined, none: number) =>
  at ? new Date(at).getTime() : none;

export const runsAt = ({ campaign }: DeliveryPromotion, now = Date.now()) =>
  time(campaign?.starts_at, now) <= now && now < time(campaign?.ends_at, Infinity);

/** Medusa works out the highest value first: after 100% nothing is left for another percentage. */
const leavesNothing = (a: DeliveryPromotion, b: DeliveryPromotion) => {
  const methods = [a.application_method, b.application_method];
  return (
    methods.every((m) => m?.type === "percentage") && methods.some((m) => Number(m?.value) >= 100)
  );
};

/** Medusa leaves out a promotion in another currency than the cart's. */
const otherCurrency = (a: DeliveryPromotion, b: DeliveryPromotion) => {
  const [one, two] = [a, b].map((p) => p.application_method?.currency_code);
  return !!one && !!two && one !== two;
};

/** Both reduce the delivery charge at some time from `now` on. Their conditions are not looked at. */
export const meet = (a: DeliveryPromotion, b: DeliveryPromotion, now = Date.now()) =>
  a.id !== b.id &&
  reducesDelivery(a) &&
  reducesDelivery(b) &&
  !otherCurrency(a, b) &&
  !leavesNothing(a, b) &&
  Math.max(now, time(a.campaign?.starts_at, now), time(b.campaign?.starts_at, now)) <
    Math.min(time(a.campaign?.ends_at, Infinity), time(b.campaign?.ends_at, Infinity));

/**
 * The first of `others` that `promotion` can't be active with. Two with a code are fine here: a cart
 * takes one code, and a staff order refuses the second (delivery-promotions.ts).
 */
export const clashWith = <T extends DeliveryPromotion>(
  promotion: DeliveryPromotion,
  others: T[],
  now = Date.now(),
) => others.find((o) => (promotion.is_automatic || o.is_automatic) && meet(promotion, o, now));

/** What staff read about the pair. `day` writes a date in a language. */
export function clashText(
  promotion: DeliveryPromotion,
  other: DeliveryPromotion,
  day: (iso: string, lang: "en" | "bn") => string,
): { title: Text; text: Text } {
  const [start, end] = (["starts_at", "ends_at"] as const).map((key) => {
    const at = other.campaign?.[key];
    return at ? new Date(at).toISOString() : null;
  });
  const dates: Text = start
    ? end
      ? {
          en: `${day(start, "en")} to ${day(end, "en")}`,
          bn: `${day(start, "bn")} থেকে ${day(end, "bn")} পর্যন্ত`,
        }
      : {
          en: `from ${day(start, "en")}, no end date`,
          bn: `${day(start, "bn")} থেকে, শেষ তারিখ নেই`,
        }
    : end
      ? { en: `until ${day(end, "en")}`, bn: `${day(end, "bn")} পর্যন্ত` }
      : { en: "no end date", bn: "শেষ তারিখ নেই" };
  // The shop refuses a delivery code (coupon.ts), so with a code the customer can still order.
  const result =
    promotion.is_automatic && other.is_automatic
      ? { en: "customers can't order", bn: "গ্রাহক অর্ডার করতে পারেন না" }
      : { en: "the coupon does not work", bn: "কুপনটি কাজ করে না" };
  const { code } = other;
  return {
    title: {
      en: `${result.en[0]!.toUpperCase()}${result.en.slice(1)} while two delivery discounts are active`,
      bn: `ডেলিভারি চার্জে দুটি ছাড় একসাথে চালু থাকলে ${result.bn}`,
    },
    text: {
      en: `${code} (${dates.en}) also reduces the delivery charge. If both are active at the same time, ${result.en}. Set ${code} to Inactive, or choose dates that don't overlap.`,
      bn: `${code} (${dates.bn}) প্রমোশনটিও ডেলিভারি চার্জ কমায়। দুটি একই সময়ে চালু থাকলে ${result.bn}। ${code}-এর Status বদলে Inactive করুন, অথবা এমন তারিখ দিন যেন দুটি একসাথে না চলে।`,
    },
  };
}
