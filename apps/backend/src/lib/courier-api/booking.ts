import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createOrderShipmentWorkflow,
  markOrderFulfillmentAsDeliveredWorkflow,
} from "@medusajs/medusa/core-flows";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { recordAudit, recordAuditWithRetry, type AuditActor } from "../audit/record";
import { normalizeBdMobile } from "../bd-mobile";
import { COURIERS } from "../couriers";
import { COD_PROVIDER } from "../seed-store";
import { ecourierProvider } from "./ecourier";
import { pathaoProvider, pathaoWebhook } from "./pathao";
import {
  COURIER_ACTIONS,
  CourierError,
  FINAL_STATUSES,
  type CourierAction,
  type CourierProvider,
  type CourierStatus,
  type CourierWebhook,
  type Parcel,
  type ProviderFactory,
} from "./provider";
import { redxProvider, redxWebhook } from "./redx";
import { steadfastProvider } from "./steadfast";

/** Couriers with an API provider, by courier code (= integrations connector slug). */
export const COURIER_PROVIDERS: Record<string, ProviderFactory> = {
  pathao: pathaoProvider,
  steadfast: steadfastProvider,
  redx: redxProvider,
  ecourier: ecourierProvider,
};

/** Status callbacks, for the couriers whose API document has one (POST /hooks/couriers/:code). */
export const COURIER_WEBHOOKS: Record<string, CourierWebhook> = {
  pathao: pathaoWebhook,
  redx: redxWebhook,
};

/**
 * What we know about a parcel booked by API, on `fulfillment.metadata.courier_booking`. Staff
 * only: the store routes drop every metadata key that is not on their allowlist.
 */
export type CourierBooking = {
  courier: string;
  consignment_id: string;
  tracking_number: string;
  status: CourierStatus;
  raw_status: string | null;
  booked_at: string;
  status_at: string;
  /** Booked on the courier's test server: no parcel exists, and the customer is told nothing. */
  sandbox?: true;
};

/**
 * The provider for a courier, or null while it is switched off: unknown courier, keys not all
 * saved, or mode "off". Everything in this file does nothing for a courier that is off.
 */
export async function activeProvider(
  container: MedusaContainer,
  courier: string,
): Promise<(CourierProvider & { sandbox: boolean }) | null> {
  const factory = Object.hasOwn(COURIER_PROVIDERS, courier) ? COURIER_PROVIDERS[courier]! : null;
  if (!factory) return null;
  const config = await container
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig(courier);
  return config && config.values.mode !== "off"
    ? { ...factory(config.values), sandbox: config.values.mode === "sandbox" }
    : null;
}

/** Codes of the couriers that can be booked by API right now. */
export async function activeCouriers(container: MedusaContainer): Promise<string[]> {
  return Object.keys(await courierActions(container));
}

/** The couriers switched on right now, each with the optional calls its API has. */
export async function courierActions(
  container: MedusaContainer,
): Promise<Record<string, CourierAction[]>> {
  const info = await courierInfo(container);
  return Object.fromEntries(Object.entries(info).map(([code, i]) => [code, i.actions]));
}

/**
 * The same, with what each courier needs from staff for every parcel (`destination`), and
 * `sandbox` for a courier whose bookings go to its test server.
 */
export async function courierInfo(
  container: MedusaContainer,
): Promise<
  Record<string, { actions: CourierAction[]; destination?: readonly string[]; sandbox?: true }>
> {
  const info: Awaited<ReturnType<typeof courierInfo>> = {};
  for (const code of Object.keys(COURIER_PROVIDERS)) {
    const provider = await activeProvider(container, code);
    if (!provider) continue;
    info[code] = {
      actions: COURIER_ACTIONS.filter((a) => typeof provider[a] === "function"),
      ...(provider.destination && { destination: provider.destination }),
      ...(provider.sandbox && { sandbox: true }),
    };
  }
  return info;
}

export type FulfilmentRow = {
  id: string;
  created_at: string | Date;
  shipped_at?: unknown;
  canceled_at?: unknown;
  metadata?: Record<string, unknown> | null;
  items?: { line_item_id?: string | null; quantity: number; title?: string | null }[];
};
export type OrderRow = {
  id: string;
  display_id: number;
  shipping_address?: Record<string, string | null> | null;
  fulfillments?: FulfilmentRow[];
  items?: { id: string; unit_price: unknown }[];
  payment_collections?: {
    payments?: {
      amount: unknown;
      provider_id?: string;
      captured_at?: unknown;
      canceled_at?: unknown;
    }[];
  }[];
};

const ORDER_FIELDS = [
  "id",
  "display_id",
  "shipping_address.*",
  "fulfillments.id",
  "fulfillments.created_at",
  "fulfillments.shipped_at",
  "fulfillments.canceled_at",
  "fulfillments.metadata",
  "fulfillments.items.line_item_id",
  "fulfillments.items.quantity",
  "fulfillments.items.title",
  "payment_collections.payments.amount",
  "payment_collections.payments.provider_id",
  "payment_collections.payments.captured_at",
  "payment_collections.payments.canceled_at",
  "items.id",
  "items.unit_price",
];

const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

export function bookingOf(f: { metadata?: Record<string, unknown> | null }): CourierBooking | null {
  const b = f.metadata?.courier_booking as CourierBooking | undefined;
  return b && typeof b === "object" && typeof b.consignment_id === "string" ? b : null;
}

/**
 * A booking attempt whose outcome is unknown (`fulfillment.metadata.courier_booking_pending`):
 * written before the courier is called, removed when it books or clearly refuses. While it is
 * there the parcel may exist on the courier's side, so booking again needs staff to check first.
 */
export type PendingBooking = { courier: string; reference: string; at: string };

export function pendingOf(f: { metadata?: Record<string, unknown> | null }): PendingBooking | null {
  const p = f.metadata?.courier_booking_pending as PendingBooking | undefined;
  return p && typeof p === "object" && typeof p.reference === "string" ? p : null;
}

/** How long a booking or cancel waits for another one of the same order (a courier may be slow). */
const ORDER_LOCK_WAIT_S = 60;

/**
 * Every booking and cancel runs in here. The order's lock comes first (which parcel collects the
 * Cash on Delivery money depends on the order's other parcels), then the parcel's own, then in
 * `cancelBooking` the status lock. Always in that order, so they cannot deadlock.
 */
export function withBookingLock<T>(
  container: MedusaContainer,
  ids: { orderId: string; fulfillmentId: string },
  job: () => Promise<T>,
): Promise<T> {
  const locking = container.resolve(Modules.LOCKING);
  const wait = { timeout: ORDER_LOCK_WAIT_S };
  return locking.execute(
    `courier-order:${ids.orderId}`,
    () => locking.execute(`courier-booking:${ids.fulfillmentId}`, job, wait),
    wait,
  );
}

/** Shown in Bangla too: admin/lib/sdk.ts has the same sentence as a key. */
export const COD_UNSURE =
  "Another parcel of this order was cancelled, returned, booked in test mode or got no clear answer, so the Cash on Delivery amount for this one is not certain. Book this parcel by hand with the right amount to collect.";

/**
 * Where a fulfilment stands among the order's parcels and what its courier collects: `n` of
 * `count` (cancelled ones left out, oldest first), the reference the courier gets, and the Cash
 * on Delivery amount. Money not yet recorded (`due`) goes on the first parcel booked; later
 * parcels of the same order collect nothing. The booking and the printed label (issue 495) both
 * read this.
 */
export function parcelOf(order: OrderRow, f: { id: string }) {
  const parcels = (order.fulfillments ?? [])
    .filter((x) => !x.canceled_at)
    .sort((x, y) => +new Date(x.created_at) - +new Date(y.created_at));
  const n = parcels.findIndex((x) => x.id === f.id) + 1;
  const due = Math.round(
    (order.payment_collections ?? [])
      .flatMap((c) => c.payments ?? [])
      .filter((p) => p.provider_id === COD_PROVIDER && !p.captured_at && !p.canceled_at)
      .reduce((sum, p) => sum + Number(p.amount), 0),
  );
  const othersBooked = parcels.some((x) => x.id !== f.id && bookingOf(x));
  return {
    n,
    count: parcels.length,
    reference: n > 1 ? `${order.display_id}-${n}` : String(order.display_id),
    due,
    cod_amount: othersBooked ? 0 : due,
  };
}

/**
 * Whether another parcel of the order leaves it open which one collects the cash: it got no
 * clear answer, is cancelled or coming back, or was booked in the other mode. Cancelled
 * fulfilments count too: the courier may still hold a parcel booked for one.
 */
function codUnsure(order: OrderRow, f: { id: string }, sandbox: boolean): boolean {
  return (order.fulfillments ?? []).some((x) => {
    if (x.id === f.id) return false;
    const b = bookingOf(x);
    return (
      !!pendingOf(x) ||
      (!!b &&
        (!!x.canceled_at ||
          ["cancelled", "returning", "returned"].includes(b.status) ||
          !!b.sandbox !== sandbox))
    );
  });
}

/**
 * The parcel for one fulfilment, from the order's delivery address. Refused while cash is due and
 * it is not certain which parcel collects it: a wrong amount would be collected twice or not at all.
 */
export function parcelFor(order: OrderRow, f: FulfilmentRow, sandbox = false): Parcel {
  const a = order.shipping_address ?? {};
  const phone = normalizeBdMobile(a.phone ?? "");
  if (!phone) {
    throw invalid("The delivery address has no valid mobile number. Book this parcel by hand.");
  }
  const { reference, due, cod_amount } = parcelOf(order, f);
  if (due > 0 && codUnsure(order, f, sandbox)) throw invalid(COD_UNSURE);
  const items = f.items ?? [];
  return {
    reference,
    recipient_name: [a.first_name, a.last_name].filter(Boolean).join(" ").trim(),
    recipient_phone: phone,
    recipient_address: [a.address_1, a.address_2, a.city, a.province, a.postal_code]
      .filter(Boolean)
      .join(", "),
    cod_amount,
    item_quantity: items.reduce((sum, i) => sum + Number(i.quantity), 0) || 1,
    item_description: items.map((i) => `${i.quantity} × ${i.title ?? "item"}`).join(", "),
  };
}

/**
 * Books one packed fulfilment with a courier and marks it shipped with the courier's tracking
 * number: the same result as the manual form (#624), so the shipped email and tracking follow.
 * The booking is saved on the fulfilment before the shipment step, so a second click after a
 * failure there reuses it and never books the parcel twice. Call it inside `withBookingLock`.
 */
export async function bookFulfilment(
  container: MedusaContainer,
  input: {
    orderId: string;
    fulfillmentId: string;
    courier: string;
    actor: AuditActor;
    /** Staff looked on the courier portal after an attempt without an answer: book again. */
    checked?: boolean;
    /** Where the parcel goes, in the courier's own names, for a courier that asks for it. */
    destination?: Record<string, string>;
  },
): Promise<CourierBooking> {
  const provider = await activeProvider(container, input.courier);
  if (!provider) {
    throw invalid("This courier is not set up for booking from here. Book by hand.");
  }
  const missing = (provider.destination ?? []).filter((k) => !input.destination?.[k]?.trim());
  if (missing.length) {
    throw invalid(`This courier needs the parcel's ${missing.join(", ")} in its own names.`);
  }
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ORDER_FIELDS,
    filters: { id: input.orderId },
  });
  const order = data[0] as unknown as OrderRow | undefined;
  const f = order?.fulfillments?.find((x) => x.id === input.fulfillmentId);
  if (!order || !f) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Fulfilment not found");
  if (f.shipped_at || f.canceled_at) throw invalid("This parcel is already shipped or cancelled.");

  let booking = bookingOf(f);
  if (booking && booking.courier !== input.courier) {
    throw invalid(
      `This parcel is already booked (${booking.consignment_id}). Mark it shipped by hand with that tracking number, or cancel it on the courier's website first.`,
    );
  }
  if (!booking) {
    const fulfillments = container.resolve(Modules.FULFILLMENT);
    // Medusa merges metadata on update, so the marker is cleared with null, not by leaving it out.
    const metadata = { ...(f.metadata ?? {}), courier_booking_pending: null };
    const pending = pendingOf(f);
    if (pending && !input.checked) {
      throw invalid(
        `An earlier booking got no clear answer. Check the courier portal for reference ${pending.reference} before booking again.`,
      );
    }
    const parcel = {
      ...parcelFor(order, f, provider.sandbox),
      declared_value: declaredValue(order, f),
      // Only what this courier asks for is sent to it.
      ...(provider.destination && {
        destination: Object.fromEntries(
          provider.destination.map((k) => [k, input.destination![k]!.trim()]),
        ),
      }),
    };
    if (pending) {
      await recordAudit(container, {
        actor: input.actor,
        action: "courier.book_again",
        entity_type: "fulfillment",
        entity_id: f.id,
        before: pending,
        after: { order_id: order.id, courier: input.courier, reference: parcel.reference },
      });
    }
    // Written before the courier is called: if its answer is lost, the next attempt stops above.
    const marker: PendingBooking = {
      courier: input.courier,
      reference: parcel.reference,
      at: new Date().toISOString(),
    };
    await fulfillments.updateFulfillment(f.id, {
      metadata: { ...metadata, courier_booking_pending: marker },
    });
    let booked;
    try {
      booked = await provider.book(parcel);
    } catch (err) {
      // A clear "no" booked nothing, so the marker goes; anything else keeps it. It says nothing
      // about an earlier attempt without an answer, so that attempt's marker is put back.
      if (!(err instanceof CourierError)) throw err;
      if (err.refused) {
        await fulfillments.updateFulfillment(f.id, {
          metadata: { ...metadata, courier_booking_pending: pending },
        });
        throw err;
      }
      throw new CourierError(
        `${err.message} The parcel may still have been booked: check the courier portal for reference ${parcel.reference} before booking again.`,
      );
    }
    const now = new Date().toISOString();
    booking = {
      courier: input.courier,
      ...booked,
      status: "packed",
      booked_at: now,
      status_at: now,
      ...(provider.sandbox && { sandbox: true }),
    };
    await fulfillments.updateFulfillment(f.id, {
      metadata: { ...metadata, courier_booking: booking },
    });
  }
  // A test booking moves the order like a real one, but its number never goes on the shipment:
  // the customer gets no shipped email and no tracking number. Staff see it on the order page.
  const real = !booking.sandbox;
  // Names and the courier's ids only: no address, phone or keys.
  await recordAudit(container, {
    actor: input.actor,
    action: "courier.book",
    entity_type: "fulfillment",
    entity_id: f.id,
    after: {
      order_id: order.id,
      courier: booking.courier,
      consignment_id: booking.consignment_id,
      tracking_number: booking.tracking_number,
    },
  });
  await createOrderShipmentWorkflow(container).run({
    input: {
      order_id: order.id,
      fulfillment_id: f.id,
      items: (f.items ?? [])
        .filter((i) => !!i.line_item_id)
        .map((i) => ({ id: i.line_item_id!, quantity: Number(i.quantity) })),
      labels: real
        ? [{ tracking_number: booking.tracking_number, tracking_url: "", label_url: "" }]
        : [],
      no_notification: !real,
      additional_data: {
        courier: COURIERS.find((c) => c.code === booking.courier)?.name ?? booking.courier,
      },
    },
  });
  return booking;
}

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** Fulfilments read per query by the status job. Tests make it small. */
export const statusJob = { pageSize: 200 };

/**
 * Asks the couriers for the status of every parcel booked by API that is shipped and not yet
 * delivered (last 30 days), and saves a changed status on the fulfilment. "Delivered" marks the
 * fulfilment delivered, as staff would by hand. A parcel that fails is tried again on the next
 * run. Does nothing while no courier API is switched on. Returns how many statuses changed.
 */
export async function syncCourierStatuses(container: MedusaContainer): Promise<number> {
  const providers = new Map<string, CourierProvider>();
  for (const code of Object.keys(COURIER_PROVIDERS)) {
    const p = await activeProvider(container, code);
    if (p) providers.set(code, p);
  }
  if (!providers.size) return 0;

  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  // Every page is read before any parcel is updated (a delivered parcel leaves the result and
  // would shift the pages), and only parcels booked by API are kept: parcels shipped by hand
  // can never crowd them out, however many there are.
  type Row = FulfilmentRow & { order?: { id: string } | null };
  const since = new Date(Date.now() - WINDOW_MS);
  const booked: Row[] = [];
  for (let skip = 0; ; skip += statusJob.pageSize) {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "fulfillment",
      fields: ["id", "metadata", "order.id"],
      filters: { shipped_at: { $gte: since }, delivered_at: null, canceled_at: null },
      pagination: { skip, take: statusJob.pageSize, order: { shipped_at: "DESC", id: "ASC" } },
    });
    const page = data as unknown as Row[];
    booked.push(...page.filter((f) => bookingOf(f)));
    if (page.length < statusJob.pageSize) break;
  }
  let changed = 0;
  for (const f of booked) {
    const booking = bookingOf(f);
    const provider = booking && providers.get(booking.courier);
    if (!booking || !provider || FINAL_STATUSES.includes(booking.status)) continue;
    try {
      if (await refreshStatus(container, f.id, provider)) changed++;
    } catch (err) {
      logger.warn(
        `[courier] status check failed: courier=${booking.courier} fulfillment=${f.id} ` +
          `error=${(err as Error).message}`,
      );
    }
  }
  return changed;
}

/**
 * Asks the courier about one parcel booked by API and saves a changed status; "delivered" marks
 * the fulfilment delivered, as staff would by hand. True when something changed. The status job
 * and the courier's callback both come here, one at a time per parcel, and the parcel is read
 * again inside the lock, so the same news is never applied twice.
 */
export async function refreshStatus(
  container: MedusaContainer,
  fulfillmentId: string,
  provider: CourierProvider,
): Promise<boolean> {
  return container.resolve(Modules.LOCKING).execute(`courier-status:${fulfillmentId}`, async () => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "fulfillment",
      fields: ["id", "metadata", "delivered_at", "order.id"],
      filters: { id: fulfillmentId },
    });
    const f = data[0] as unknown as
      (FulfilmentRow & { delivered_at?: unknown; order?: { id: string } | null }) | undefined;
    const booking = f && bookingOf(f);
    if (!f || !booking || FINAL_STATUSES.includes(booking.status)) return false;

    const { status, raw_status } = await provider.track(booking.consignment_id);
    const next = status ?? booking.status;
    if (next === booking.status && raw_status === booking.raw_status) return false;
    if (next === "delivered" && f.order?.id && !f.delivered_at) {
      await markOrderFulfillmentAsDeliveredWorkflow(container).run({
        input: { orderId: f.order.id, fulfillmentId: f.id },
      });
      await recordAuditWithRetry(container, {
        actor: { user_id: null, role: null },
        action: "courier.delivered",
        entity_type: "fulfillment",
        entity_id: f.id,
        after: { order_id: f.order.id, courier: booking.courier, raw_status },
        source: "system",
      });
    }
    await container.resolve(Modules.FULFILLMENT).updateFulfillment(f.id, {
      metadata: {
        ...(f.metadata ?? {}),
        courier_booking: {
          ...booking,
          status: next,
          raw_status,
          status_at: new Date().toISOString(),
        },
      },
    });
    return true;
  });
}

/**
 * The parcel a courier's callback names: the fulfilment of that order (our reference is the
 * order number, "1042" or "1042-2") booked with this courier under that consignment. Both must
 * match, so a callback can only ever point at a parcel the store itself booked there.
 */
export async function bookedParcel(
  container: MedusaContainer,
  courier: string,
  parcel: { consignment_id: string; reference: string },
): Promise<string | null> {
  // The order number as text: that is how Medusa's generated Order type declares the filter
  // (Postgres compares it with the integer column).
  const displayId = /^(\d{1,9})(-\d{1,3})?$/.exec(parcel.reference)?.[1];
  if (!displayId || !Number(displayId)) return null;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["id", "fulfillments.id", "fulfillments.metadata"],
    filters: { display_id: displayId },
  });
  const order = data[0] as unknown as { fulfillments?: FulfilmentRow[] } | undefined;
  const found = (order?.fulfillments ?? []).find((f) => {
    const b = bookingOf(f);
    return (
      b?.courier === courier &&
      (b.consignment_id === parcel.consignment_id || b.tracking_number === parcel.consignment_id)
    );
  });
  return found?.id ?? null;
}

/** Shown in Bangla too: admin/lib/sdk.ts has the same sentence as a key. */
export const CANCEL_UNKNOWN =
  "The courier gave no clear answer. The parcel may or may not be cancelled: check it on the courier's website.";

/** How long a cancel waits for a status check of the same parcel (it may retry the courier). */
const STATUS_LOCK_WAIT_S = 60;

/**
 * Cancels a parcel booked by API on the courier's side, for the couriers whose API can. The
 * parcel's courier status becomes "cancelled" (final: the status job stops asking). The Medusa
 * shipment itself stays: staff decide what happens to the order. Call it inside `withBookingLock`.
 */
export async function cancelBooking(
  container: MedusaContainer,
  input: { orderId: string; fulfillmentId: string; reason: string; actor: AuditActor },
): Promise<CourierBooking> {
  // The status lock too (always after the locks of `withBookingLock`, so they cannot
  // deadlock): a status check that is under way finishes first, and none can start and write
  // an older status over "cancelled". The parcel is read inside the lock.
  return container.resolve(Modules.LOCKING).execute(
    `courier-status:${input.fulfillmentId}`,
    async () => {
      const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "order",
        fields: ["id", "fulfillments.id", "fulfillments.metadata"],
        filters: { id: input.orderId },
      });
      const order = data[0] as unknown as
        { id: string; fulfillments?: FulfilmentRow[] } | undefined;
      const f = order?.fulfillments?.find((x) => x.id === input.fulfillmentId);
      if (!order || !f) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Fulfilment not found");
      const booking = bookingOf(f);
      if (!booking)
        throw invalid("This parcel was not booked from here. Cancel it with the courier.");
      if (FINAL_STATUSES.includes(booking.status)) {
        throw invalid(`This parcel is already ${booking.status}.`);
      }
      const provider = await activeProvider(container, booking.courier);
      if (!provider?.cancel) {
        throw invalid("This courier cannot cancel a parcel from here. Cancel it on its website.");
      }
      try {
        await provider.cancel(booking.consignment_id, input.reason);
      } catch (err) {
        // Without a clear "no" (no answer, a 5xx) the courier may have cancelled it all the same.
        if (err instanceof CourierError && !err.refused) throw new CourierError(CANCEL_UNKNOWN);
        throw err;
      }
      const cancelled: CourierBooking = {
        ...booking,
        status: "cancelled",
        status_at: new Date().toISOString(),
      };
      await container.resolve(Modules.FULFILLMENT).updateFulfillment(f.id, {
        metadata: { ...(f.metadata ?? {}), courier_booking: cancelled },
      });
      // Ids only: the reason is staff's own text and stays out of the log.
      await recordAudit(container, {
        actor: input.actor,
        action: "courier.cancel",
        entity_type: "fulfillment",
        entity_id: f.id,
        before: { status: booking.status },
        after: {
          order_id: order.id,
          courier: booking.courier,
          consignment_id: booking.consignment_id,
        },
      });
      return cancelled;
    },
    { timeout: STATUS_LOCK_WAIT_S },
  );
}

export type BulkResult =
  | { fulfillment_id: string; ok: true; booking: CourierBooking }
  | { fulfillment_id: string; ok: false; message: string };

/**
 * Books several packed parcels with one courier, one after the other, each exactly as the single
 * booking does (same locks, same lost-answer guard), so one failure never stops or doubles the
 * others. The couriers' own bulk calls are not used: they do not say which parcel got which id.
 */
export async function bookMany(
  container: MedusaContainer,
  input: {
    courier: string;
    parcels: {
      order_id: string;
      fulfillment_id: string;
      destination?: Record<string, string>;
    }[];
    actor: AuditActor;
  },
): Promise<BulkResult[]> {
  const results: BulkResult[] = [];
  for (const p of input.parcels) {
    try {
      const ids = { orderId: p.order_id, fulfillmentId: p.fulfillment_id };
      const booking = await withBookingLock(container, ids, () =>
        bookFulfilment(container, {
          ...ids,
          courier: input.courier,
          actor: input.actor,
          destination: p.destination,
        }),
      );
      results.push({ fulfillment_id: p.fulfillment_id, ok: true, booking });
    } catch (err) {
      if (!(err instanceof CourierError) && !(err instanceof MedusaError)) throw err;
      results.push({ fulfillment_id: p.fulfillment_id, ok: false, message: err.message });
    }
  }
  return results;
}

/** What a parcel's items are worth at the order's prices, in whole taka. */
export function declaredValue(
  order: { items?: { id: string; unit_price: unknown }[] },
  f: { items?: { line_item_id?: string | null; quantity: number }[] },
): number {
  const price = new Map((order.items ?? []).map((i) => [i.id, Number(i.unit_price) || 0]));
  return Math.round(
    (f.items ?? []).reduce(
      (sum, i) => sum + (price.get(i.line_item_id ?? "") ?? 0) * Number(i.quantity),
      0,
    ),
  );
}
