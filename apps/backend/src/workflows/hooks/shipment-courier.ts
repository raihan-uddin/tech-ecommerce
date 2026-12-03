import { createOrderShipmentWorkflow } from "@medusajs/medusa/core-flows";
import { Modules } from "@medusajs/framework/utils";
import { StepResponse } from "@medusajs/framework/workflows-sdk";

/**
 * Manual courier booking (#624): Medusa's shipment workflow drops `metadata`, so the admin sends
 * the courier name as `additional_data.courier` (validated in middlewares.ts) and this hook saves
 * it on the fulfilment's `metadata.courier`, which customers see on tracking.
 */
export function courierName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name && name.length <= 60 ? name : null;
}

createOrderShipmentWorkflow.hooks.shipmentCreated(
  async ({ shipment, additional_data }, { container }) => {
    const courier = courierName(additional_data?.courier);
    if (!courier) return new StepResponse(undefined, null);
    const fulfillments = container.resolve(Modules.FULFILLMENT);
    const current = await fulfillments.retrieveFulfillment(shipment.id, {
      select: ["id", "metadata"],
    });
    const previous = (current.metadata ?? null) as Record<string, unknown> | null;
    await fulfillments.updateFulfillment(shipment.id, {
      metadata: { ...(previous ?? {}), courier },
    });
    return new StepResponse(undefined, { id: shipment.id, previous });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve(Modules.FULFILLMENT)
      .updateFulfillment(undo.id, { metadata: undo.previous ?? {} });
  },
);
