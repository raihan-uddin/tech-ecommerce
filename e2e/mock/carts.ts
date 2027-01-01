// Cart, checkout and order routes of the mock Store API (#199, #204-#209, #233), in memory.
// Mirrors what the storefront relies on in Medusa v2 + our backend:
// - add / update refuse more than the stock, and call-for-price variants (no cash price);
// - shipping options are the seeded three (inside Dhaka, outside Dhaka, store pickup) with fees
//   from the storefront settings fixture; pickup options sit in a "pickup" fulfilment set;
// - GET /store/carts/:id/payment-methods and the complete-time rule follow #625 (delivery → COD,
//   pickup → pay at showroom) and the Admin → Payments rules (#494: order, names per `?locale=`,
//   min/max items total, districts), set per cart by POST /__mock/carts/:id/payment-rules;
// - completing a completed cart returns the same order (Medusa's idempotent complete);
// - GET /store/orders lists the signed-in customer's own orders (401 without a session), newest
//   first, with `fulfillment_status`; GET /store/orders/:id answers the order's customer or the
//   `x-order-token` that complete hands out (`order_token`, security review L3), else 404;
// - GET /store/orders/:id/tracking (#624) answers only for the customer's own order (404 for
//   anyone else) with {id, display_id, status, fulfilment, delivered_at, shipments};
// - customers see only the public metadata keys (`courier`, `pickup_ready.at`, #624);
// - coupons (issue 912): POST / DELETE /store/carts/:id/coupon with the backend's answers, for
//   the codes in COUPONS; one coupon per cart; a cart that falls under a code's minimum loses it.
import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { packageForCart } from "./builder.ts";
import { customerFor } from "./auth.ts";
// The backend's own answer for a payment that was just started (bkash-gateway.spec.ts checks it).
import started from "./open-payment-started.json" with { type: "json" };
import { products, region, saleUnitOf, settings, storefront, type SaleUnit } from "./fixtures.ts";
import { paymentFee } from "../../packages/clients/src/payment-fee.ts";
import { paymentRules, type PaymentMethodRule } from "../../packages/clients/src/settings.ts";
import { BD_DIVISIONS } from "../../packages/ui/src/data/bd-geo.ts";

type Json = Record<string, unknown>;
const LINE_UPDATE_DELAY_MS = 800;
type Line = {
  id: string;
  variant_id: string;
  quantity: number;
  /** A builder package's line (issue 594): `{ package: { id, role, label, edit } }`. */
  metadata?: Json;
};
type Cart = {
  id: string;
  items: Line[];
  shipping_option_id?: string;
  provider_id?: string;
  /** Of the gateway payment: a new one with every payment that starts. */
  session_id?: string;
  /** Why it failed, when the gateway told the backend (issue 2267). */
  failed_reason?: "cancelled" | "failed";
  /** With "failed": money of another amount came, and staff have not settled it (issue 2267). */
  needs_check?: boolean;
  /** Set by the test hook: the gateway is on for this cart, and what it says about the payment. */
  gateway?:
    | "unpaid"
    | "paid"
    | "failed"
    | "problem"
    | "sold_out"
    | "busy"
    | "received"
    | "silent"
    | "other_amount"
    | "yesterday";
  /** What the gateway says of a "failed" payment when it is asked once more (issue 2101). */
  gateway_then?: "paid" | "silent" | "problem" | "needs_check";
  /** Which gateways the hook switched on for this cart (codes); SSLCOMMERZ when not said. */
  gateways?: string[];
  /** Options without a price for this cart (POST /__mock/carts/:id/no-price, codes). */
  noPrice?: string[];
  /** Completing takes this long (ms; test hook), and holds the cart meanwhile. */
  slow?: number;
  completing?: boolean;
  /** Variants whose stock ran out after the cart was made (POST /__mock/carts/:id/sold-out). */
  sold_out?: string[];
  payment_collection_id?: string;
  email?: string;
  shipping_address?: Json;
  metadata?: Json;
  completed_order_id?: string;
  customer_id?: string;
  /** Admin → Payments rules (#494) for this cart only, set by the test hook. */
  payment_rules?: PaymentMethodRule[];
  /**
   * Like the backend (issue 494): the online-payment fee line a gateway session added, on items +
   * delivery at the method's percent. Any cart change drops it; a COD or showroom session too.
   */
  fee?: { amount: number; percent: number; code: string };
  /** The coupon code on the cart (issue 912), a key of COUPONS. */
  coupon?: string;
  /**
   * Today's prices by variant, for this cart only (POST /__mock/carts/:id/prices, issue 1814);
   * the fixture's price without one. `saved` is what the lines have: like Medusa, a cart keeps it
   * until its prices are read again.
   */
  today?: Record<string, number>;
  saved?: Record<string, number>;
  /** Applied right after the next price check: a change in the middle of placing the order. */
  today_later?: Record<string, number>;
  /** What the installation of a package costs today, by package id (issue 2106). */
  installations?: Record<string, number>;
  /** Variants that cannot be sold any more, and whether the price check breaks down. */
  not_sold?: string[];
  prices_down?: boolean;
  /**
   * The coupon is used up or over: Medusa drops it at the price check, or when the address comes,
   * or ("order") refuses the order, and drops it at the next price check.
   */
  coupon_ends?: "check" | "address" | "order";
  /** Too many online payments were started with this coupon from the shopper's address. */
  coupon_starts?: boolean;
  /**
   * An automatic promotion on delivery, in percent. Like Medusa: the options' prices do not know
   * it, only the charge once an option is on the cart.
   */
  delivery_off?: number;
  /** An automatic promotion on the items, in percent of what the coupon leaves (issue 2045). */
  items_off?: number;
};

/** The mock shop's coupon codes: percent or fixed taka off the items. */
const COUPONS: Record<
  string,
  {
    percent?: number;
    fixed?: number;
    minimum?: number;
    expired?: true;
    perCustomer?: true;
    /** Only for a cart with a product of this category (id); one unit of it gets the discount. */
    category?: string;
  }
> = {
  SAVE10: { percent: 10 },
  BIG500: { fixed: 500, minimum: 5000 },
  OLD10: { percent: 10, expired: true },
  ONCE10: { percent: 10, perCustomer: true },
  // The two sample coupons of the design (issue 351). The mock sells no laptops: its recorders
  // (NVR) stand in for them.
  WINTER500: { fixed: 500, minimum: 20000 },
  LAPTOP2K: { fixed: 2000, perCustomer: true, category: "pcat_nvr" },
};
const couponProblem = (code: string, message: string, minimum?: number) => ({
  type: "invalid_data",
  code,
  message,
  ...(minimum !== undefined && { minimum }),
});
type Shipment = {
  courier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
  /** From the courier's API; absent or null for a parcel booked by hand (issue 505). */
  courier_status?: string | null;
  courier_status_at?: string | null;
  events?: { status: string | null; at: string; branch: string | null; note: string | null }[];
};
type Order = Json & {
  id: string;
  display_id: number;
  customer_id: string | null;
  status: string;
  created_at: string;
  metadata: Json | null;
  /** Mock-only: what staff did (manual courier booking). Never sent as is. */
  _shipments: Shipment[];
  _pickup: boolean;
  /** Mock-only: the customer's return request is waiting for staff (issue 230). */
  _return_requested?: boolean;
  /** Mock-only: its returns as the tracking answers show them (issue 230), newest first. */
  _returns?: { state: string; begun_at: string; message?: string }[];
  /** Mock-only: its accepted exchanges as the account's tracking answer shows them (issue 2098). */
  _exchanges?: Json[];
  /** Mock-only: their money, signed in only (issue 2098). */
  _money?: Json;
  /** Mock-only: staff have a change open on the order (issue 230). */
  _change_open?: boolean;
  /** Mock-only: staff declined two requests, so the next one is by phone (issue 230). */
  _return_limit?: boolean;
};

const carts = new Map<string, Cart>();
/** The new cart made from a customer's cart, per shopper who asked (POST …/renew). */
const renewals = new Map<string, Cart>();
const orders = new Map<string, Order>();
/** Failed guest lookups per order number (#710). */
const lookupMisses = new Map<string, number>();
let seq = 0;
const nextId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${(seq++).toString(36)}`;

const COD = "pp_system_default";
const SHOWROOM = "pp_showroom_default";
// The online gateways (issue 491). Off like on every installation, until a test switches one on
// for its own cart (POST /__mock/carts/:id/gateway), so other journeys keep the launch methods.
// `page` is where the shopper is sent to pay; the test answers that address itself.
const GATEWAYS: Record<string, { code: string; page: string }> = {
  pp_sslcommerz_default: {
    code: "sslcommerz",
    page: "https://sandbox.sslcommerz.com/EasyCheckOut/mock",
  },
  pp_bkash_default: { code: "bkash", page: "https://sandbox.payment.bkash.com/mock" },
  pp_nagad_default: { code: "nagad", page: "https://sandbox.mynagad.com/mock" },
};
const isGateway = (providerId: string | undefined) =>
  !!providerId && Object.hasOwn(GATEWAYS, providerId);

const districtByName = new Map(
  BD_DIVISIONS.flatMap((d) => d.districts).map((d) => [d.en.toLowerCase(), d.id]),
);
/** Like the backend's ruleBlocks (#494): why a rule keeps this method off the cart, or null. */
function ruleBlocks(c: Cart, code: string): string | null {
  const rule = paymentRules(c.payment_rules ? { methods: c.payment_rules } : null).find(
    (r) => r.code === code,
  );
  if (!rule) return null;
  // Items only: the payment fee never decides the rules (issue 494).
  const total = productsTotal(c);
  const city = (c.shipping_address as { city?: string } | undefined)?.city;
  const district = city ? (districtByName.get(city.toLowerCase()) ?? null) : null;
  if (rule.min_order !== null && total < rule.min_order) return "min_order";
  if (rule.max_order !== null && total > rule.max_order) return "max_order";
  if (district && rule.districts.length && !rule.districts.includes(district)) return "district";
  return null;
}
/** The methods the rules allow, in the admin's order, named in `locale`. */
function applyRules(c: Cart, methods: { provider_id: string; code: string }[], locale: string) {
  const rules = paymentRules(c.payment_rules ? { methods: c.payment_rules } : null);
  const at = (code: string) => rules.findIndex((r) => r.code === code);
  return methods
    .filter((m) => !ruleBlocks(c, m.code))
    .sort((a, b) => at(a.code) - at(b.code))
    .map((m) => {
      const r = rules.find((x) => x.code === m.code)!;
      return {
        ...m,
        name: (locale === "bn" && r.name.bn) || r.name.en,
        districts: r.districts,
        fee_percent: r.fee_percent,
        // The logo uploaded in Admin → Payments (issue 1115), as the backend passes it on.
        logo: r.logo ?? null,
      };
    });
}
const RULE_ERROR: Record<string, string> = {
  min_order: "This payment method needs a larger order. Please choose another payment method.",
  max_order:
    "This payment method is not available for an order this size. Please choose another payment method.",
  district:
    "This payment method is not available for your delivery district. Please choose another payment method.",
};

const PAYMENT_OPEN = {
  type: "not_allowed",
  code: "cart_payment_open",
  message: "An online payment for this cart is open.",
};
const PAYING = {
  type: "not_allowed",
  code: "cart_paying",
  message: "A payment for this cart is in progress.",
};

export const shippingOptions = [
  {
    id: "so_dhaka",
    name: "Delivery inside Dhaka",
    code: "delivery-dhaka",
    set: "shipping",
    amount: storefront.delivery.inside_dhaka,
  },
  {
    id: "so_outside",
    name: "Delivery outside Dhaka",
    code: "delivery-outside-dhaka",
    set: "shipping",
    amount: storefront.delivery.outside_dhaka,
  },
  {
    id: "so_pickup",
    name: "Store pickup: Showroom",
    code: "store-pickup",
    set: "pickup",
    amount: storefront.delivery.pickup,
  },
].map((o) => ({
  id: o.id,
  name: o.name,
  price_type: "flat",
  amount: o.amount,
  type: { id: `sotype_${o.code}`, label: o.name, description: o.name, code: o.code },
  service_zone: { fulfillment_set: { type: o.set } },
}));

/**
 * An option's fee for a cart: home delivery is free from `storefront.delivery.free_over` (issue
 * 964), as the backend prices it.
 */
function feeFor(option: (typeof shippingOptions)[number], itemTotal: number) {
  const waived =
    option.service_zone.fulfillment_set.type === "shipping" &&
    itemTotal >= storefront.delivery.free_over;
  return waived ? 0 : option.amount;
}

/** Stock per variant, from the fixture's shopper-facing state (out 0, low = shown count, in 12). */
function stockOf(variantId: string) {
  const p = products.find((x) => x.variants.some((v) => v.id === variantId));
  if (!p) return null;
  const v = p.variants.find((x) => x.id === variantId)!;
  // A variant of the product with several (i = 34) has a state of its own.
  const s: { stock_state?: string; low_stock_qty?: number } = "stock_state" in v ? v : p;
  const stock = s.stock_state === "out" ? 0 : s.stock_state === "low" ? (s.low_stock_qty ?? 1) : 12;
  return { p, v, stock, unit: saleUnitOf(p, v) };
}

/** The backend's refusal for a quantity that breaks the variant's rule, or null. */
function saleQuantityError(unit: SaleUnit, quantity: number): string | null {
  if (unit.sold_by !== "metre") {
    return Number.isInteger(quantity) ? null : "The quantity must be a whole number";
  }
  if (quantity < unit.min) return `This item is sold by the metre: the least is ${unit.min} m`;
  return Number.isInteger((quantity - unit.min) / unit.step)
    ? null
    : `This item is sold by the metre in steps of ${unit.step} m from ${unit.min} m`;
}

/** Medusa's fulfilment status for the list, from the mock's shipments. */
const fulfillmentStatus = (o: Order) =>
  o._shipments.some((s) => s.delivered_at)
    ? "delivered"
    : o._shipments.some((s) => s.shipped_at)
      ? "shipped"
      : "not_fulfilled";

/**
 * An order as the Store API returns it: public metadata only, no mock fields. Like Medusa, the
 * shipments are its `fulfillments` (delivery days, issue 925) and each item's
 * `detail.delivered_quantity` is its quantity once something was delivered.
 */
function publicOrder(o: Order) {
  const ready = (o.metadata?.pickup_ready as { at?: unknown } | undefined)?.at;
  const delivered = o._shipments.some((s) => s.delivered_at);
  return {
    ...Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith("_"))),
    fulfillment_status: fulfillmentStatus(o),
    metadata: {
      ...(ready && { pickup_ready: { at: ready } }),
      ...(o.metadata?.stock_short === true && { stock_short: true }),
    },
    fulfillments: o._shipments.map((s, i) => ({
      id: `ful_${o.id}_${i}`,
      shipped_at: s.shipped_at,
      delivered_at: s.delivered_at,
      canceled_at: null,
    })),
    items: ((o.items ?? []) as (Json & { quantity: number })[]).map((item) => ({
      ...item,
      detail: { delivered_quantity: delivered ? item.quantity : 0 },
    })),
  };
}

/** Stand-in for the backend's order token (src/lib/order-access.ts): 32 hex characters. */
const orderToken = (orderId: string) =>
  createHash("sha256").update(`mock:${orderId}`).digest("hex").slice(0, 32);

/** The tracking route's answer (apps/backend src/api/store/orders/[id]/tracking). */
function tracking(o: Order) {
  const shipments = o._shipments
    .filter((s) => s.shipped_at)
    .map((s) => ({ ...s, events: s.events ?? [] }));
  // Any fulfilment counts: a collected pickup is delivered but never shipped.
  const delivered_at =
    o._shipments
      .map((s) => s.delivered_at)
      .filter((d): d is string => !!d)
      .sort()
      .at(-1) ?? null;
  // Delivery milestones staff set (issue 789), in `metadata.tracking`; null on older orders. Out
  // for delivery: a parcel's newest status event (issue 483), or an older order's own mark.
  const out = shipments
    .map((s) => s.events.filter((e) => e.status).at(-1))
    .find((e) => e?.status === "out_for_delivery")?.at;
  const m = (o.metadata?.tracking ?? {}) as Record<string, string | null | undefined>;
  const milestones = {
    packed_at: m.packed_at ?? null,
    out_for_delivery_at: out ?? m.out_for_delivery_at ?? null,
    eta: m.eta ?? null,
  };
  const status =
    o.status === "canceled"
      ? "canceled"
      : delivered_at
        ? "delivered"
        : milestones.out_for_delivery_at
          ? "out_for_delivery"
          : shipments.length
            ? "shipped"
            : milestones.packed_at
              ? "packed"
              : o._pickup && o.metadata?.pickup_ready
                ? "ready_for_pickup"
                : "placed";
  return {
    id: o.id,
    display_id: o.display_id,
    status,
    fulfilment: o._pickup ? "pickup" : "delivery",
    delivered_at,
    shipments,
    ...milestones,
    // Customer self-cancel (issue 1554): until packed; any fulfilment also ends it.
    can_cancel: status === "placed" && o._shipments.length === 0,
    returns: o._returns ?? [],
    exchanges: o._exchanges ?? [],
    money: o._money ?? null,
  };
}

/** The reasons the backend seeds (apps/backend src/lib/seed-store.ts RETURN_REASONS). */
const RETURN_REASONS = [
  {
    id: "rr_doa",
    value: "dead_on_arrival",
    label: { en: "Dead on arrival", bn: "হাতে পাওয়ার পর থেকেই চলছে না" },
  },
  { id: "rr_wrong", value: "wrong_item", label: { en: "Wrong item received", bn: "ভুল পণ্য এসেছে" } },
  {
    id: "rr_damaged",
    value: "damaged_in_delivery",
    label: { en: "Damaged in delivery", bn: "ডেলিভারির সময় ভেঙেছে বা নষ্ট হয়েছে" },
  },
  {
    id: "rr_described",
    value: "not_as_described",
    label: { en: "Not as described", bn: "বিবরণের সাথে মেলে না" },
  },
];

/**
 * The return-request route's answer (issue 230, apps/backend src/lib/order-return.ts): the
 * window is Business settings → return_period_days, counted from the last delivery.
 */
function returnRequest(o: Order) {
  const days = settings.support.return_period_days as number | null;
  const last = o._shipments
    .map((s) => s.delivered_at)
    .filter((d): d is string => !!d)
    .sort()
    .at(-1);
  const end = days && last ? new Date(last).getTime() + days * 86_400_000 : null;
  const lines = ((o.items ?? []) as (Json & { id: string; quantity: number })[]).map((i) => ({
    id: i.id,
    title: String(i.product_title ?? i.title ?? ""),
    thumbnail: (i.thumbnail as string | null | undefined) ?? null,
    returnable_quantity: i.quantity,
  }));
  const block = !days
    ? "not_offered"
    : o.status === "canceled" || !last || o._shipments.some((s) => !s.delivered_at)
      ? "not_delivered"
      : o._return_requested
        ? "request_pending"
        : Date.now() > end!
          ? "window_closed"
          : o._return_limit
            ? "request_limit"
            : o._change_open
              ? "change_open"
              : null;
  return {
    eligible: block === null,
    block,
    window_days: days,
    deadline: end ? new Date(end).toISOString() : null,
    requested: !!o._return_requested,
    items: block ? [] : lines,
    reasons: block ? [] : RETURN_REASONS,
  };
}

/** Stand-in for the backend's guest cancel token (src/lib/order-access.ts): `<exp>.<32 hex>`. */
const cancelToken = (orderId: string) =>
  `9999999999.${createHash("sha256").update(`mock-cancel:${orderId}`).digest("hex").slice(0, 32)}`;

/** A line's price as the cart has it, and as it would be today. */
const savedPrice = (c: Cart, variantId: string): number =>
  c.saved?.[variantId] ?? stockOf(variantId)!.v.calculated_price.calculated_amount;
const todaysPrice = (c: Cart, variantId: string): number =>
  c.today?.[variantId] ?? stockOf(variantId)!.v.calculated_price.calculated_amount;

/** The backend's two refusals about prices (apps/backend src/lib/cart-price.ts), or null. */
function priceProblem(c: Cart) {
  const line = (l: Line) => ({ line_id: l.id, title: stockOf(l.variant_id)!.p.title });
  const gone = c.items.filter((l) => c.not_sold?.includes(l.variant_id));
  if (gone.length) {
    return {
      type: "not_allowed",
      code: "lines_unavailable",
      message: "Some products in this cart are not sold now.",
      lines: gone.map(line),
    };
  }
  const changes = c.items.flatMap((l) => {
    const [from, to] = [savedPrice(c, l.variant_id), todaysPrice(c, l.variant_id)];
    return from === to ? [] : [{ ...line(l), from, to }];
  });
  return changes.length ? { ...PRICE_CHANGED, changes } : null;
}
const PRICE_CHANGED = {
  type: "not_allowed",
  code: "price_changed",
  message: "Prices in this cart have changed. Confirm today's total to continue.",
};

/** Like the backend: a payment that failed is asked about once more. */
function askAgain(c: Cart) {
  if (c.gateway !== "failed" || !c.gateway_then) return;
  if (c.gateway_then === "needs_check") c.needs_check = true;
  else c.gateway = c.gateway_then;
}

/** The cart's products total, without the payment fee line. */
function productsTotal(c: Cart) {
  return c.items.reduce((s, l) => s + savedPrice(c, l.variant_id) * l.quantity, 0);
}

const feeLineId = (c: Cart) => `cali_fee_${c.id}`;

function serialize(c: Cart) {
  const items = c.items.map((l) => {
    const { p, v, unit: sale_unit } = stockOf(l.variant_id)!;
    const unit = savedPrice(c, l.variant_id);
    // The per-metre and coil variants (i = 37) are told apart by name in the cart.
    const soldAs = "sale_unit" in v ? v.options[0]?.value : undefined;
    return {
      id: l.id,
      title: "Default",
      variant_id: l.variant_id,
      product_id: p.id,
      product_title: p.title,
      product_handle: p.handle,
      variant_title: soldAs ?? "Default",
      thumbnail: p.thumbnail,
      sale_unit,
      metadata: l.metadata ?? null,
      // Catalogue warranty (`metadata.warranty` months). Absent when the product has none.
      ...(typeof p.metadata.warranty === "number" && p.metadata.warranty > 0
        ? {
            variant: { id: l.variant_id, product: { metadata: { warranty: p.metadata.warranty } } },
          }
        : {}),
      unit_price: unit,
      quantity: l.quantity,
      subtotal: unit * l.quantity,
      original_total: unit * l.quantity,
      total: unit * l.quantity,
      adjustments: [] as { code: string; amount: number }[],
    };
  });
  // Like Medusa: a coupon whose minimum the items no longer reach is off the cart.
  const full = items.reduce((s, i) => s + i.original_total, 0);
  const coupon = c.coupon ? COUPONS[c.coupon] : undefined;
  if (coupon?.minimum && full < coupon.minimum) c.coupon = undefined;
  const coupon_total =
    c.coupon && coupon
      ? Math.min(full, coupon.fixed ?? Math.round((full * (coupon.percent ?? 0)) / 100))
      : 0;
  const automatic_total = Math.ceil(((full - coupon_total) * (c.items_off ?? 0)) / 100);
  const item_discount_total = coupon_total + automatic_total;
  // Like Medusa: a line's `total` is after its share of the discount, `original_total` before.
  for (const i of items) {
    const share = full ? i.original_total / full : 0;
    i.total -= Math.round(item_discount_total * share);
    i.adjustments = [
      ...(c.coupon && coupon_total ? [{ code: c.coupon, amount: coupon_total * share }] : []),
      ...(automatic_total ? [{ code: "AUTO", amount: automatic_total * share }] : []),
    ];
  }
  const option = shippingOptions.find((o) => o.id === c.shipping_option_id);
  // Free delivery is decided on the products after the coupon (issue 912), before the payment
  // fee (issue 494).
  const shipping_amount = option ? feeFor(option, full - item_discount_total) : 0;
  const shipping_total = shipping_amount - (shipping_amount * (c.delivery_off ?? 0)) / 100;
  const feeLine = c.fee
    ? [
        {
          id: feeLineId(c),
          title: "Payment fee",
          variant_id: null,
          product_id: null,
          product_title: null,
          thumbnail: null,
          metadata: { payment_fee: { code: c.fee.code, percent: c.fee.percent } },
          unit_price: c.fee.amount,
          quantity: 1,
          subtotal: c.fee.amount,
          total: c.fee.amount,
        },
      ]
    : [];
  const item_total = full - item_discount_total + (c.fee?.amount ?? 0);
  return {
    id: c.id,
    region_id: region.id,
    currency_code: "bdt",
    email: c.email ?? null,
    customer_id: c.customer_id ?? null,
    shipping_address: c.shipping_address ?? null,
    metadata: c.metadata ?? null,
    items: [...items, ...feeLine],
    shipping_methods: option
      ? [
          {
            id: `sm_${c.id}`,
            shipping_option_id: option.id,
            name: option.name,
            amount: shipping_amount,
          },
        ]
      : [],
    payment_collection: c.payment_collection_id
      ? {
          id: c.payment_collection_id,
          // Like Medusa: the session is opened for the cart total, and a payment the gateway
          // refused (declined, cancelled) leaves it in "error".
          payment_sessions: c.provider_id
            ? [
                {
                  id: c.session_id ?? `payses_${c.id}`,
                  provider_id: c.provider_id,
                  status: isGateway(c.provider_id) && c.gateway === "failed" ? "error" : "pending",
                  amount: item_total + shipping_total,
                  ...(isGateway(c.provider_id) && {
                    // Only what the backend lets through (publicSessionData).
                    data:
                      c.gateway === "failed"
                        ? { failed_reason: c.failed_reason, needs_check: c.needs_check }
                        : {
                            redirect_url: GATEWAYS[c.provider_id!]!.page,
                            // The gateway was asked and did not say.
                            no_answer: c.gateway === "silent" || undefined,
                          },
                  }),
                },
              ]
            : [],
        }
      : null,
    promotions: [
      ...(automatic_total ? [{ id: "promo_AUTO", code: "AUTO", is_automatic: true }] : []),
      ...(c.coupon ? [{ id: `promo_${c.coupon}`, code: c.coupon, is_automatic: false }] : []),
    ],
    item_total,
    original_item_total: full + (c.fee?.amount ?? 0),
    subtotal: item_total,
    shipping_total,
    tax_total: 0,
    item_discount_total,
    discount_total: item_discount_total,
    total: item_total + shipping_total,
    completed_at: c.completed_order_id ? new Date().toISOString() : null,
  };
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const invalid = (res: ServerResponse, message: string) =>
  json(res, 400, { type: "invalid_data", message });

function readBody(req: IncomingMessage): Promise<Json> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => resolve(raw ? (JSON.parse(raw) as Json) : {}));
  });
}

/** The backend's refusal while store pickup is switched off (issue 1434). */
const PICKUP_OFF = {
  type: "not_allowed",
  message: "Store pickup is not available. Please choose home delivery.",
};

/** Handles a cart/checkout/order route; returns false for any other path. */
export function handleCarts(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  /** Prices a builder package (builder.ts); null when the builder is off or the body is not ours. */
  pricePackage: (source: unknown) => ReturnType<typeof packageForCart> = () => null,
  /** The published theme's `store_pickup` switch (issue 1434); off = no pickup, like the backend. */
  pickupOn = true,
  /** The test's stock override of a product (`/__mock/stock`). */
  stockNow: (
    productId: string,
  ) => { stock_state?: string; low_stock_qty?: number } | undefined = () => undefined,
): boolean {
  const path = url.pathname;
  const method = req.method ?? "GET";
  const run = (fn: (body: Json) => void) => {
    void readBody(req).then(fn);
    return true;
  };

  // Test hook: the orders placed for a phone number (checks locale metadata and double submits).
  if (path === "/__mock/orders") {
    const phone = url.searchParams.get("phone");
    const list = [...orders.values()].filter(
      (o) => (o.shipping_address as Json | null)?.phone === phone,
    );
    return (json(res, 200, { orders: list }), true);
  }

  // Test hook: the client switched a gateway on (this cart only). Body: {state: "unpaid" |
  // "paid" | "failed"} = what the gateway answers when the backend asks about this cart's
  // payment ("failed" = declined or cancelled on the gateway's page);
  // "problem" = the cart cannot be completed for a reason that is not the payment;
  // "sold_out" = refused for stock before bKash took the money (issue 1820);
  // "received" = paid long ago, seen by somebody who is not its customer;
  // "silent" = the gateway does not say whether it was paid;
  // "other_amount" = the shop received money, but not the amount of the order.
  // "yesterday" = its order is older than 24 hours: the confirmation does not open again.
  // {then: "paid" | "silent" | "problem" | "needs_check"} with "failed": what it says when it is asked once more.
  // {reason: "cancelled" | "failed"} with "failed": which one the gateway told the backend.
  // {needs_check: true} with "failed": money of another amount came, and staff decide about it.
  // {gateways: ["sslcommerz", "bkash"]} chooses which are on (SSLCOMMERZ when left out).
  const gateway = /^\/__mock\/carts\/([^/]+)\/gateway$/.exec(path);
  if (gateway && method === "POST") {
    return run((body) => {
      const c = carts.get(gateway[1]!);
      if (!c) return json(res, 404, { type: "not_found", message: "cart" });
      c.gateway =
        (
          [
            "paid",
            "failed",
            "problem",
            "sold_out",
            "busy",
            "received",
            "silent",
            "other_amount",
            "yesterday",
          ] as const
        ).find((s) => s === body.state) ?? "unpaid";
      c.gateway_then = body.then as typeof c.gateway_then;
      c.failed_reason = body.reason as typeof c.failed_reason;
      c.needs_check = body.needs_check === true || undefined;
      if (Array.isArray(body.gateways)) c.gateways = body.gateways.map(String);
      json(res, 200, { gateway: c.gateway });
    });
  }

  // Test hook (checkout.spec.ts): staff left both price boxes of these options (type codes) empty.
  const noPrice = /^\/__mock\/carts\/([^/]+)\/no-price$/.exec(path);
  if (noPrice && method === "POST") {
    return run((body) => {
      const c = carts.get(noPrice[1]!);
      if (!c) return json(res, 404, { type: "not_found", message: "cart" });
      c.noPrice = (body.codes as string[]).map(String);
      json(res, 200, { ok: true });
    });
  }

  // Test hook (#1847): completing this cart takes `ms`. GET says whether it is being completed.
  const slow = /^\/__mock\/carts\/([^/]+)\/slow$/.exec(path);
  if (slow) {
    return run((body) => {
      const c = carts.get(slow[1]!);
      if (!c) return json(res, 404, { type: "not_found", message: "cart" });
      if (method === "POST") c.slow = Number(body.ms);
      json(res, 200, { completing: !!c.completing });
    });
  }

  // Test hook (QA sweep, #198): the last units of these variants (ids) were sold after the cart
  // was made, so completing it is refused like the backend's "Not enough stock". Body: {variants}.
  const soldOut = /^\/__mock\/carts\/([^/]+)\/sold-out$/.exec(path);
  if (soldOut && method === "POST") {
    return run((body) => {
      const c = carts.get(soldOut[1]!);
      if (!c) return json(res, 404, { type: "not_found", message: "cart" });
      c.sold_out = Array.isArray(body.variants) ? body.variants.map(String) : [];
      json(res, 200, { sold_out: c.sold_out });
    });
  }

  // Test hook (issue 1814): staff changed prices after the cart was made. Body: {today?, later?:
  // {<variant id>: taka}, not_sold?: [<variant id>], down?: boolean}; see `Cart`.
  const pricesHook = /^\/__mock\/carts\/([^/]+)\/prices$/.exec(path);
  if (pricesHook && method === "POST") {
    return run((body) => {
      const c = carts.get(pricesHook[1]!);
      if (!c) return json(res, 404, { type: "not_found", message: "cart" });
      if (body.today) c.today = body.today as Record<string, number>;
      if (body.later) c.today_later = body.later as Record<string, number>;
      if (Array.isArray(body.not_sold)) c.not_sold = body.not_sold.map(String);
      c.prices_down = body.down === true;
      if (typeof body.delivery_off === "number") c.delivery_off = body.delivery_off;
      if (typeof body.items_off === "number") c.items_off = body.items_off;
      if (body.coupon_ends) c.coupon_ends = body.coupon_ends as typeof c.coupon_ends;
      if (body.coupon_starts) c.coupon_starts = true;
      json(res, 200, { ok: true });
    });
  }

  // Test hook: Admin → Payments rules (#494) for this cart. Body: {methods: [...]} as saved by
  // POST /admin/settings/payments; an empty body goes back to the defaults.
  const rulesHook = /^\/__mock\/carts\/([^/]+)\/payment-rules$/.exec(path);
  if (rulesHook && method === "POST") {
    return run((body) => {
      const c = carts.get(rulesHook[1]!);
      if (!c) return json(res, 404, { type: "not_found", message: "cart" });
      c.payment_rules = Array.isArray(body.methods)
        ? (body.methods as PaymentMethodRule[])
        : undefined;
      json(res, 200, { ok: true });
    });
  }

  if (path === "/store/carts" && method === "POST") {
    return run(() => {
      // Like Medusa: a signed-in shopper's new cart is theirs from the start.
      const who = customerFor(req);
      const c: Cart = {
        id: nextId("cart"),
        items: [],
        ...(who && { customer_id: who.id, email: who.email ?? undefined }),
      };
      carts.set(c.id, c);
      json(res, 200, { cart: serialize(c) });
    });
  }

  if (path === "/store/shipping-options" && method === "GET") {
    const cart = carts.get(url.searchParams.get("cart_id") ?? "");
    if (!cart) return (invalid(res, "cart_id"), true);
    const { item_total } = serialize(cart);
    return (
      json(res, 200, {
        shipping_options: shippingOptions
          .filter((o) => pickupOn || o.service_zone.fulfillment_set.type !== "pickup")
          .map((o) => ({
            ...o,
            amount: cart.noPrice?.includes(o.type.code) ? null : feeFor(o, item_total),
          })),
      }),
      true
    );
  }

  const pc = /^\/store\/payment-collections(?:\/([^/]+)\/payment-sessions)?$/.exec(path);
  if (pc && method === "POST") {
    return run((body) => {
      if (!pc[1]) {
        const c = carts.get(String(body.cart_id));
        if (!c) return json(res, 404, { type: "not_found", message: "cart" });
        c.payment_collection_id ??= nextId("pay_col");
        return json(res, 200, { payment_collection: { id: c.payment_collection_id } });
      }
      const c = [...carts.values()].find((x) => x.payment_collection_id === pc[1]);
      if (!c) return json(res, 404, { type: "not_found", message: "payment collection" });
      askAgain(c);
      if (isGateway(c.provider_id) && c.gateway !== "failed") return json(res, 409, PAYMENT_OPEN);
      if (c.needs_check) {
        return json(res, 409, PAYING);
      }
      const providerId = String(body.provider_id);
      if (providerId === SHOWROOM && !pickupOn) return json(res, 400, PICKUP_OFF);
      const stale = priceProblem(c);
      if (stale) return json(res, 409, stale);
      if (isGateway(providerId)) {
        const { code, page } = GATEWAYS[providerId]!;
        // Like the backend: a gateway that is not switched on cannot start a payment.
        if (!c.gateway || !(c.gateways ?? ["sslcommerz"]).includes(code)) {
          return json(res, 400, {
            type: "not_allowed",
            message: "This payment method is not available.",
          });
        }
        // Like the backend (issue 1795): never to the gateway without the stock.
        if (c.items.some((l) => c.sold_out?.includes(l.variant_id))) {
          return json(res, 400, {
            type: "not_allowed",
            message: "Some variant does not have the required inventory",
          });
        }
        if (c.coupon && c.coupon_starts) {
          return json(res, 429, {
            type: "too_many_requests",
            code: "coupon_starts",
            message:
              "Too many payments were started with this coupon. Wait, or pay without the coupon.",
          });
        }
        c.provider_id = providerId;
        c.session_id = nextId("payses");
        // Like the backend (issue 494): the fee of this method, on items + delivery, before
        // the session is opened for the new total.
        c.fee = undefined;
        const percent =
          paymentRules(c.payment_rules ? { methods: c.payment_rules } : null).find(
            (r) => r.code === code,
          )?.fee_percent ?? 0;
        const base = serialize(c).total;
        const amount = paymentFee(base, percent);
        if (amount > 0) c.fee = { amount, percent, code };
        // A new session replaces the one the gateway refused.
        if (c.gateway === "failed") c.gateway = "unpaid";
        return json(res, 200, {
          payment_collection: {
            id: pc[1],
            payment_sessions: [
              { provider_id: providerId, status: "pending", data: { redirect_url: page } },
            ],
          },
        });
      }
      c.provider_id = String(body.provider_id);
      c.fee = undefined;
      json(res, 200, { payment_collection: { id: pc[1] } });
    });
  }

  // Test hook: what staff do in admin (#624). Body: {canceled?, pickup_ready?, created_at?,
  // shipments?: [{courier, tracking_number, tracking_url, shipped_at, delivered_at,
  // courier_status?, courier_status_at?, events?}],
  // return_state?: "accepted" | "received" | "declined" | "closed" (issue 230),
  // return_message? (issue 1835), return_limit? (two requests declined),
  // exchanges?, money? (issue 2098, as in the account's tracking answer),
  // tracking?: {packed_at?, out_for_delivery_at?, eta?}} (issue 789: the delivery timeline).
  const staff = /^\/__mock\/orders\/([^/]+)$/.exec(path);
  if (staff && method === "POST") {
    return run((body) => {
      const o = orders.get(staff[1]!);
      if (!o) return json(res, 404, { type: "not_found", message: "order" });
      if (body.canceled) o.status = "canceled";
      if (typeof body.change_open === "boolean") o._change_open = body.change_open;
      if (typeof body.return_limit === "boolean") o._return_limit = body.return_limit;
      if (typeof body.return_state === "string") {
        // Staff decided on the newest return (or began one): no request waits any more.
        o._return_requested = false;
        const [newest, ...older] = o._returns ?? [];
        const begun_at = newest?.begun_at ?? new Date().toISOString();
        const message =
          typeof body.return_message === "string" ? { message: body.return_message } : {};
        o._returns = [{ state: body.return_state, begun_at, ...message }, ...older];
      }
      if (Array.isArray(body.exchanges)) o._exchanges = body.exchanges as Json[];
      if (body.money) o._money = body.money as Json;
      if (body.pickup_ready) {
        o.metadata = { ...o.metadata, pickup_ready: { at: body.pickup_ready, staff_id: "user_1" } };
      }
      if (typeof body.created_at === "string") o.created_at = body.created_at;
      if (Array.isArray(body.shipments)) o._shipments = body.shipments as Shipment[];
      if (body.tracking && typeof body.tracking === "object") {
        // Only what the store routes return: who set them stays in the backend.
        const t = body.tracking as Json;
        o.metadata = {
          ...o.metadata,
          tracking: {
            packed_at: t.packed_at ?? null,
            out_for_delivery_at: t.out_for_delivery_at ?? null,
            eta: t.eta ?? null,
          },
        };
      }
      json(res, 200, { ok: true });
    });
  }

  if (path === "/store/orders" && method === "GET") {
    const customer = customerFor(req);
    if (!customer) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const own = [...orders.values()]
      .filter((o) => o.customer_id === customer.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.display_id - a.display_id);
    return (
      json(res, 200, {
        orders: own.slice(offset, offset + limit).map(publicOrder),
        count: own.length,
        offset,
        limit,
      }),
      true
    );
  }

  // Guest lookup (#710, apps/backend src/api/store/orders/lookup): order number, or a shipped
  // parcel's tracking number of 6 characters or more (issues 505, 1619), + the checkout phone;
  // one 404 for every miss; 5 misses for one number, then 429. No order id in it.
  if (path === "/store/orders/lookup" && method === "POST") {
    return run((body) => {
      const tracked =
        body.display_id == null && typeof body.tracking_number === "string"
          ? body.tracking_number.trim()
          : null;
      const number = tracked === null ? String(body.display_id ?? "") : `t:${tracked}`;
      if ((lookupMisses.get(number) ?? 0) >= 5) {
        res.setHeader("Retry-After", "900");
        return json(res, 429, { type: "too_many_requests", message: "Too many requests." });
      }
      const o = [...orders.values()].find(
        (x) =>
          (tracked === null
            ? String(x.display_id) === number
            : tracked.length >= 6 &&
              x._shipments.some((s) => s.shipped_at && s.tracking_number === tracked)) &&
          (x.shipping_address as Json | null)?.phone === body.phone,
      );
      if (!o) {
        lookupMisses.set(number, (lookupMisses.get(number) ?? 0) + 1);
        return json(res, 404, { type: "not_found", message: "Order not found" });
      }
      const ready = (o.metadata?.pickup_ready as { at?: string } | undefined)?.at;
      const view: Json = { ...tracking(o) };
      // A guest reads no product names (issue 2098).
      const unnamed = (units: unknown) =>
        (units as Json[]).map(({ quantity, received }) =>
          received === undefined ? { quantity } : { quantity, received },
        );
      view.exchanges = (o._exchanges ?? []).map((e) => ({
        ...e,
        replacement: unnamed(e.replacement),
        to_return: unnamed(e.to_return),
      }));
      delete view.id;
      delete view.money;
      json(res, 200, {
        order: {
          ...view,
          placed_at: o.created_at,
          pickup_ready_at: ready ?? null,
          cancel: view.can_cancel ? { order_id: o.id, token: cancelToken(o.id) } : null,
        },
      });
    });
  }

  // The order of this browser's cart after a lost answer (issue 1847, apps/backend
  // src/api/store/orders/placed): a customer's only signed in, a guest's by the phone; else 404.
  if (path === "/store/orders/placed" && method === "POST") {
    return run((body) => {
      const o = orders.get(carts.get(String(body.cart_id))?.completed_order_id ?? "");
      const own = o?.customer_id
        ? customerFor(req)?.id === o.customer_id
        : (o?.shipping_address as Json | null | undefined)?.phone === body.phone;
      if (!o || !own)
        return json(res, 404, {
          type: "not_found",
          code: "no_placed_order",
          message: "Order not found",
        });
      json(res, 200, { order_id: o.id, order_token: orderToken(o.id), pickup: o._pickup });
    });
  }

  // Customer self-cancel (issue 1554, apps/backend src/api/store/orders/[id]/cancel): the
  // order's customer or the lookup's `x-order-cancel-token`, else 404; 409 once packed or
  // cancelled.
  const cancel = /^\/store\/orders\/([^/]+)\/cancel$/.exec(path);
  if (cancel && method === "POST") {
    return run(() => {
      const o = orders.get(cancel[1]!);
      const own =
        o &&
        (req.headers["x-order-cancel-token"] === cancelToken(o.id) ||
          (!!o.customer_id && customerFor(req)?.id === o.customer_id));
      if (!o || !own) return json(res, 404, { type: "not_found", message: "Order not found" });
      const view = tracking(o);
      if (!view.can_cancel || o._change_open) {
        return json(res, 409, {
          type: "not_allowed",
          code: "order_not_cancellable",
          reason:
            view.status === "canceled" ? "canceled" : view.can_cancel ? "change_open" : "packed",
        });
      }
      o.status = "canceled";
      json(res, 200, { order: { id: o.id, status: "canceled" } });
    });
  }

  // Customer return request (issue 230, apps/backend src/api/store/orders/[id]/return-request):
  // the order's signed-in customer only, else 404; 409 with the block; 400 for bad items.
  const returns = /^\/store\/orders\/([^/]+)\/return-request$/.exec(path);
  if (returns && (method === "GET" || method === "POST")) {
    const customer = customerFor(req);
    if (!customer) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);
    const o = orders.get(returns[1]!);
    if (!o || o.customer_id !== customer.id) {
      return (json(res, 404, { type: "not_found", message: "Order not found" }), true);
    }
    if (method === "GET") return (json(res, 200, { return_request: returnRequest(o) }), true);
    return run((body) => {
      const view = returnRequest(o);
      if (view.block) {
        return json(res, 409, {
          type: "not_allowed",
          code: "return_not_allowed",
          reason: view.block,
        });
      }
      const asked = Array.isArray(body.items)
        ? (body.items as { id: string; quantity: number }[])
        : [];
      const left = new Map(view.items.map((i) => [i.id, i.returnable_quantity]));
      const ok =
        asked.length > 0 &&
        asked.every(
          (i) =>
            Number.isInteger(i.quantity) && i.quantity > 0 && i.quantity <= (left.get(i.id) ?? 0),
        ) &&
        RETURN_REASONS.some((r) => r.id === body.reason_id);
      if (!ok) return json(res, 400, { type: "invalid_data", message: "Invalid return request" });
      o._return_requested = true;
      o._returns = [{ state: "asked", begun_at: new Date().toISOString() }, ...(o._returns ?? [])];
      json(res, 200, { return: { id: nextId("return"), status: "open" } });
    });
  }

  // The customer's own invoice (#345, #789): a tiny PDF whose text names the order and locale.
  const invoice = /^\/store\/orders\/([^/]+)\/invoice\.pdf$/.exec(path);
  if (invoice && method === "GET") {
    const customer = customerFor(req);
    if (!customer) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);
    const o = orders.get(invoice[1]!);
    if (!o || o.customer_id !== customer.id) {
      return (json(res, 404, { type: "not_found", message: "Order not found" }), true);
    }
    const locale = url.searchParams.get("locale") === "bn" ? "bn" : "en";
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="invoice-${o.display_id}.pdf"`,
    });
    res.end(`%PDF-1.4 mock invoice ${o.display_id} ${locale}`);
    return true;
  }

  const track = /^\/store\/orders\/([^/]+)\/tracking$/.exec(path);
  if (track && method === "GET") {
    const customer = customerFor(req);
    if (!customer) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);
    const o = orders.get(track[1]!);
    return (
      o && o.customer_id === customer.id
        ? json(res, 200, { order: tracking(o) })
        : json(res, 404, { type: "not_found", message: "Order not found" }),
      true
    );
  }

  const order = /^\/store\/orders\/([^/]+)$/.exec(path);
  if (order && method === "GET") {
    const o = orders.get(order[1]!);
    const allowed =
      o &&
      (req.headers["x-order-token"] === orderToken(o.id) ||
        (!!o.customer_id && customerFor(req)?.id === o.customer_id));
    return (
      allowed
        ? json(res, 200, { order: publicOrder(o) })
        : json(res, 404, { type: "not_found", message: "order" }),
      true
    );
  }

  const m =
    /^\/store\/carts\/([^/]+)(?:\/(line-items|packages|shipping-methods|payment-methods|stock|complete|customer|coupon|renew|cancel-payment|open-payment|prices)(?:\/([^/]+))?)?$/.exec(
      path,
    );
  if (!m) return false;
  const c = carts.get(m[1]!);
  if (!c)
    return (
      json(res, 404, {
        type: "not_found",
        ...(m[2] === "prices" && { code: "no_open_cart" }),
        message: `Cart id ${m[1]} not found`,
      }),
      true
    );
  const [, , sub, lineId] = m;

  // Like the backend (its src/lib/cart-owner.ts): a customer's cart is theirs alone. Anyone else
  // renews it, or, with a gateway payment open, may only complete it.
  const foreign = !!c.customer_id && customerFor(req)?.id !== c.customer_id;
  if (foreign) {
    if (c.gateway === "received") {
      return (
        json(res, 409, {
          type: "not_allowed",
          code: "cart_paid",
          message: "The payment for this cart was received.",
        }),
        true
      );
    }
    const paying = isGateway(c.provider_id) && c.gateway !== "failed";
    if (paying ? sub !== "complete" : sub !== "renew") {
      return (
        json(res, 409, {
          type: "not_allowed",
          code: paying ? "cart_paying" : "cart_not_yours",
          message: paying
            ? "A payment for this cart is in progress."
            : "This cart belongs to another customer.",
        }),
        true
      );
    }
  }
  if (sub === "open-payment") askAgain(c);
  // The shopper's own cart stays as it is while its payment is open (issue 1887).
  const held = isGateway(c.provider_id) && c.gateway !== "failed" && !c.completed_order_id;
  if (held && method !== "GET" && !["renew", "complete", "cancel-payment"].includes(sub ?? "")) {
    return (json(res, 409, PAYMENT_OPEN), true);
  }
  // Nor while staff decide about money that came for it (issue 2267).
  if (
    c.needs_check &&
    method !== "GET" &&
    !["renew", "complete", "cancel-payment"].includes(sub ?? "")
  ) {
    return (json(res, 409, PAYING), true);
  }
  /** Not paid, and it can still be: also when the products are sold out meanwhile. */
  const unpaid = c.gateway === "unpaid" || c.gateway === "sold_out";
  if (sub === "open-payment" && method === "GET") {
    if (held && unpaid) return (json(res, 200, started), true);
    const status = c.needs_check ? "held" : held && c.gateway === "silent" ? "unknown" : "settled";
    return (json(res, 200, { status }), true);
  }
  if (sub === "cancel-payment" && method === "POST") {
    const status = c.completed_order_id
      ? isGateway(c.provider_id)
        ? "paid"
        : "ordered"
      : c.needs_check
        ? "paid"
        : !held || unpaid
          ? "cancelled"
          : c.gateway === "silent"
            ? "unknown"
            : c.gateway === "other_amount"
              ? "cancelled_paid"
              : "paid";
    if (status.startsWith("cancelled")) {
      c.provider_id = undefined;
      c.fee = undefined;
    }
    return (json(res, 200, { status }), true);
  }
  if (sub === "renew" && method === "POST") {
    if (!foreign) {
      return (json(res, 200, { cart_id: c.id, lines: {}, skipped: 0, total_changed: false }), true);
    }
    const who = customerFor(req);
    const key = `${c.id}|${who?.id ?? ""}`;
    const fresh: Cart = renewals.get(key) ?? {
      id: nextId("cart"),
      items: c.items.map((l) => ({ ...l, id: nextId("cali") })),
      ...(who && { customer_id: who.id, email: who.email ?? undefined }),
    };
    renewals.set(key, fresh);
    carts.set(fresh.id, fresh);
    return (
      json(res, 200, {
        cart_id: fresh.id,
        lines: Object.fromEntries(c.items.map((l, i) => [l.id, fresh.items[i]?.id])),
        skipped: 0,
        total_changed: !!c.coupon,
      }),
      true
    );
  }

  if (!sub && method === "GET") {
    const cart = serialize(c);
    const { id, completed_at, payment_collection } = cart as Json;
    const old = c.gateway === "yesterday" && completed_at;
    return (
      json(res, 200, { cart: old ? { id, completed_at, items: [], payment_collection } : cart }),
      true
    );
  }
  // Like Medusa while the cart is being completed: a change gives up waiting for its lock.
  if (c.completing && sub !== "complete" && method !== "GET") {
    return (json(res, 500, { type: "unknown_error", message: "An unknown error occurred." }), true);
  }
  if (!sub && method === "POST") {
    return run((body) => {
      // Like the backend's refresh (issue 494): any cart change drops the payment fee.
      c.fee = undefined;
      for (const k of ["email", "shipping_address", "metadata"] as const) {
        if (body[k] !== undefined) (c as Json)[k] = body[k];
      }
      if (c.coupon_ends === "address" && body.shipping_address) c.coupon = undefined;
      json(res, 200, { cart: serialize(c) });
    });
  }

  if (c.completed_order_id && sub === "customer") {
    const message = "An order was placed from this cart.";
    return (json(res, 409, { type: "not_allowed", code: "order_placed", message }), true);
  }
  if (c.completed_order_id && sub !== "complete") {
    return (invalid(res, "Cart is already completed"), true);
  }

  // Like the backend (issue 1814): today's prices go on the cart, and are compared with what the
  // checkout page showed (`seen`), or with what the cart had when the page did not say.
  if (sub === "prices" && method === "POST") {
    return run((body) => {
      if (c.prices_down) return json(res, 500, { type: "unknown_error", message: "down" });
      const stale = priceProblem(c);
      if (stale?.code === "lines_unavailable") return json(res, 409, stale);
      const itemsTotal = () => {
        const { item_total } = serialize(c);
        return item_total - (c.fee?.amount ?? 0);
      };
      const seen = body.seen as
        | {
            items_total: number;
            lines: Record<string, number>;
            installations?: Record<string, number>;
          }
        | undefined;
      // Like the backend (issue 2106): the shop's own amount, when the page showed the same one.
      for (const l of c.items) {
        const pkg = l.metadata?.package as Json | undefined;
        const today = pkg && c.installations?.[String(pkg.id)];
        if (today) {
          const same = seen?.installations?.[String(pkg.id)] === today;
          l.metadata = { ...l.metadata, package: { ...pkg, install_amount: same ? today : null } };
        }
      }
      const from = seen?.items_total ?? itemsTotal();
      const was = new Map(c.items.map((l) => [l.id, savedPrice(c, l.variant_id)]));
      const coupon = c.coupon;
      if (c.coupon_ends === "check") c.coupon = undefined;
      if (stale) {
        c.saved = { ...c.today };
        c.fee = undefined;
      }
      const to = itemsTotal();
      const changes = c.items.flatMap((l) => {
        const before = seen ? seen.lines[l.id] : was.get(l.id);
        const now = savedPrice(c, l.variant_id);
        return before === undefined || before === now
          ? []
          : [{ line_id: l.id, title: stockOf(l.variant_id)!.p.title, from: before, to: now }];
      });
      if (c.today_later) c.today = c.today_later;
      c.today_later = undefined;
      if (!changes.length && from === to) return json(res, 200, { items_total: to });
      json(res, 409, {
        ...PRICE_CHANGED,
        changes,
        items_total: { from, to },
        ...(coupon && !c.coupon && { coupon_removed: coupon }),
      });
    });
  }

  // A builder package (issue 594): added priced as one group, removed whole; its lines are
  // never changed or removed one by one (like the backend's packageLineGuard).
  const packageOf = (l: Line) => (l.metadata?.package as { id?: string } | undefined)?.id;
  if (sub === "packages" && !lineId && method === "POST") {
    return run((body) => {
      const result = pricePackage(body.source);
      if (!result) return json(res, 404, { type: "not_found", message: "not found" });
      if (result.status !== "ok") {
        return json(res, 409, {
          type: "not_allowed",
          code: "package_not_ready",
          status: result.status,
          checks: result.checks,
        });
      }
      for (const l of result.lines) {
        const found = stockOf(l.variant_id);
        if (!found || found.v.price_info.call_for_price || l.quantity > found.stock) {
          return json(res, 409, { type: "not_allowed", code: "package_not_ready", checks: [] });
        }
      }
      const id = `pkg_${Date.now().toString(16)}${(seq++).toString(16).padStart(4, "0")}`;
      if (result.installation.amount) {
        c.installations = { ...c.installations, [id]: result.installation.amount };
      }
      const meta = (role: string) => ({
        package: {
          id,
          role,
          label: result.label,
          edit: result.edit(id),
          install: result.installation.mode,
        },
      });
      for (const l of result.lines) {
        c.items.push({
          id: nextId("cali"),
          variant_id: l.variant_id,
          quantity: l.quantity,
          metadata: meta(l.role),
        });
      }
      // "Edit in builder" then Add: the edited package goes once the new one is in.
      const replace = typeof body.replace === "string" ? body.replace : null;
      if (replace) c.items = c.items.filter((l) => packageOf(l) !== replace);
      c.fee = undefined;
      json(res, 200, { package_id: id });
    });
  }
  if (sub === "packages" && lineId && method === "DELETE") {
    const before = c.items.length;
    c.items = c.items.filter((l) => packageOf(l) !== lineId);
    if (c.items.length === before) return (json(res, 404, { type: "not_found" }), true);
    c.fee = undefined;
    return (json(res, 200, { id: lineId, deleted: true }), true);
  }
  if (sub === "line-items" && lineId) {
    const target = c.items.find((l) => l.id === lineId);
    if (target && packageOf(target)) {
      return (
        json(res, 400, {
          type: "not_allowed",
          message: "This part belongs to a package: edit the package in the builder.",
        }),
        true
      );
    }
  }

  if (sub === "line-items" && method === "POST") {
    const addOrUpdate = (body: Json) => {
      // Add: the variant comes in the body; update (…/line-items/:id): from the line.
      const existing = lineId ? c.items.find((l) => l.id === lineId) : undefined;
      if (lineId && !existing) return json(res, 404, { type: "not_found", message: "line item" });
      const found = stockOf(existing?.variant_id ?? String(body.variant_id));
      if (!found) return invalid(res, "Variant not found");
      if (found.v.price_info.call_for_price) {
        return invalid(res, `Variants with IDs ${found.v.id} do not have a price`);
      }
      const line = existing ?? c.items.find((l) => l.variant_id === found.v.id && !l.metadata);
      const quantity = Number(body.quantity) + (lineId ? 0 : (line?.quantity ?? 0));
      if (quantity > found.stock) {
        return invalid(res, `Variant ${found.v.id} does not have the required inventory`);
      }
      const refusal = saleQuantityError(found.unit, quantity);
      if (refusal) return invalid(res, refusal);
      if (line) line.quantity = quantity;
      else c.items.push({ id: nextId("cali"), variant_id: found.v.id, quantity });
      c.fee = undefined;
      json(res, 200, { cart: serialize(c) });
    };
    // A quantity update lands late, like the ~1 s QA measured on Medusa (#758).
    return run((body) => setTimeout(addOrUpdate, lineId ? LINE_UPDATE_DELAY_MS : 0, body));
  }
  if (sub === "line-items" && lineId && method === "DELETE") {
    c.items = c.items.filter((l) => l.id !== lineId);
    c.fee = undefined;
    return (
      json(res, 200, { id: lineId, object: "line-item", deleted: true, parent: serialize(c) }),
      true
    );
  }

  if (sub === "coupon" && method === "POST") {
    return run((body) => {
      const typed = String(body.code ?? "").trim();
      const code = COUPONS[typed] ? typed : typed.toUpperCase();
      const coupon = COUPONS[code];
      if (!coupon) return json(res, 400, couponProblem("coupon_invalid", "Not valid."));
      if (coupon.expired) return json(res, 400, couponProblem("coupon_expired", "Expired."));
      if (coupon.perCustomer && !c.customer_id) {
        return json(res, 400, couponProblem("coupon_login", "Log in to use it."));
      }
      if (c.coupon && c.coupon !== code) {
        return json(res, 400, couponProblem("coupon_already_applied", "Remove it first."));
      }
      if (coupon.minimum && productsTotal(c) < coupon.minimum) {
        return json(res, 400, couponProblem("coupon_min_spend", "Below.", coupon.minimum));
      }
      const inCategory = (l: Cart["items"][number]) =>
        stockOf(l.variant_id)!.p.categories.some((x) => x.id === coupon.category);
      if (coupon.category && !c.items.some(inCategory)) {
        return json(res, 400, couponProblem("coupon_not_applicable", "Not for this cart."));
      }
      c.coupon = code;
      c.fee = undefined;
      json(res, 200, { coupon: { code } });
    });
  }
  if (sub === "coupon" && method === "DELETE") {
    c.coupon = undefined;
    c.fee = undefined;
    return (json(res, 200, { coupon: null }), true);
  }

  if (sub === "shipping-methods" && method === "POST") {
    return run((body) => {
      const option = shippingOptions.find((o) => o.id === body.option_id);
      if (!option) return invalid(res, "option_id");
      if (option.service_zone.fulfillment_set.type === "pickup" && !pickupOn) {
        return json(res, 400, PICKUP_OFF);
      }
      c.shipping_option_id = String(body.option_id);
      c.fee = undefined;
      json(res, 200, { cart: serialize(c) });
    });
  }

  // Sign-in hands the guest cart to the customer (core POST /store/carts/:id/customer).
  if (sub === "customer" && method === "POST") {
    const customer = customerFor(req);
    if (!customer) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);
    c.customer_id = customer.id;
    return (json(res, 200, { cart: serialize(c) }), true);
  }

  // Like the backend (issue 1775): the lines there is too little stock for, packages first.
  if (sub === "stock" && method === "GET") {
    const inPackage = (l: Line) => !!l.metadata?.package;
    const taken = new Map<string, number>();
    const lines = [...c.items]
      .sort((a, b) => Number(inPackage(b)) - Number(inPackage(a)))
      .flatMap((l) => {
        const found = stockOf(l.variant_id)!;
        const now = stockNow(found.p.id);
        const all =
          now?.stock_state === "out"
            ? 0
            : now?.stock_state === "low"
              ? (now.low_stock_qty ?? 1)
              : found.stock;
        const max = Math.max(0, all - (taken.get(l.variant_id) ?? 0));
        taken.set(l.variant_id, (taken.get(l.variant_id) ?? 0) + Math.min(max, l.quantity));
        if (all === 0) return [{ id: l.id, state: "out" }];
        if (l.quantity <= max) return [];
        const shared = max < Math.min(all, l.quantity);
        return [
          {
            id: l.id,
            state: "short",
            ...(all < 4 && { left: all, max }),
            ...(shared && {
              shared:
                !inPackage(l) && c.items.some((x) => inPackage(x) && x.variant_id === l.variant_id)
                  ? "package"
                  : "cart",
            }),
          },
        ];
      });
    return (json(res, 200, { lines }), true);
  }

  if (sub === "payment-methods" && method === "GET") {
    const set = shippingOptions.find((o) => o.id === c.shipping_option_id)?.service_zone
      .fulfillment_set.type;
    const shipping = set ? (set === "pickup" ? "pickup" : "delivery") : null;
    const on = c.gateway ? (c.gateways ?? ["sslcommerz"]) : [];
    const online = Object.entries(GATEWAYS)
      .filter(([, g]) => on.includes(g.code))
      .map(([provider_id, g]) => ({ provider_id, code: g.code }));
    const locale = url.searchParams.get("locale") ?? "en";
    const by_shipping = {
      delivery: applyRules(c, [{ provider_id: COD, code: "cod" }, ...online], locale),
      pickup: pickupOn
        ? applyRules(c, [{ provider_id: SHOWROOM, code: "showroom" }, ...online], locale)
        : [],
    };
    return (
      json(res, 200, {
        shipping,
        payment_methods: shipping ? by_shipping[shipping] : [],
        by_shipping,
      }),
      true
    );
  }

  if (sub === "complete" && method === "POST") {
    return run(async () => {
      askAgain(c);
      if (c.slow && !c.completing) {
        c.completing = true;
        await new Promise((resolve) => setTimeout(resolve, c.slow));
        c.completing = c.slow = undefined;
      }
      if (c.completed_order_id && c.gateway === "yesterday") {
        return json(res, 409, {
          type: "not_allowed",
          code: "order_placed",
          message: "An order was placed from this cart.",
        });
      }
      if (c.completed_order_id) {
        return json(res, 200, {
          type: "order",
          order: publicOrder(orders.get(c.completed_order_id)!),
          order_token: orderToken(c.completed_order_id),
          ...(foreign && { guest_return: true }),
        });
      }
      const pickup =
        shippingOptions.find((o) => o.id === c.shipping_option_id)?.service_zone.fulfillment_set
          .type === "pickup";
      // Like Medusa while another request (the gateway's notification) holds the cart.
      if (c.completing || (isGateway(c.provider_id) && c.gateway === "busy")) {
        return json(res, 409, {
          type: "conflict",
          code: "invalid_state_error",
          message:
            "The request conflicted with another request. You may retry the request with the provided Idempotency-Key.",
        });
      }
      const stale = isGateway(c.provider_id) ? null : priceProblem(c);
      if (stale) return json(res, 409, stale);
      if (c.coupon && c.coupon_ends === "order") {
        c.coupon_ends = "check";
        return json(res, 400, {
          type: "not_allowed",
          message: "Promotion usage exceeds the limit.",
        });
      }
      const error = !c.items.length
        ? "Cart is empty"
        : !c.shipping_option_id
          ? "No shipping method selected"
          : !c.provider_id
            ? "Payment sessions are required to complete cart"
            : (pickup || c.provider_id === SHOWROOM) && !pickupOn
              ? PICKUP_OFF.message
              : c.provider_id === SHOWROOM && !pickup
                ? "Pay at showroom is only available with store pickup."
                : c.provider_id === COD && pickup
                  ? "Cash on delivery is only available with home delivery."
                  : isGateway(c.provider_id) && c.gateway === "problem"
                    ? "The payment does not match the cart total. Please start the payment again."
                    : isGateway(c.provider_id) && c.gateway === "sold_out"
                      ? "Sold out before the payment was confirmed. No money was taken."
                      : isGateway(c.provider_id) && c.gateway !== "paid"
                        ? "Session was not authorized with the provider."
                        : null;
      if (error) return json(res, 400, { type: "not_allowed", message: error });
      // Like the backend: the rules are checked again for the methods paid later, never for a
      // gateway the shopper has already paid.
      const code = c.provider_id === COD ? "cod" : c.provider_id === SHOWROOM ? "showroom" : null;
      const blocked = code ? ruleBlocks(c, code) : null;
      if (blocked) return json(res, 400, { type: "not_allowed", message: RULE_ERROR[blocked] });
      const short = c.items.find(
        (l) => c.sold_out?.includes(l.variant_id) || l.quantity > stockOf(l.variant_id)!.stock,
      );
      // Like the backend (issue 1820): paid at a gateway, it becomes an order all the same.
      if (short && !isGateway(c.provider_id)) {
        return invalid(res, `Variant ${short.variant_id} does not have the required inventory`);
      }
      const cart = serialize(c);
      const o: Order = {
        id: nextId("order"),
        display_id: 1000 + orders.size + 1,
        customer_id: c.customer_id ?? null,
        status: "pending",
        _shipments: [],
        _pickup: pickup,
        email: cart.email,
        currency_code: "bdt",
        items: cart.items,
        shipping_address: cart.shipping_address,
        shipping_methods: cart.shipping_methods,
        metadata: short ? { ...cart.metadata, stock_short: true } : cart.metadata,
        item_total: cart.item_total,
        shipping_total: cart.shipping_total,
        discount_total: cart.discount_total,
        // The coupon stays on the order (issue 917): Medusa's order-promotion link.
        item_discount_total: cart.item_discount_total,
        promotions: cart.promotions,
        total: cart.total,
        payment_collections: [
          {
            payment_sessions: [{ provider_id: c.provider_id }],
            // Only a gateway payment exists when the order is placed (COD is paid later).
            ...(isGateway(c.provider_id) && { payments: [{ provider_id: c.provider_id }] }),
          },
        ],
        created_at: new Date().toISOString(),
      };
      orders.set(o.id, o);
      c.completed_order_id = o.id;
      json(res, 200, {
        type: "order",
        order: publicOrder(o),
        order_token: orderToken(o.id),
        ...(foreign && { guest_return: true }),
      });
    });
  }

  return (json(res, 405, { type: "not_allowed", message: `${method} ${path}` }), true);
}
