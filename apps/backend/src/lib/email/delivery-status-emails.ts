import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { readShipment } from "../shipments";
import { buildOrderEmailData, queueEmail } from "./order-emails";

/**
 * Parcel status emails (issue 508): out for delivery, delivered and a failed delivery attempt.
 * One email per parcel and status: the idempotency key is the template and the parcel
 * (fulfilment) id, a unique column of the notification table, so a retried job, a repeated event
 * or a second worker never sends it twice. A store pickup gets none (it has "ready for pickup").
 */
const TEMPLATES = {
  out_for_delivery: "order-out-for-delivery",
  delivered: "order-delivered",
  failed_attempt: "order-delivery-failed",
} as const;

/** Staff ticked "out for delivery" on an order (`update-order-tracking` workflow). */
export const ORDER_OUT_FOR_DELIVERY = "order.out_for_delivery";

async function queue(
  container: MedusaContainer,
  template: (typeof TEMPLATES)[keyof typeof TEMPLATES],
  orderId: string,
  /** What the email is sent once for: the parcel, or the order when it has no single parcel. */
  key: string,
  /** The parcel whose courier and tracking number the email shows. */
  fulfillmentId: string | null,
  trigger: string,
) {
  const email = await buildOrderEmailData(container, orderId);
  if (!email || email.order.fulfilment === "pickup") return;
  await queueEmail(container, {
    to: email.order.email,
    template,
    ref: {
      order_id: orderId,
      locale: email.locale,
      ...(fulfillmentId && { fulfillment_id: fulfillmentId }),
    },
    idempotency_key: `${template}:${key}`,
    trigger,
  });
}

/**
 * A parcel reached `status` (a store status of COURIER_STATUSES): from the courier status job,
 * and from "mark as delivered". Statuses without an email do nothing.
 */
export async function queueParcelStatusEmail(
  container: MedusaContainer,
  fulfillmentId: string,
  status: string,
  trigger: string,
) {
  if (!Object.hasOwn(TEMPLATES, status)) return;
  const found = await readShipment(container, fulfillmentId);
  if (!found) return;
  await queue(
    container,
    TEMPLATES[status as keyof typeof TEMPLATES],
    found.orderId,
    fulfillmentId,
    found.shipment.tracking_number ? fulfillmentId : null,
    trigger,
  );
}

/**
 * Staff set the order's "out for delivery" milestone, which belongs to the order, not a parcel.
 * With exactly one parcel on its way it is that parcel's email, so the courier reporting the
 * same status later sends nothing more; otherwise it is sent once for the order.
 */
export async function queueOutForDeliveryEmail(
  container: MedusaContainer,
  orderId: string,
  trigger: string,
) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "fulfillments.id",
      "fulfillments.shipped_at",
      "fulfillments.delivered_at",
      "fulfillments.canceled_at",
      "fulfillments.labels.tracking_number",
    ],
    filters: { id: orderId },
  });
  type Parcel = {
    id: string;
    shipped_at?: unknown;
    delivered_at?: unknown;
    canceled_at?: unknown;
    labels?: { tracking_number?: string | null }[];
  };
  const order = data[0] as unknown as { fulfillments?: (Parcel | null)[] } | undefined;
  if (!order) return;
  const onTheWay = (order.fulfillments ?? []).filter(
    (f): f is Parcel => !!f?.shipped_at && !f.delivered_at && !f.canceled_at,
  );
  const parcel = onTheWay.length === 1 ? onTheWay[0]! : null;
  await queue(
    container,
    TEMPLATES.out_for_delivery,
    orderId,
    parcel?.id ?? orderId,
    parcel?.labels?.some((l) => l.tracking_number) ? parcel.id : null,
    trigger,
  );
}
