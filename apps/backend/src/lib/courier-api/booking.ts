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
import { pathaoProvider } from "./pathao";
import {
  CourierError,
  FINAL_STATUSES,
  type CourierProvider,
  type CourierStatus,
  type Parcel,
  type ProviderFactory,
} from "./provider";
import { steadfastProvider } from "./steadfast";

/** Couriers with an API provider, by courier code (= integrations connector slug). */
export const COURIER_PROVIDERS: Record<string, ProviderFactory> = {
  pathao: pathaoProvider,
  steadfast: steadfastProvider,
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
};

/**
 * The provider for a courier, or null while it is switched off: unknown courier, keys not all
 * saved, or mode "off". Everything in this file does nothing for a courier that is off.
 */
export async function activeProvider(
  container: MedusaContainer,
  courier: string,
): Promise<CourierProvider | null> {
  const factory = Object.hasOwn(COURIER_PROVIDERS, courier) ? COURIER_PROVIDERS[courier]! : null;
  if (!factory) return null;
  const config = await container
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig(courier);
  return config && config.values.mode !== "off" ? factory(config.values) : null;
}

/** Codes of the couriers that can be booked by API right now. */
export async function activeCouriers(container: MedusaContainer): Promise<string[]> {
  const codes: string[] = [];
  for (const code of Object.keys(COURIER_PROVIDERS)) {
    if (await activeProvider(container, code)) codes.push(code);
  }
  return codes;
}

export type FulfilmentRow = {
  id: string;
  created_at: string | Date;
  shipped_at?: unknown;
  delivered_at?: unknown;
  canceled_at?: unknown;
  metadata?: Record<string, unknown> | null;
  items?: { line_item_id?: string | null; quantity: number; title?: string | null }[];
};
export type OrderRow = {
  id: string;
  display_id: number;
  shipping_address?: Record<string, string | null> | null;
  fulfillments?: FulfilmentRow[];
  payment_collections?: {
    payments?: {
      amount: unknown;
      provider_id?: string;
      captured_at?: unknown;
      canceled_at?: unknown;
      captures?: { amount: unknown }[] | null;
      refunds?: { amount: unknown }[] | null;
    }[];
  }[];
  /** Medusa's own sum: `pending_difference` is the order total less all money in and out. */
  summary?: { pending_difference?: unknown } | null;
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

/**
 * Where a fulfilment stands among the order's parcels and what its courier collects: `n` of
 * `count` (cancelled ones left out, oldest first), the reference the courier gets, and the Cash
 * on Delivery amount. Money not yet recorded goes on the first parcel booked; later parcels of
 * the same order collect nothing. The printed label takes its amount from `parcelCod` instead.
 */
export function parcelOf(order: OrderRow, f: { id: string }) {
  const parcels = (order.fulfillments ?? [])
    .filter((x) => !x.canceled_at)
    .sort((x, y) => +new Date(x.created_at) - +new Date(y.created_at));
  const n = parcels.findIndex((x) => x.id === f.id) + 1;
  const due = (order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .filter((p) => p.provider_id === COD_PROVIDER && !p.captured_at && !p.canceled_at)
    .reduce((sum, p) => sum + Number(p.amount), 0);
  const othersBooked = parcels.some((x) => x.id !== f.id && bookingOf(x));
  return {
    n,
    count: parcels.length,
    reference: n > 1 ? `${order.display_id}-${n}` : String(order.display_id),
    cod_amount: othersBooked ? 0 : Math.round(due),
  };
}

/**
 * The cash one parcel's courier must collect.
 * - `sure`: exactly `amount` (0 = nothing).
 * - `open`: `amount` is due and no parcel has left yet: the first one handed over collects it all.
 * - `unsure`: our records do not say. Never show or send a number, nor "no cash": staff check.
 */
export type ParcelCod = { state: "sure" | "open"; amount: number } | { state: "unsure" };

/** What `parcelCod` reads, for query.graph on "order". */
export const PARCEL_COD_FIELDS = [
  "id",
  "summary.*",
  "fulfillments.id",
  "fulfillments.created_at",
  "fulfillments.shipped_at",
  "fulfillments.delivered_at",
  "fulfillments.canceled_at",
  "fulfillments.metadata",
  "payment_collections.payments.amount",
  "payment_collections.payments.provider_id",
  "payment_collections.payments.captured_at",
  "payment_collections.payments.canceled_at",
  "payment_collections.payments.captures.amount",
  "payment_collections.payments.refunds.amount",
];

/**
 * The one rule for "what is still to be collected with this parcel" (read `PARCEL_COD_FIELDS`).
 *
 * Due is the Cash on Delivery money not recorded yet. It must agree with the order's own balance:
 * after an order edit or a return the two differ and nobody can tell from here what the customer
 * owes. Medusa writes a refund off (a credit line), so the balance does not show one: a refund
 * while cash is due, or of everything paid while a parcel still goes out, is not certain either. A parcel booked by API carries all of it if it was booked first; what a
 * parcel shipped by hand collects is typed on the courier's website and is not known here.
 */
export function parcelCod(
  order: Pick<OrderRow, "fulfillments" | "payment_collections" | "summary">,
  f: { id: string },
): ParcelCod {
  const unsure: ParcelCod = { state: "unsure" };
  const total = (rows?: { amount: unknown }[] | null) =>
    (rows ?? []).reduce((sum, r) => sum + Number(r.amount), 0);
  const live = (order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .filter((p) => !p.canceled_at);
  const refunded = live.reduce((sum, p) => sum + total(p.refunds), 0);
  const received = live.reduce(
    (sum, p) => sum + (p.captured_at ? Number(p.amount) : total(p.captures)),
    0,
  );
  const payments = live
    .filter((p) => !p.captured_at)
    .map((p) => {
      const got = total(p.captures);
      return { cod: p.provider_id === COD_PROVIDER, open: Number(p.amount) - got, got };
    });
  const sum = (list: typeof payments) => Math.round(list.reduce((s, p) => s + p.open, 0));
  const due = sum(payments.filter((p) => p.cod));
  const balance = Math.round(Number(order.summary?.pending_difference ?? NaN));
  if (refunded > 0 && (due > 0 || refunded >= received)) return unsure;
  // Everything is paid (or overpaid) and no payment is open: nothing to collect.
  if (balance <= 0 && sum(payments) === 0) return { state: "sure", amount: 0 };
  if (balance !== sum(payments)) return unsure; // also when the balance was not read
  if (due <= 0) return { state: "sure", amount: 0 };

  const own = (order.fulfillments ?? []).find((x) => x.id === f.id);
  // A cancelled fulfilment counts only while a courier may still hold a parcel booked for it.
  const others = (order.fulfillments ?? []).filter(
    (x) => x.id !== f.id && (!x.canceled_at || bookingOf(x) || pendingOf(x)),
  );
  if (!own) return unsure;
  const all = [own, ...others];
  const status = (x: FulfilmentRow) => bookingOf(x)?.status;
  const comingBack = (x: FulfilmentRow) =>
    ["cancelled", "returning", "returned"].includes(status(x) ?? "");
  // An advance was recorded: a parcel already handed over may have been sent with the old amount.
  if (payments.some((p) => p.cod && p.got > 0) && all.some((x) => x.shipped_at || bookingOf(x))) {
    return unsure;
  }
  // Delivered but not recorded: the courier or the shop may have the cash already.
  const ownDue: ParcelCod =
    own.delivered_at || status(own) === "delivered" ? unsure : { state: "sure", amount: due };
  if (!others.length) return ownDue;
  if (all.some(comingBack) || others.some((x) => x.canceled_at || pendingOf(x))) return unsure;
  const [carrier] = all
    .filter((x) => bookingOf(x))
    .sort((x, y) => +new Date(bookingOf(x)!.booked_at) - +new Date(bookingOf(y)!.booked_at));
  if (carrier) return carrier.id === own.id ? ownDue : { state: "sure", amount: 0 };
  return all.some((x) => x.shipped_at) ? unsure : { state: "open", amount: due };
}

/** The parcel for one fulfilment, from the order's delivery address. */
export function parcelFor(order: OrderRow, f: FulfilmentRow): Parcel {
  const a = order.shipping_address ?? {};
  const phone = normalizeBdMobile(a.phone ?? "");
  if (!phone) {
    throw invalid("The delivery address has no valid mobile number. Book this parcel by hand.");
  }
  const { reference, cod_amount } = parcelOf(order, f);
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
 * failure there reuses it and never books the parcel twice. Call it under a lock per fulfilment.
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
  },
): Promise<CourierBooking> {
  const provider = await activeProvider(container, input.courier);
  if (!provider) {
    throw invalid("This courier is not set up for booking from here. Book by hand.");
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
    const parcel = parcelFor(order, f);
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
      // A clear "no" booked nothing, so the marker goes; anything else keeps it.
      if (!(err instanceof CourierError)) throw err;
      if (err.refused) {
        await fulfillments.updateFulfillment(f.id, { metadata });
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
    };
    await fulfillments.updateFulfillment(f.id, {
      metadata: { ...metadata, courier_booking: booking },
    });
  }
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
      labels: [{ tracking_number: booking.tracking_number, tracking_url: "", label_url: "" }],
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
      const { status, raw_status } = await provider.track(booking.consignment_id);
      const next = status ?? booking.status;
      if (next === booking.status && raw_status === booking.raw_status) continue;
      if (next === "delivered" && f.order?.id) {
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
      const current = await container
        .resolve(Modules.FULFILLMENT)
        .retrieveFulfillment(f.id, { select: ["id", "metadata"] });
      await container.resolve(Modules.FULFILLMENT).updateFulfillment(f.id, {
        metadata: {
          ...(current.metadata ?? {}),
          courier_booking: {
            ...booking,
            status: next,
            raw_status,
            status_at: new Date().toISOString(),
          },
        },
      });
      changed++;
    } catch (err) {
      logger.warn(
        `[courier] status check failed: courier=${booking.courier} fulfillment=${f.id} ` +
          `error=${(err as Error).message}`,
      );
    }
  }
  return changed;
}
