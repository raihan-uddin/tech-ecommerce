import { BD_DIVISIONS, normalizeBdMobile } from "@technova/ui";

// Checkout form rules (#206-#209), shared by the browser (instant errors) and the place-order
// server action (the check that counts). Pure: no Medusa calls here.

/** Seeded delivery shipping-option type codes (apps/backend seed-store.ts). */
export const DELIVERY_DHAKA = "delivery-dhaka";
export const DELIVERY_OUTSIDE = "delivery-outside-dhaka";
export const DHAKA_DISTRICT = "dhaka";

/**
 * The "Need help ordering?" card under the summary (T-07 198:7911): the shop's own hotline and
 * support hours from admin business settings. No hotline, no card (never a made-up number).
 */
export const checkoutHelp = (
  business: { hotline?: string; support?: { hours?: string } } | null | undefined,
) => (business?.hotline ? { phone: business.hotline, hours: business.support?.hours } : undefined);

/**
 * Online gateways (#491), by the backend's provider id. The shopper pays on the gateway's own
 * page before the order exists. None is offered until the client switches it on in admin.
 */
export const ONLINE_PAYMENTS = {
  pp_sslcommerz_default: "sslcommerz",
  pp_bkash_default: "bkash",
  pp_nagad_default: "nagad",
} as const;
/** Offline provider ids (#625). COD is Medusa's built-in provider. */
export const COD_PROVIDER = "pp_system_default";
export const SHOWROOM_PROVIDER = "pp_showroom_default";
export type OnlinePaymentCode = (typeof ONLINE_PAYMENTS)[keyof typeof ONLINE_PAYMENTS];
export type PaymentCode = "cod" | "showroom" | OnlinePaymentCode;
/** A method this storefront can show (a newer backend may offer one it does not know yet). */
export const isPaymentCode = (code: string): code is PaymentCode =>
  code === "cod" || code === "showroom" || Object.values<string>(ONLINE_PAYMENTS).includes(code);
/**
 * A gateway's payment page the shopper may be sent to: https only. The one exception is
 * Nagad's test system, whose page is plain HTTP; the backend returns it in sandbox mode only.
 */
export function isGatewayPage(url: unknown): url is string {
  if (typeof url !== "string" || !URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" || (protocol === "http:" && hostname === "sandbox.mynagad.com");
}
export const onlinePaymentCode = (providerId: string): OnlinePaymentCode | undefined =>
  Object.hasOwn(ONLINE_PAYMENTS, providerId)
    ? ONLINE_PAYMENTS[providerId as keyof typeof ONLINE_PAYMENTS]
    : undefined;

/**
 * Where a cart's gateway payment stands, from the backend's own sessions (never from a return
 * address): "pending" while a session is still open at the gateway or paid, "failed" once none is
 * (declined, cancelled or expired: the cart is kept), null when the cart never went to a gateway.
 * While it is "pending" the backend refuses every change of the cart (issue 1887).
 */
export function gatewayPayment(cart: {
  completed_at?: unknown;
  payment_collection?: {
    payment_sessions?: { provider_id: string; status: string }[] | null;
  } | null;
}): "pending" | "failed" | null {
  const sessions = (cart.payment_collection?.payment_sessions ?? []).filter((s) =>
    onlinePaymentCode(s.provider_id),
  );
  if (!sessions.length) return null;
  return cart.completed_at || sessions.some((s) => !["error", "canceled"].includes(s.status))
    ? "pending"
    : "failed";
}

/**
 * The gateway payment of a cart (there is one at most): its id, whether the gateway gave no answer
 * when the backend asked about it last (its `no_answer`, issue 2270), and whether money came for it
 * that the shop has to check (its `needs_check`, issue 2267).
 */
export function gatewaySession(cart: {
  payment_collection?: {
    payment_sessions?:
      { id: string; provider_id: string; data?: Record<string, unknown> | null }[] | null;
  } | null;
}): { id: string; noAnswer: boolean; needsCheck: boolean } | undefined {
  const s = cart.payment_collection?.payment_sessions?.find((s) =>
    onlinePaymentCode(s.provider_id),
  );
  return (
    s && {
      id: s.id,
      noAnswer: s.data?.no_answer === true,
      needsCheck: s.data?.needs_check === true,
    }
  );
}

/**
 * The method and amount of the payment that failed, for a cart whose `gatewayPayment` is "failed",
 * and whether the shopper cancelled it or it did not go through. No `reason` when the gateway did
 * not tell the backend (bKash answers the same after both, issue 2267).
 */
export function failedPayment(cart: {
  payment_collection?: {
    payment_sessions?:
      { provider_id: string; amount: number; data?: Record<string, unknown> | null }[] | null;
  } | null;
}): { code: OnlinePaymentCode; amount: number; reason?: "cancelled" | "failed" } | undefined {
  for (const s of cart.payment_collection?.payment_sessions ?? []) {
    const code = onlinePaymentCode(s.provider_id);
    if (!code) continue;
    const reason = s.data?.failed_reason;
    return {
      code,
      amount: s.amount,
      ...(reason === "cancelled" || reason === "failed" ? { reason } : {}),
    };
  }
  return undefined;
}

/** The gateway's own page of the payment that is open for this cart, if the shop has it. */
export function openPaymentUrl(cart: {
  payment_collection?: {
    payment_sessions?:
      { provider_id: string; status: string; data?: Record<string, unknown> | null }[] | null;
  } | null;
}): string | undefined {
  const url = cart.payment_collection?.payment_sessions?.find(
    (s) => s.status === "pending" && onlinePaymentCode(s.provider_id),
  )?.data?.redirect_url;
  return isGatewayPage(url) ? url : undefined;
}

/**
 * What the shopper gave before a gateway refused the payment, read back from the cart as the
 * form's starting values (issue 1115): the reverse of `toShippingAddress`, plus the delivery
 * choice and the method that failed. Only what the cart really holds is returned, so the rest
 * falls back to the usual defaults. `choices` are the delivery options offered for this cart now.
 */
export function failedCheckoutDefaults(
  cart: {
    email?: string | null;
    metadata?: Record<string, unknown> | null;
    shipping_address?: {
      first_name?: string | null;
      phone?: string | null;
      address_1?: string | null;
      address_2?: string | null;
      city?: string | null;
      province?: string | null;
    } | null;
    shipping_methods?: { shipping_option_id?: string | null }[] | null;
    payment_collection?: {
      payment_sessions?: { provider_id: string; status: string }[] | null;
    } | null;
  },
  choices: readonly { id: string; pickup: boolean }[],
) {
  const a = cart.shipping_address;
  const division = BD_DIVISIONS.find((d) => d.en === a?.province);
  const district = division?.districts.find((d) => d.en === a?.city);
  const note = cart.metadata?.note;
  const option = choices.find((c) => c.id === cart.shipping_methods?.[0]?.shipping_option_id);
  const payment = (cart.payment_collection?.payment_sessions ?? [])
    .filter((s) => s.status !== "pending")
    .map((s) => onlinePaymentCode(s.provider_id))
    .find(Boolean);
  return {
    ...(a?.first_name ? { name: a.first_name } : {}),
    ...(a?.phone ? { phone: a.phone } : {}),
    ...(cart.email ? { email: cart.email } : {}),
    ...(typeof note === "string" && note ? { note } : {}),
    ...(division && district
      ? {
          address: {
            division: division.id,
            district: district.id,
            area: a?.address_2 ?? "",
            line: a?.address_1 ?? "",
          },
        }
      : {}),
    ...(option ? { method: option.pickup ? option.id : "delivery" } : {}),
    ...(payment ? { payment } : {}),
  };
}

/** The groups of the payment step (T-07 198:7748, M40 171:1251). */
export type PaymentGroup = "wallet" | "card" | "later";
export const PAYMENT_GROUP: Record<PaymentCode, PaymentGroup> = {
  bkash: "wallet",
  nagad: "wallet",
  sslcommerz: "card",
  cod: "later",
  showroom: "later",
};
/**
 * The offered methods by group. The admin's order (Admin → Payments) is kept: inside each group,
 * and between groups, which follow their first method. So the first method of the first group is
 * still the default.
 */
export function groupPayments<T extends { code: PaymentCode }>(
  options: readonly T[],
): { group: PaymentGroup; options: T[] }[] {
  const groups: { group: PaymentGroup; options: T[] }[] = [];
  for (const o of options) {
    const group = PAYMENT_GROUP[o.code];
    const found = groups.find((g) => g.group === group);
    if (found) found.options.push(o);
    else groups.push({ group, options: [o] });
  }
  return groups;
}

const MAX_NOTE = 500;
const MAX_TEXT = 200;
/**
 * The most characters a field takes (`length`: a Bangla vowel sign counts too). Checked in the
 * browser and again by this app's server action. Longer text is refused at its field ("long"),
 * never cut (issue 2503).
 */
export const MAX_LENGTH = { name: 60, area: MAX_TEXT, line: MAX_TEXT } as const;
/** The message arguments of a field's "long" error; text, so that no locale changes the digits. */
export const tooLong = (field: string) => ({ max: String(MAX_LENGTH[field as "name"]) });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type CheckoutField =
  | "name"
  | "phone"
  | "email"
  | "method"
  | "division"
  | "district"
  | "area"
  | "line"
  | "note"
  | "terms"
  /** The chosen payment method is not offered for this order (Admin → Payments rules, #494). */
  | "payment";
/**
 * The backend's refusal while store pickup is off (`PICKUP_OFF` in
 * apps/backend/src/lib/store-pickup.ts), in English only: checkout says it in the shopper's
 * language instead (issue 1462).
 */
export const PICKUP_OFF = /store pickup is not available/i;

/** After these an order may exist: a later press must not say that there is none. */
const MAY_EXIST = ["noAnswer", "unsure", "unfinished"] as const;
export type AnswerLost = (typeof MAY_EXIST)[number];

/**
 * What is known of an earlier Place Order that may have made the order; undefined when none may.
 * `lost` keeps it known while the shopper corrects a field or answers a price question (issues
 * 1847, 1976).
 */
export const answerLost = (state: { status: string; lost?: AnswerLost }): AnswerLost | undefined =>
  MAY_EXIST.find((s) => s === state.status) ?? state.lost;

export type CheckoutErrors = Partial<Record<CheckoutField, "required" | "invalid" | "long">>;

export interface CheckoutInput {
  locale: "en" | "bn";
  name: string;
  /** "01XXXXXXXXX". */
  phone: string;
  email?: string;
  /** "delivery", or the id of a store-pickup shipping option. */
  method: string;
  /** Only for home delivery. */
  address?: { division: string; district: string; area: string; line: string };
  note?: string;
}

/** Runs of spaces become one (issue 1283). */
export const tidyName = (s: string) => s.trim().replace(/\s+/g, " ");

const LINK =
  /https?:|www\.|\b[a-z0-9-]+\.(?:com|net|org|info|biz|io|co|me|bd|xyz|shop|site|online|top|app)\b/i;

/**
 * Light checks on a full name (issue 1283), never a guess at fake names: 2–60 characters, at
 * least 2 letters in any script (Bangla vowel signs count), and no link. Expects `tidyName` text.
 */
export function nameError(name: string): "required" | "invalid" | "long" | undefined {
  if (!name) return "required";
  if (name.length > MAX_LENGTH.name) return "long";
  if (name.length < 2) return "invalid";
  if ((name.match(/[\p{L}\p{M}]/gu) ?? []).length < 2) return "invalid";
  if (LINK.test(name)) return "invalid";
  return undefined;
}

/** Inside or outside Dhaka: the district decides the delivery option (and its fee). */
export const deliveryCodeFor = (districtId: string) =>
  districtId === DHAKA_DISTRICT ? DELIVERY_DHAKA : DELIVERY_OUTSIDE;

/** The division and district when `districtId` belongs to `divisionId`. */
export function findPlace(divisionId: string, districtId: string) {
  const division = BD_DIVISIONS.find((d) => d.id === divisionId);
  const district = division?.districts.find((d) => d.id === districtId);
  return division && district ? { division, district } : null;
}

export function parseCheckout(
  form: FormData,
): { ok: true; value: CheckoutInput } | { ok: false; errors: CheckoutErrors } {
  const text = (k: string, max = MAX_TEXT) => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim().slice(0, max) : "";
  };
  const errors: CheckoutErrors = {};
  const name = tidyName(text("name", Infinity));
  const badName = nameError(name);
  if (badName) errors.name = badName;
  const rawPhone = text("phone", 40);
  const phone = normalizeBdMobile(rawPhone);
  if (!rawPhone) errors.phone = "required";
  else if (!phone) errors.phone = "invalid";
  const email = text("email");
  if (email && !EMAIL.test(email)) errors.email = "invalid";
  const method = text("method");
  if (!method) errors.method = "required";
  if (form.get("terms") !== "on") errors.terms = "required";

  let address: CheckoutInput["address"];
  if (method === "delivery") {
    const division = text("address.division");
    const district = text("address.district");
    const area = text("address.area", Infinity);
    const line = text("address.line", Infinity);
    if (!division) errors.division = "required";
    if (!district) errors.district = "required";
    else if (division && !findPlace(division, district)) errors.district = "invalid";
    if (!area) errors.area = "required";
    else if (area.length > MAX_LENGTH.area) errors.area = "long";
    if (!line) errors.line = "required";
    else if (line.length > MAX_LENGTH.line) errors.line = "long";
    address = { division, district, area, line };
  }
  const note = text("note", MAX_NOTE + 1);
  if (note.length > MAX_NOTE) errors.note = "invalid";

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      locale: form.get("locale") === "bn" ? "bn" : "en",
      name,
      phone: phone!,
      ...(email ? { email } : {}),
      method,
      ...(address ? { address } : {}),
      ...(note ? { note } : {}),
    },
  };
}

/**
 * Medusa shipping address. Place names are stored in English for staff and couriers, whichever
 * language the shopper used. The full name goes in `first_name` (BD names do not split cleanly).
 */
export function toShippingAddress(v: CheckoutInput) {
  const place = v.address && findPlace(v.address.division, v.address.district);
  return {
    first_name: v.name,
    phone: v.phone,
    country_code: "bd",
    ...(v.address && place
      ? {
          address_1: v.address.line,
          address_2: v.address.area,
          city: place.district.en,
          province: place.division.en,
        }
      : {}),
  };
}
