import { createHash } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { SHIPPING_MODULE } from "../modules/shipping";
import type { StaffEventStatus } from "../modules/shipping/models/shipment-event";
import type ShippingModuleService from "../modules/shipping/service";
import { recordAudit, type AuditActor } from "./audit/record";
import { inShop } from "./courier-api/booking";
import { parcelBooking } from "./couriers";
import { queueParcelStatusEmail } from "./email/delivery-status-emails";
import { fulfilmentType } from "./email/order-emails";
import { withOrderMetadataLock } from "./order-metadata";

/**
 * Events staff enter about a parcel (issue 483): a status with a branch, a note, or both. What the
 * parcel's status then is: lib/parcel-status.ts. The order's lock (`withOrderMetadataLock`, which
 * shipping and cancelling a parcel hold too) covers the checks, the insert and the audit entry.
 * The text of a note never goes into the audit log, which cannot be erased.
 */
export type EventInput = {
  /** Made once by the form when it opens. */
  key: string;
  status: StaffEventStatus | null;
  branch: string | null;
  note: string | null;
  note_public: boolean;
  /** Default: now. */
  happened_at?: string;
};

type Parcel = {
  id: string;
  created_at: string | Date;
  shipped_at?: unknown;
  delivered_at?: unknown;
  canceled_at?: unknown;
  metadata?: Record<string, unknown> | null;
};
type Order = {
  id: string;
  status: string;
  metadata?: Record<string, unknown> | null;
  fulfillments?: (Parcel | null)[];
  shipping_methods?: { shipping_option_id?: string | null }[];
};

const bad = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);
/** The route answers 409 with this message (Medusa's own handler would replace the text). */
const conflict = (message: string) => new MedusaError(MedusaError.Types.CONFLICT, message);

const shippingOf = (container: MedusaContainer) =>
  container.resolve<ShippingModuleService>(SHIPPING_MODULE);

/** The same form sent twice makes the same id, so it is one row. */
export const eventId = (fulfillmentId: string, key: string) =>
  `shev_${createHash("sha256").update(`${fulfillmentId}:${key}`).digest("hex")}`;

const SAME_WITHIN_MS = 10 * 60_000;
/** A staff computer's clock may run a little ahead. */
const CLOCK_MS = 2 * 60_000;
const place = (branch: string | null) => (branch ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export async function orderParcels(container: MedusaContainer, orderId: string): Promise<Order> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "id",
      "status",
      "metadata",
      "shipping_methods.shipping_option_id",
      "fulfillments.id",
      "fulfillments.created_at",
      "fulfillments.shipped_at",
      "fulfillments.delivered_at",
      "fulfillments.canceled_at",
      "fulfillments.metadata",
    ],
    filters: { id: orderId },
  });
  const order = data[0] as unknown as Order | undefined;
  if (!order) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
  return order;
}

/** The parcel must belong to the order in the path. */
async function readParcel(container: MedusaContainer, orderId: string, fulfillmentId: string) {
  const order = await orderParcels(container, orderId);
  const parcel = order.fulfillments?.find((f) => f?.id === fulfillmentId);
  if (!parcel) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Parcel not found");
  return { order, parcel };
}

/** Why this parcel takes no such event now, or null. */
export function refuseEvent(
  order: Pick<Order, "status">,
  f: Parcel,
  e: { status: StaffEventStatus | null; note_public: boolean },
): string | null {
  if (order.status === "canceled" || f.canceled_at) return "This parcel is cancelled.";
  const booking = parcelBooking(inShop(f));
  if (booking?.sandbox && (e.status || e.note_public)) {
    return "This is a test booking: only a note for staff can be added.";
  }
  if (!e.status) return null;
  if (f.delivered_at) return "This parcel is already delivered: only a note can be added.";
  if (booking) return "The courier reports the status of this parcel: only a note can be added.";
  if (!f.shipped_at) return "Mark the parcel as sent first. Until then only a note can be added.";
  return null;
}

/** Saves an event, once; `event` is the stored row. */
export async function addParcelEvent(
  container: MedusaContainer,
  ids: { orderId: string; fulfillmentId: string },
  input: EventInput,
  actor: AuditActor,
) {
  const shipping = shippingOf(container);
  const id = eventId(ids.fulfillmentId, input.key);
  /** The same form again: the stored row when nothing differs. */
  const already = async () => {
    const [e] = await shipping.listShipmentEvents({ id }, { withDeleted: true });
    if (!e) return null;
    const same =
      !e.deleted_at &&
      e.status === input.status &&
      e.branch === input.branch &&
      e.note === input.note &&
      e.note_public === input.note_public &&
      (!input.happened_at || +new Date(e.happened_at) === +new Date(input.happened_at));
    if (!same)
      throw conflict(
        "This form was already saved. Look at the parcel's updates above; if something is missing, enter it again.",
      );
    return { event: e, added: false };
  };

  const { event, added } = await withOrderMetadataLock(container, ids.orderId, async () => {
    const { order, parcel } = await readParcel(container, ids.orderId, ids.fulfillmentId);
    // Before the parcel's state: a repeat is fine also when it was delivered in between.
    const before = await already();
    if (before) return before;

    if ((await fulfilmentType(container, order)) === "pickup") {
      throw bad("This is a store pickup order: it has no parcel to follow.");
    }
    const refused = refuseEvent(order, parcel, input);
    if (refused) throw bad(refused);
    const happened_at = input.happened_at ? new Date(input.happened_at) : new Date();
    if (+happened_at > Date.now() + CLOCK_MS) throw bad("The time cannot be in the future.");
    if (+happened_at < +new Date(parcel.created_at)) {
      throw bad("The time cannot be before the parcel was packed.");
    }

    if (input.status) {
      // Two staff members with a form each. No database rule: two attempts on two days are true.
      const near = await shipping.listShipmentEvents(
        {
          fulfillment_id: parcel.id,
          status: input.status,
          happened_at: {
            $gte: new Date(+happened_at - SAME_WITHIN_MS),
            $lte: new Date(+happened_at + SAME_WITHIN_MS),
          },
        },
        { take: null },
      );
      if (near.some((e) => place(e.branch) === place(input.branch))) {
        throw conflict("This was already entered for about the same time.");
      }
    }

    const inserted = await shipping.insertEvent({
      id,
      fulfillment_id: parcel.id,
      status: input.status,
      branch: input.branch,
      note: input.note,
      note_public: input.note_public,
      happened_at,
      created_by: actor.user_id,
    });
    if (!inserted) return (await already())!; // the lock ran out and the same form was faster
    try {
      await recordAudit(container, {
        actor,
        action: "parcel.event_add",
        entity_type: "fulfillment",
        entity_id: parcel.id,
        after: {
          order_id: order.id,
          event_id: id,
          status: input.status,
          note_public: input.note_public,
        },
      });
    } catch (err) {
      await shipping.deleteShipmentEvents(id); // no audit entry, no event
      throw err;
    }
    return { event: await shipping.retrieveShipmentEvent(id), added: true };
  });

  // Once the lock is free. The event is saved: a problem with the email is not a failed save.
  if (added && input.status) {
    try {
      await queueParcelStatusEmail(container, ids.fulfillmentId, input.status, "parcel.event_add");
    } catch (err) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(`[parcel-events] email not queued: event=${id} error=${(err as Error).message}`);
    }
  }
  return event;
}

/** Withdraws an event, at any time: a wrong note must always be removable. Twice is once. */
export async function withdrawParcelEvent(
  container: MedusaContainer,
  ids: { orderId: string; fulfillmentId: string; eventId: string },
  actor: AuditActor,
) {
  const shipping = shippingOf(container);
  await withOrderMetadataLock(container, ids.orderId, async () => {
    const { order, parcel } = await readParcel(container, ids.orderId, ids.fulfillmentId);
    const [event] = await shipping.listShipmentEvents(
      { id: ids.eventId, fulfillment_id: parcel.id },
      { withDeleted: true },
    );
    if (!event) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Event not found");
    if (event.deleted_at) return;
    await shipping.softDeleteShipmentEvents([event.id]);
    try {
      await recordAudit(container, {
        actor,
        action: "parcel.event_withdraw",
        entity_type: "fulfillment",
        entity_id: parcel.id,
        before: {
          order_id: order.id,
          event_id: event.id,
          status: event.status,
          note_public: event.note_public,
        },
      });
    } catch (err) {
      await shipping.restoreShipmentEvents([event.id]);
      throw err;
    }
  });
}

/** What the customer may see of an event; built field by field, never the whole row. */
export type PublicEvent = {
  status: string | null;
  at: string;
  branch: string | null;
  note: string | null;
};

/** Fulfilment id → the events the customer sees, oldest first. */
export async function publicEventsOf(
  container: MedusaContainer,
  fulfillmentIds: string[],
): Promise<Map<string, PublicEvent[]>> {
  const out = new Map<string, PublicEvent[]>();
  if (!fulfillmentIds.length) return out;
  const rows = await shippingOf(container).listShipmentEvents(
    { fulfillment_id: fulfillmentIds },
    { order: { happened_at: "ASC", created_at: "ASC" }, take: null },
  );
  for (const e of rows) {
    const note = e.note_public ? e.note : null;
    if (!e.status && !note) continue; // an internal note: not even that there is one
    const list = out.get(e.fulfillment_id) ?? [];
    list.push({
      status: e.status,
      at: new Date(e.happened_at).toISOString(),
      branch: e.branch,
      note,
    });
    out.set(e.fulfillment_id, list);
  }
  return out;
}
