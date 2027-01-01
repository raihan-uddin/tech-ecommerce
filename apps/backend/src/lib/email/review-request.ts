import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { REVIEWS_MODULE } from "../../modules/reviews";
import type ReviewsModuleService from "../../modules/reviews/service";
import { linkLocale } from "../bangla-site";
import { parcelBooking } from "../couriers";
import { stoppedEmails } from "../email-opt-out";
import {
  emailChannelOff,
  loadNotifications,
  reviewRequestDays,
  reviewRequestSince,
} from "../notifications/gate";
import { realOrderNumber } from "../order-number";
import { themeFlagOn } from "../theme-flags";
import { queueEmail, storeInfo, type EmailRef } from "./order-emails";
import { REVIEW_REQUEST, type Locale, type ReviewRequestData } from "./templates";

/**
 * Review request (issue 559): some days after an order was delivered, one email asks the
 * customer to review what they bought, with a link to each product's review form. Once per
 * order: the idempotency key is the order id, a unique column of the notification table, so a
 * second run of the job or a second worker sends nothing more. The row stores ids only; the
 * products are read again when the email is sent.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** An order delivered longer ago than the delay plus this many days is left alone. */
export const REVIEW_REQUEST_WINDOW_DAYS = 7;
/** Sent only in these hours of the shop's day (Asia/Dhaka, UTC+6, no DST): 09:00 to 21:00. */
export const REVIEW_REQUEST_HOURS = { from: 9, to: 21 };
export function reviewRequestHour(now: Date): boolean {
  const hour = (now.getUTCHours() + 6) % 24;
  return hour >= REVIEW_REQUEST_HOURS.from && hour < REVIEW_REQUEST_HOURS.to;
}
/** Products linked in one email. */
export const REVIEW_REQUEST_MAX_PRODUCTS = 5;
/** The product page's details section, which has the Reviews tab (its rating row links here too). */
export const REVIEW_FORM_ANCHOR = "#product-specs";

export const reviewRequestKey = (orderId: string) => `${REVIEW_REQUEST}:${orderId}`;

/** The email is no longer wanted (cancelled, returned, everything reviewed): sent to nobody. */
export class NothingToReview extends Error {
  constructor(orderId: string) {
    super(`Order ${orderId} has nothing to review`);
    this.name = "NothingToReview";
  }
}

const ORDER_FIELDS = [
  "id",
  "display_id",
  "status",
  "email",
  "customer_id",
  "metadata",
  "customer.has_account",
  "customer.first_name",
  "customer.last_name",
  "items.product_id",
  "fulfillments.shipped_at",
  "fulfillments.delivered_at",
  "fulfillments.canceled_at",
  "fulfillments.metadata",
  "returns.canceled_at",
  "returns.exchange.canceled_at",
  "returns.claim.canceled_at",
  "payment_collections.payments.refunds.id",
];

export type ReviewOrder = {
  id: string;
  display_id: number;
  status: string;
  email?: string | null;
  customer_id?: string | null;
  metadata?: Record<string, unknown> | null;
  customer?: {
    has_account?: boolean | null;
    first_name?: string | null;
    last_name?: string | null;
  } | null;
  items?: ({ product_id?: string | null } | null)[];
  fulfillments?: ({
    shipped_at?: string | Date | null;
    delivered_at?: string | Date | null;
    canceled_at?: unknown;
    metadata?: Record<string, unknown> | null;
  } | null)[];
  returns?: ({
    canceled_at?: unknown;
    exchange?: { canceled_at?: unknown } | null;
    claim?: { canceled_at?: unknown } | null;
  } | null)[];
  payment_collections?: ({
    payments?: ({ refunds?: ({ id: string } | null)[] | null } | null)[] | null;
  } | null)[];
};

const RETURN_STATUSES = ["returning", "returned"];

/**
 * When the whole order was delivered: the latest parcel's time, once every parcel that is not
 * cancelled is delivered. null for a cancelled order, an order with a return or a refund (in full
 * or in part), a parcel the courier is bringing back or that was only a test booking, and an order
 * still on its way.
 */
export function orderDeliveredAt(order: ReviewOrder): Date | null {
  if (order.status === "canceled") return null;
  // Also a return that staff closed because the old product never came (issue 2003): its exchange or
  // claim went ahead.
  const wentAhead = (x?: { canceled_at?: unknown } | null) => !!x && !x.canceled_at;
  if (
    (order.returns ?? []).some(
      (r) => r && (!r.canceled_at || wentAhead(r.exchange) || wentAhead(r.claim)),
    )
  )
    return null;
  const payments = (order.payment_collections ?? []).flatMap((c) => c?.payments ?? []);
  if (payments.some((p) => p?.refunds?.length)) return null;
  const parcels = (order.fulfillments ?? []).filter((f) => f && !f.canceled_at);
  if (!parcels.length) return null;
  let latest = 0;
  for (const f of parcels) {
    const booking = parcelBooking(f);
    if (!f!.delivered_at || booking?.sandbox || RETURN_STATUSES.includes(String(booking?.status)))
      return null;
    latest = Math.max(latest, new Date(f!.delivered_at).getTime());
  }
  return new Date(latest);
}

async function readOrder(container: MedusaContainer, id: string): Promise<ReviewOrder | null> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ORDER_FIELDS,
    filters: { id },
  });
  return (data[0] as unknown as ReviewOrder | undefined) ?? null;
}

/**
 * Only an account can write a review (the store route checks the account's own orders), so a
 * guest order gets no request; neither does an order without an email address.
 */
const canBeAsked = (order: ReviewOrder) =>
  !!order.email && !!order.customer_id && order.customer?.has_account === true;

/** The order's published products this customer has not reviewed yet, in order-line order. */
async function productsToReview(container: MedusaContainer, order: ReviewOrder, locale: Locale) {
  const ids = [
    ...new Set((order.items ?? []).map((i) => i?.product_id).filter((id): id is string => !!id)),
  ];
  if (!ids.length || !order.customer_id) return [];
  const reviewed = await container
    .resolve<ReviewsModuleService>(REVIEWS_MODULE)
    .listProductReviews(
      { product_id: ids, customer_id: order.customer_id },
      { select: ["product_id"], take: ids.length },
    );
  const done = new Set(reviewed.map((r) => r.product_id));
  const left = ids.filter((id) => !done.has(id));
  if (!left.length) return [];
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "title", "handle", "status"],
    filters: { id: left },
  });
  const products = new Map(
    (data as { id: string; title: string; handle: string; status: string }[]).map((p) => [p.id, p]),
  );
  const store = await storeInfo(container, locale);
  // No /bn link while the Bangla site is off (issue 1435).
  const base = `${store.url}${(await linkLocale(container, locale)) === "bn" ? "/bn" : ""}`;
  return left
    .map((id) => products.get(id))
    .filter((p) => p?.status === ProductStatus.PUBLISHED)
    .slice(0, REVIEW_REQUEST_MAX_PRODUCTS)
    .map((p) => ({ title: p!.title, url: `${base}/${p!.handle}${REVIEW_FORM_ANCHOR}` }));
}

const localeOf = (order: ReviewOrder): Locale => (order.metadata?.locale === "bn" ? "bn" : "en");

/** The email for a stored ref, built now (first try or a retry). */
export async function reviewRequestData(
  container: MedusaContainer,
  ref: Partial<EmailRef> | null | undefined,
): Promise<ReviewRequestData> {
  if (!ref?.order_id) throw new Error("Email has no order_id");
  // Reviews switched off since the email was queued: there is no review form to link to.
  if (!(await themeFlagOn(container, "reviews"))) throw new NothingToReview(ref.order_id);
  const order = await readOrder(container, ref.order_id);
  const delivered = order && canBeAsked(order) ? orderDeliveredAt(order) : null;
  // Switched off and on again since it was queued: the new moment counts.
  const since = reviewRequestSince(await loadNotifications(container));
  if (
    !order ||
    realOrderNumber(order.display_id) === null ||
    !delivered ||
    !since ||
    delivered < since
  ) {
    throw new NothingToReview(ref.order_id);
  }
  const locale: Locale = ref.locale === "bn" || ref.locale === "en" ? ref.locale : localeOf(order);
  const products = await productsToReview(container, order, locale);
  if (!products.length) throw new NothingToReview(ref.order_id);
  return {
    locale,
    store: await storeInfo(container, locale),
    order: {
      display_id: order.display_id,
      customer_name:
        [order.customer?.first_name, order.customer?.last_name].filter(Boolean).join(" ") || null,
    },
    products,
  };
}

/**
 * `pageSize`: fulfilments read per query. `maxPerRun`: emails queued by one run of the job
 * (hourly). `maxPerDay`: queued in any 24 hours, which leaves most of the email service's daily
 * allowance (300 on Brevo's free plan) to order emails. The rest waits for the next runs, oldest
 * first. Tests make all three small.
 */
export const reviewRequestJob = { pageSize: 200, maxPerRun: 20, maxPerDay: 50 };

/**
 * Queues the review request of every order delivered at least the set number of days ago (and
 * inside the window) that was not asked yet, oldest first, at most `maxPerRun` a
 * run and `maxPerDay` in 24 hours. Orders delivered before the email was switched on are never
 * asked. Does nothing while reviews or this email are switched off (the email is off until staff
 * switch it on) and outside REVIEW_REQUEST_HOURS. Returns how many emails were queued.
 */
export async function queueReviewRequests(container: MedusaContainer, now = new Date()) {
  if (!reviewRequestHour(now)) return 0;
  if (!(await themeFlagOn(container, "reviews"))) return 0;
  if (await emailChannelOff(container, "review_request")) return 0;
  const settings = await loadNotifications(container);
  const switchedOn = reviewRequestSince(settings);
  if (!switchedOn) return 0;
  const until = new Date(now.getTime() - reviewRequestDays(settings) * DAY_MS);
  const windowStart = new Date(until.getTime() - REVIEW_REQUEST_WINDOW_DAYS * DAY_MS);
  const since = switchedOn > windowStart ? switchedOn : windowStart;
  if (since > until) return 0;

  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const orderIds = new Set<string>();
  for (let skip = 0; ; skip += reviewRequestJob.pageSize) {
    const { data } = await query.graph({
      entity: "fulfillment",
      fields: ["id", "order.id"],
      filters: { delivered_at: { $gte: since, $lte: until }, canceled_at: null },
      pagination: {
        skip,
        take: reviewRequestJob.pageSize,
        order: { delivered_at: "ASC", id: "ASC" },
      },
    });
    const page = data as unknown as { order?: { id: string } | null }[];
    for (const f of page) if (f.order?.id) orderIds.add(f.order.id);
    if (page.length < reviewRequestJob.pageSize) break;
  }
  if (!orderIds.size) return 0;

  // Orders that were asked already, whatever became of the email (a failed one is retried by
  // `retry-failed-emails`, not here).
  const notifications = container.resolve(Modules.NOTIFICATION);
  const asked = await notifications.listNotifications(
    // `idempotency_key` is a real column but missing from FilterableNotificationProps.
    { idempotency_key: [...orderIds].map(reviewRequestKey) } as Parameters<
      typeof notifications.listNotifications
    >[0],
    { select: ["idempotency_key"], take: orderIds.size },
  );
  const has = new Set(
    (asked as { idempotency_key?: string | null }[]).map((n) => n.idempotency_key),
  );

  const today = await notifications.listNotifications(
    // `template` is a real column but missing from FilterableNotificationProps.
    {
      template: REVIEW_REQUEST,
      created_at: { $gte: new Date(now.getTime() - DAY_MS).toISOString() },
    } as Parameters<typeof notifications.listNotifications>[0],
    { select: ["id"], take: reviewRequestJob.maxPerDay },
  );
  const allowed = Math.min(reviewRequestJob.maxPerRun, reviewRequestJob.maxPerDay - today.length);

  let queued = 0;
  for (const id of orderIds) {
    if (queued >= allowed) break;
    if (has.has(reviewRequestKey(id))) continue;
    const order = await readOrder(container, id);
    if (!order || !canBeAsked(order)) continue;
    const delivered = orderDeliveredAt(order);
    // A later parcel of the same order restarts the wait.
    if (!delivered || delivered > until) continue;
    // Asked again when the email is sent; here so that it takes no place in today's limit.
    if ((await stoppedEmails(container, [order.email!], "reviews")).size) continue;
    const locale = localeOf(order);
    if (!(await productsToReview(container, order, locale)).length) continue;
    await queueEmail(container, {
      to: order.email!,
      template: REVIEW_REQUEST,
      ref: { order_id: id, locale },
      idempotency_key: reviewRequestKey(id),
      trigger: "review-requests",
    });
    queued++;
  }
  return queued;
}
