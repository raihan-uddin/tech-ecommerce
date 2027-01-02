import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  NotificationStatus,
} from "@medusajs/framework/utils";
import { missingLocks } from "../missing-locks";
import { orderInstallations } from "../order-installation";
import { linkLocale } from "../bangla-site";
import { nameOf, phoneOf, unlinkedText } from "./typed-text";
import { hasExchange, lineTitle, orderEdit } from "./order-edit";
import { interrupted, OUTDATED_ID, type NotificationRows, type SendMarks } from "./interrupted";
import { dispatchSides, emailChannelOff, eventForQueuedTemplate } from "../notifications/gate";
import {
  varsForBackInStock,
  varsForOrder,
  varsForPriceDrop,
  varsForReviewRequest,
} from "../notifications/vars";
import {
  isUnpacked,
  PARCEL_COD_FIELDS,
  parcelCod,
  parcelOf,
  withCashAnswers,
  type OrderRow as BookingOrder,
  type PackLine,
} from "../courier-api/booking";
import { COD_PROVIDER, SHOWROOM_PROVIDER } from "../seed-store";
import { stockShortOf } from "../stock-short";
import { orderAmounts } from "../settings/schemas";
import { customerCancelOf } from "../order-cancel";
import { placedAt, realOrderNumber } from "../order-number";
import { milestonesOf } from "../order-tracking";
import { adminAppUrl } from "../staff/admin-url";
import { readShipment } from "../shipments";
import type {
  BACK_IN_STOCK,
  Locale,
  OrderEmailData,
  PRICE_DROP,
  REVIEW_REQUEST,
  STAFF_BUILDER_LEAD,
  STAFF_CONTACT_MESSAGE,
  STAFF_PRODUCT_REQUESTS,
  STAFF_ALERTS_STOPPED,
  STAFF_OWNER_ENDED,
  STAFF_PAYMENT_CHECKS,
  STAFF_SETTINGS_CHANGED,
  STAFF_UNFINISHED_ORDERS,
  TemplateId,
} from "./templates";

/**
 * Order emails (#487): builds the template data from an order and queues the email through
 * Medusa's notification module (provider `brevo`). Called from subscribers in the worker, so
 * it never blocks order placement. Each email has an idempotency key: an email that was sent
 * is never sent again; a failed one is retried by the `retry-failed-emails` job.
 */

/**
 * A failed email is tried again once it is this many minutes old: 10 min, 30 min, 1 h, 4 h, 12 h
 * (`retry-failed-emails` looks every 10 minutes). Short outages are covered quickly, a daily
 * sending limit or a long outage by the late tries, all within the job's 24-hour window.
 */
const RETRY_AFTER_MIN = [10, 30, 60, 4 * 60, 12 * 60];
/** The first try and the retries. */
export const MAX_EMAIL_ATTEMPTS = RETRY_AFTER_MIN.length + 1;

/** The retry job looks at the emails of the last day. */
export const EMAIL_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Whether an email that failed `attempts` times is to be tried again now. */
export function retryDue(createdAt: string | Date, attempts: number, now: Date): boolean {
  const step = RETRY_AFTER_MIN[attempts - 1];
  return step !== undefined && !(now.getTime() - new Date(createdAt).getTime() < step * 60_000);
}

const ORDER_FIELDS = [
  "id",
  "display_id",
  "created_at",
  "email",
  "metadata",
  "item_total",
  "shipping_total",
  "item_discount_total",
  "credit_line_total",
  "total",
  "promotions.id",
  "promotions.code",
  "promotions.is_automatic",
  "items.product_title",
  "items.variant_title",
  "items.title",
  "items.quantity",
  "items.unit_price",
  "items.original_total",
  "items.total",
  "items.adjustments.code",
  "items.adjustments.promotion_id",
  "items.adjustments.is_tax_inclusive",
  "items.adjustments.amount",
  "items.detail.return_received_quantity",
  "items.detail.return_dismissed_quantity",
  "items.tax_lines.rate",
  "items.tax_lines.total",
  "items.metadata",
  "shipping_address.first_name",
  "shipping_address.last_name",
  "shipping_address.address_1",
  "shipping_address.address_2",
  "shipping_address.city",
  "shipping_address.province",
  "shipping_address.phone",
  "shipping_methods.shipping_option_id",
  "shipping_methods.tax_lines.rate",
  "shipping_methods.tax_lines.total",
  "payment_collections.payment_sessions.provider_id",
  "fulfillments.shipped_at",
  "fulfillments.delivered_at",
  "fulfillments.canceled_at",
];

type OrderRow = {
  id: string;
  display_id: number;
  created_at: string | Date;
  email: string | null;
  metadata: Record<string, unknown> | null;
  item_total: number;
  shipping_total: number;
  item_discount_total?: number | null;
  credit_line_total?: number | null;
  total: number;
  promotions?: OrderPromotion[] | null;
  items: {
    product_title?: string | null;
    variant_title?: string | null;
    title: string;
    quantity: number;
    unit_price: number;
    original_total?: number | null;
    total: number;
    adjustments?: { code?: string | null; amount?: number | null }[] | null;
    detail?: {
      return_received_quantity?: number | null;
      return_dismissed_quantity?: number | null;
    } | null;
    tax_lines?: { rate?: number; total?: number }[] | null;
    metadata?: Record<string, unknown> | null;
  }[];
  shipping_address?: Record<string, string | null> | null;
  shipping_methods?: {
    shipping_option_id?: string | null;
    tax_lines?: { rate?: number; total?: number }[] | null;
  }[];
  payment_collections?: { payment_sessions?: { provider_id: string }[] }[];
  fulfillments?: ({ shipped_at?: unknown; delivered_at?: unknown; canceled_at?: unknown } | null)[];
};

type OrderPromotion = { code?: string | null; is_automatic?: boolean | null };

/** Store name (Medusa store, editable in admin) and storefront URL (server env). */
type AddressText = Partial<
  Record<"shop" | "floor" | "building" | "street" | "area" | "city" | "postcode", string>
>;
type Business = {
  hotline?: string | null;
  address?: { en?: AddressText; bn?: AddressText } | null;
  opening_hours?: { day: string; open: string | null; close: string | null; closed: boolean }[];
};

const DAYS: Record<Locale, Record<string, string>> = {
  en: { sat: "Sat", sun: "Sun", mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri" },
  // docs/l10n/glossary.md: day names and "বন্ধ" (closed); times stay in Latin digits.
  bn: {
    sat: "শনিবার",
    sun: "রবিবার",
    mon: "সোমবার",
    tue: "মঙ্গলবার",
    wed: "বুধবার",
    thu: "বৃহস্পতিবার",
    fri: "শুক্রবার",
  },
};
const CLOSED: Record<Locale, string> = { en: "closed", bn: "বন্ধ" };

/** `shop_settings` `business` (#367): hotline, showroom address and hours, edited in admin. */
async function business(container: MedusaContainer): Promise<Business | null> {
  if (!container.hasRegistration("shop_settings")) return null;
  return (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
    .getSetting("business")) as Business | null;
}

/** Address and opening hours in the email's language; exported for tests. */
export function contactLines(b: Business | null, locale: Locale) {
  const join = (a: AddressText | undefined) =>
    a
      ? [a.shop, a.floor, a.building, a.street, a.area, a.city, a.postcode]
          .filter((x) => x && x.trim())
          .join(", ")
      : "";
  // The seed writes an empty Bangla address (#684): fall back to the English one.
  const address = join(b?.address?.[locale]) || join(b?.address?.en);
  const hours = (b?.opening_hours ?? [])
    .map((h) => {
      const day = DAYS[locale][h.day] ?? h.day;
      return h.closed || !h.open || !h.close
        ? `${day} ${CLOSED[locale]}`
        : `${day} ${h.open}–${h.close}`;
    })
    .join("; ");
  return { hotline: b?.hotline || null, address: address || null, hours: hours || null };
}

/** Store name (Medusa store), storefront URL (server env) and contact details (settings). */
export async function storeInfo(container: MedusaContainer, locale: Locale) {
  const [store] = await container.resolve(Modules.STORE).listStores({}, { take: 1 });
  return {
    name: store?.name ?? "",
    url: (process.env.STOREFRONT_URL || "http://localhost:3000").replace(/\/+$/, ""),
    ...contactLines(await business(container), locale),
  };
}

export async function fulfilmentType(
  container: MedusaContainer,
  order: Pick<OrderRow, "shipping_methods">,
) {
  const ids = (order.shipping_methods ?? [])
    .map((m) => m.shipping_option_id)
    .filter((id): id is string => !!id);
  if (!ids.length) return "delivery" as const;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: ["service_zone.fulfillment_set.type"],
    filters: { id: ids },
  });
  const types = (data as { service_zone?: { fulfillment_set?: { type?: string } } }[]).map(
    (o) => o.service_zone?.fulfillment_set?.type,
  );
  return types.length && types.every((t) => t === "pickup")
    ? ("pickup" as const)
    : ("delivery" as const);
}

/**
 * null: no such order. `order.email` is null when the customer gave none (issue 2135): each customer
 * email then skips itself, the staff emails go out.
 */
export async function buildOrderEmailData(
  container: MedusaContainer,
  orderId: string,
  localeOverride?: Locale,
  /** Also for an order without a number (issue 2271): only for an email to staff. */
  forStaff = false,
): Promise<OrderEmailData | null> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ORDER_FIELDS,
    filters: { id: orderId },
  });
  const order = data[0] as unknown as OrderRow | undefined;
  if (!order) return null;
  const unnumbered = realOrderNumber(order.display_id) === null;
  if (unnumbered && !forStaff) return null;

  const providers = (order.payment_collections ?? []).flatMap((c) =>
    (c.payment_sessions ?? []).map((s) => s.provider_id),
  );
  const a = order.shipping_address ?? {};
  const fulfilment = await fulfilmentType(container, order);
  const name = nameOf([a.first_name, a.last_name].filter(Boolean).join(" "));
  // The storefront stores the shopper's language on the cart (`metadata.locale`); it is copied
  // to the order when the cart completes.
  const locale: Locale = localeOverride ?? (order.metadata?.locale === "bn" ? "bn" : "en");
  const amounts = orderAmounts(order);
  const store = await storeInfo(container, locale);
  return {
    locale,
    store,
    track_url: `${store.url}${(await linkLocale(container, locale)) === "bn" ? "/bn" : ""}/track-order`,
    order: {
      id: order.id,
      display_id: order.display_id,
      ...(unnumbered && {
        unnumbered: {
          placed: placedAt(order.created_at),
          url: adminAppUrl(process.env, `/orders/${order.id}`),
        },
      }),
      email: order.email || null,
      customer_name: name,
      phone: phoneOf(a.phone),
      fulfilment,
      pickup_ready: !!order.metadata?.pickup_ready,
      moved_on:
        !!order.metadata?.pickup_ready ||
        !!milestonesOf(order.metadata).out_for_delivery_at ||
        (order.fulfillments ?? []).some(
          (f) => f && !f.canceled_at && (f.shipped_at || f.delivered_at),
        ),
      payment: providers.includes(COD_PROVIDER)
        ? "cod"
        : providers.includes(SHOWROOM_PROVIDER)
          ? "showroom"
          : "other",
      items: amounts.items.map(({ line: i, returned, remaining, ordered }) => ({
        title: lineTitle(i),
        quantity: Number(i.quantity),
        // Before the coupon, like the subtotal: the coupon is its own line.
        total: ordered,
        returned,
        remaining,
      })),
      subtotal: amounts.subtotal,
      shipping_total: amounts.delivery,
      delivery_method: (order.shipping_methods ?? []).length > 0,
      payment_fee: amounts.fee,
      discounts: amounts.discounts,
      returned: amounts.returned,
      adjustment: amounts.adjustment,
      total: amounts.total,
      vat: amounts.vat,
      address:
        fulfilment === "delivery"
          ? [a.address_1, a.address_2, a.city, a.province]
              .filter((part): part is string => !!part)
              .map(unlinkedText)
              .join(", ") || null
          : null,
      customer_cancel: customerCancelOf(order.metadata),
      missing_locks: missingLocks(order.items),
      installations: orderInstallations(order.items),
      stock_short: stockShortOf(order.metadata),
    },
  };
}

/**
 * Staff "new order" recipients: `shop_settings` key `order_alerts {emails: string[]}` (one source
 * of truth, edited on the settings screen). Empty until that module exists or is filled in.
 */
export async function orderAlertRecipients(container: MedusaContainer): Promise<string[]> {
  if (!container.hasRegistration("shop_settings")) return [];
  const settings = container.resolve<{ getSetting(key: string): Promise<unknown> }>(
    "shop_settings",
  );
  const value = (await settings.getSetting("order_alerts")) as { emails?: unknown } | null;
  return Array.isArray(value?.emails)
    ? value.emails.filter((e): e is string => typeof e === "string" && e.includes("@"))
    : [];
}

/**
 * What a notification row stores: ids only (review B1, PII). The provider rebuilds the email
 * from the order at send time, so no name, phone, address or items sit in the notification table.
 */
export type EmailRef = {
  order_id: string;
  locale: Locale;
  /** Shipped (#624) and parcel status emails (issue 508): the parcel, read at send time. */
  fulfillment_id?: string;
  /** Order edited (issue 2089): the version of the order that the edit made. */
  version?: number;
};

/** A back-in-stock email (#496) stores the stock alert's id instead of an order's. */
export type StockAlertRef = { stock_alert_id: string; locale: Locale };
/** A price-drop email (issue 905) stores the price alert's id. */
export type PriceAlertRef = { price_alert_id: string; locale: Locale };
/** Staff email about one contact ticket or builder lead (issue 1831): its id. */
export type StaffEntryRef = { entry_id: string };
/** Staff email about what came in during [since, until), ISO times. */
export type TimeWindowRef = { since: string; until: string };
/** A change to the email service that is about to be saved: who (user id), when and what kind. */
export type ChangeComing = { by: string | null; at: string; changes: string[] };
/** Email to somebody who was an Owner until now. */
export type OwnerEndedRef = { user_id: string; how: "role" | "off" };
/** Staff email about payments the shop could not settle (issue 521): rows of `payment_check`. */
export type PaymentChecksRef = { check_ids: string[] };

export type QueuedEmail = {
  to: string;
  /** Same key = same email: sent once, retried only while it has failed. */
  idempotency_key: string;
  trigger: string;
} & (
  | { template: TemplateId | typeof REVIEW_REQUEST; ref: EmailRef }
  | { template: typeof BACK_IN_STOCK; ref: StockAlertRef }
  | { template: typeof PRICE_DROP; ref: PriceAlertRef }
  | {
      template:
        typeof STAFF_CONTACT_MESSAGE | typeof STAFF_BUILDER_LEAD | typeof STAFF_ALERTS_STOPPED;
      ref: StaffEntryRef;
    }
  | {
      template: typeof STAFF_PRODUCT_REQUESTS | typeof STAFF_UNFINISHED_ORDERS;
      ref: TimeWindowRef;
    }
  | { template: typeof STAFF_SETTINGS_CHANGED; ref: TimeWindowRef & { coming?: ChangeComing } }
  | { template: typeof STAFF_OWNER_ENDED; ref: OwnerEndedRef }
  | { template: typeof STAFF_PAYMENT_CHECKS; ref: PaymentChecksRef }
);

/**
 * What to store when an email is queued again under its key, or `null` to leave the row alone:
 * it was sent, or the retry job still has it. Sent again: an email that was not true at its turn
 * and is now (staff took "ready for pickup" off and set it again), and one the job gave up.
 */
export function queuedAgain(
  row: { status: string; external_id?: string | null; created_at: string | Date; data?: unknown },
  now: Date,
): SendMarks | null {
  const attempts = (row.data as SendMarks | null)?._attempts ?? 1;
  const cut = interrupted(row, now);
  const again =
    row.status === NotificationStatus.FAILURE
      ? cut !== "wait" &&
        cut !== "repeat" &&
        (attempts >= MAX_EMAIL_ATTEMPTS ||
          now.getTime() - new Date(row.created_at).getTime() >= EMAIL_RETRY_WINDOW_MS)
      : row.external_id === OUTDATED_ID;
  return again ? { _attempts: attempts + 1, _sending: null } : null;
}

/** What the `entry_id` of a staff email is the id of. */
const ENTRY_TYPE: Record<
  typeof STAFF_BUILDER_LEAD | typeof STAFF_CONTACT_MESSAGE | typeof STAFF_ALERTS_STOPPED,
  string
> = {
  "staff-builder-lead": "builder_lead",
  "staff-contact-message": "contact_ticket",
  "staff-order-alerts-stopped": "audit_entry",
};

/** Queues one email. Never throws: a failure is stored on the notification and retried later. */
export async function queueEmail(container: MedusaContainer, email: QueuedEmail) {
  const event = eventForQueuedTemplate(email.template);
  // A switched-off email channel sends nothing. The staff "new order" alert is not a template.
  const off = event ? await emailChannelOff(container, event) : false;
  if (off) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`[notifications] email ${event}: channel off, not sent`);
  } else {
    // Logged instead of the key, which holds the address of a staff email. A new row's id is in
    // Medusa's own message.
    let row = "";
    try {
      const notifications = container.resolve(Modules.NOTIFICATION) as NotificationRows;
      const [stored] = await notifications.listNotifications(
        // `idempotency_key` is a real column but missing from FilterableNotificationProps.
        { idempotency_key: email.idempotency_key } as Parameters<
          typeof notifications.listNotifications
        >[0],
        { take: 1 },
      );
      const again = stored && queuedAgain(stored, new Date());
      if (stored && again) {
        row = stored.id;
        // Medusa sends only a failed row again. Marked as being sent, so that the retry job does
        // not take it in these seconds.
        await notifications.updateNotifications({
          id: stored.id,
          status: NotificationStatus.FAILURE,
          data: { ...again, _sending: new Date().toISOString() },
        });
      }
      if (!stored || again) {
        await notifications.createNotifications({
          to: email.to,
          channel: "email",
          template: email.template,
          data: { ...email.ref, ...again },
          idempotency_key: email.idempotency_key,
          trigger_type: email.trigger,
          ...("order_id" in email.ref
            ? { resource_id: email.ref.order_id, resource_type: "order" }
            : "stock_alert_id" in email.ref
              ? { resource_id: email.ref.stock_alert_id, resource_type: "stock_alert" }
              : "price_alert_id" in email.ref
                ? { resource_id: email.ref.price_alert_id, resource_type: "price_alert" }
                : "entry_id" in email.ref
                  ? {
                      resource_id: email.ref.entry_id,
                      resource_type: ENTRY_TYPE[email.template as keyof typeof ENTRY_TYPE],
                    }
                  : "user_id" in email.ref
                    ? { resource_id: email.ref.user_id, resource_type: "user" }
                    : {}),
        });
      }
    } catch (err) {
      // Two runs queued the same email at once: the other one has it, and its SMS and push too.
      const { type, message } = err as MedusaError;
      if (type === MedusaError.Types.INVALID_DATA && /already exists/.test(message)) {
        container
          .resolve(ContainerRegistrationKeys.LOGGER)
          .info(`[email] ${email.template}: another run already has it`);
        return;
      }
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(
          `[email] ${[email.template, row].filter(Boolean).join(" ")} not sent yet, will retry: ${(err as Error).message}`,
        );
    }
  }
  if (!event) return;
  try {
    await sideChannels(container, email, event);
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[notifications] ${event} side channels skipped: ${(err as Error).name}`);
  }
}

/** SMS and push for a queued email. Off channels do nothing. No provider: a log line. */
async function sideChannels(
  container: MedusaContainer,
  email: QueuedEmail,
  event: NonNullable<ReturnType<typeof eventForQueuedTemplate>>,
) {
  if (email.template === "review-request") {
    // Required inside the call: review-request.ts imports this file.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { reviewRequestData } = require("./review-request") as typeof import("./review-request");
    const data = await reviewRequestData(container, email.ref);
    await dispatchSides(container, event, data.locale, varsForReviewRequest(data), null);
    return;
  }
  if ("order_id" in email.ref) {
    const data = await emailDataFor(container, email.ref, email.template);
    await dispatchSides(
      container,
      event,
      data.locale === "bn" ? "bn" : "en",
      varsForOrder(data),
      data.order.phone,
    );
    return;
  }
  if ("stock_alert_id" in email.ref) {
    // Required inside the call: back-in-stock.ts imports this file.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { backInStockData } = require("./back-in-stock") as typeof import("./back-in-stock");
    const data = await backInStockData(container, email.ref);
    await dispatchSides(
      container,
      event,
      data.locale === "bn" ? "bn" : "en",
      varsForBackInStock(data),
      await stockAlertPhone(container, email.ref.stock_alert_id),
    );
    return;
  }
  if (!("price_alert_id" in email.ref)) return; // staff emails follow no event
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { priceDropData } = require("./price-drop") as typeof import("./price-drop");
  const data = await priceDropData(container, email.ref);
  await dispatchSides(
    container,
    event,
    data.locale === "bn" ? "bn" : "en",
    varsForPriceDrop(data),
    null,
  );
}

async function stockAlertPhone(container: MedusaContainer, id: string): Promise<string | null> {
  if (!container.hasRegistration("demand")) return null;
  const demand = container.resolve<{
    listStockAlerts(
      filters: { id: string },
      config: { select: string[]; take: number },
    ): Promise<{ phone?: string | null }[]>;
  }>("demand");
  const [row] = await demand.listStockAlerts({ id }, { select: ["phone"], take: 1 });
  return row?.phone ?? null;
}

/**
 * The template data for a stored ref, built from the order now (provider, retry job). Throws for a
 * customer's email about an order without a number: it is tried again, and goes out if the number
 * has come by then.
 */
export async function emailDataFor(
  container: MedusaContainer,
  ref: Partial<EmailRef> | null | undefined,
  template: string,
): Promise<OrderEmailData> {
  if (!ref?.order_id) throw new Error("Email has no order_id");
  const locale = ref.locale === "bn" || ref.locale === "en" ? ref.locale : undefined;
  const data = await buildOrderEmailData(
    container,
    ref.order_id,
    locale,
    template.startsWith("staff-"),
  );
  if (!data) throw new Error(`Order ${ref.order_id} not found, or it has no number yet`);
  // Also a customer email that still waited when their data was erased: it never goes out.
  if (!data.order.email && !template.startsWith("staff-")) {
    throw new Error(`Order ${ref.order_id} has no email address`);
  }
  if (ref.version) return { ...data, edit: await orderEdit(container, ref.order_id, ref.version) };
  if (!ref.fulfillment_id) return data;
  const found = await readShipment(container, ref.fulfillment_id);
  if (!found) throw new Error("Shipment not found");
  const { courier, tracking_number, tracking_url, own_delivery } = found.shipment;
  // The shipped email is about the tracking number; a parcel status email can do without one, and
  // a parcel the shop's own people bring has none.
  if (!tracking_number && !own_delivery && template === "order-shipped") {
    throw new Error("Shipment has no tracking number");
  }
  return {
    ...data,
    ...(tracking_number && { shipment: { courier, tracking_number, tracking_url } }),
    ...(own_delivery && { own_delivery }),
    parcel: await parcelData(container, ref.order_id, ref.fulfillment_id),
  };
}

/** Whether any unit is not in a parcel yet. */
export const hasUnpacked = (items: PackLine[]) => items.some(isUnpacked);

/** Which of the order's parcels this is and the cash it collects, as its label says (`parcelCod`). */
async function parcelData(container: MedusaContainer, orderId: string, fulfillmentId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [...PARCEL_COD_FIELDS, "display_id"],
    filters: { id: orderId },
  });
  const [order] = await withCashAnswers(container, data as unknown as BookingOrder[]);
  const { n, count } = parcelOf(order, { id: fulfillmentId });
  const cod_amount = (await hasExchange(container, orderId))
    ? null
    : parcelCod(order, { id: fulfillmentId });
  return { n, count, cod_amount, partial: count === 1 && hasUnpacked(order.items ?? []) };
}
