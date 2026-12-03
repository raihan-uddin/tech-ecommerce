import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { trackingTemplates } from "../../../../../lib/couriers";
import { fulfilmentType } from "../../../../../lib/email/order-emails";
import { FULFILLMENT_FIELDS, shipmentView } from "../../../../../lib/shipments";

export type TrackingStatus = "placed" | "ready_for_pickup" | "shipped" | "delivered" | "canceled";

type OrderRow = {
  id: string;
  display_id: number;
  customer_id: string | null;
  status: string;
  metadata: Record<string, unknown> | null;
  shipping_methods?: { shipping_option_id?: string | null }[];
  fulfillments?: (Parameters<typeof shipmentView>[0] & { canceled_at?: unknown })[];
};

/**
 * GET /store/orders/:id/tracking (#624, #341 launch part): status and courier tracking for the
 * signed-in customer's **own** order (anyone else gets 404, so order ids reveal nothing).
 * Status: canceled → delivered → shipped → ready_for_pickup → placed (first that applies).
 * `delivered_at` counts every fulfilment, shipped or not: a store pickup is never shipped, staff
 * mark it picked up (#796). `shipments` are only the fulfilments handed to a courier.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "id",
      "display_id",
      "customer_id",
      "status",
      "metadata",
      "shipping_methods.shipping_option_id",
      ...FULFILLMENT_FIELDS.map((f) => `fulfillments.${f}`),
    ],
    filters: { id: req.params.id },
  });
  const order = data[0] as unknown as OrderRow | undefined;
  if (!order || !order.customer_id || order.customer_id !== req.auth_context.actor_id) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
  }

  const templates = await trackingTemplates(req.scope);
  const views = (order.fulfillments ?? [])
    .filter((f) => !f.canceled_at)
    .map((f) => shipmentView(f, templates));
  const shipments = views.filter((s) => s.shipped_at);
  const delivered_at =
    views
      .map((s) => s.delivered_at)
      .filter((d): d is string => !!d)
      .sort()
      .at(-1) ?? null;
  const fulfilment = await fulfilmentType(req.scope, order);
  const status: TrackingStatus =
    order.status === "canceled"
      ? "canceled"
      : delivered_at
        ? "delivered"
        : shipments.length
          ? "shipped"
          : fulfilment === "pickup" && order.metadata?.pickup_ready
            ? "ready_for_pickup"
            : "placed";

  res.json({
    order: {
      id: order.id,
      display_id: order.display_id,
      status,
      fulfilment,
      delivered_at,
      shipments,
    },
  });
}
