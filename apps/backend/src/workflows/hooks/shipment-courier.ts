import { createOrderShipmentWorkflow } from "@medusajs/medusa/core-flows";
import { Modules } from "@medusajs/framework/utils";
import { StepResponse } from "@medusajs/framework/workflows-sdk";
import { isOwnDelivery, OWN_DELIVERY } from "../../lib/couriers";
import { bookedCourier, codToSave } from "../../lib/courier-api/booking";

/**
 * Manual courier booking (#624): Medusa's shipment workflow drops `metadata`, so the admin sends
 * the courier name as `additional_data.courier` (validated in middlewares.ts) and this hook saves
 * it on the fulfilment's `metadata.courier`, which customers see on tracking. A parcel booked by API
 * keeps the courier it was booked with, whatever was typed: its number is only known there.
 * "Own delivery" (issue 483) is saved as its code, with the name of who carries it if given.
 *
 * The cash the parcel was sent out to collect is saved with it (`metadata.cod_amount`, #495), so
 * later labels and emails say the same whatever happens to the order's other parcels.
 */
export function courierName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name && name.length <= 60 ? name : null;
}

createOrderShipmentWorkflow.hooks.shipmentCreated(
  async ({ shipment, additional_data }, { container }) => {
    const cod_amount = await codToSave(container, shipment.id);
    const fulfillments = container.resolve(Modules.FULFILLMENT);
    const current = await fulfillments.retrieveFulfillment(shipment.id, {
      select: ["id", "metadata"],
    });
    const typed = courierName(additional_data?.courier);
    const courier = bookedCourier(current) ?? (isOwnDelivery(typed) ? OWN_DELIVERY : typed);
    const carried_by = courier === OWN_DELIVERY ? courierName(additional_data?.carried_by) : null;
    if (!courier && cod_amount === null) return new StepResponse(undefined, null);
    const previous = (current.metadata ?? null) as Record<string, unknown> | null;
    await fulfillments.updateFulfillment(shipment.id, {
      metadata: {
        ...(previous ?? {}),
        ...(courier && { courier }),
        ...(carried_by && { carried_by }),
        // With its amount known, an earlier booking attempt without an answer is settled too.
        ...(cod_amount !== null && { cod_amount }),
        ...(cod_amount !== null && previous?.courier_booking_pending
          ? { courier_booking_pending: null }
          : {}),
      },
    });
    return new StepResponse(undefined, { id: shipment.id, previous });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve(Modules.FULFILLMENT)
      // Medusa merges metadata: a key this hook added goes only when it is set to null.
      .updateFulfillment(undo.id, {
        metadata: { courier: null, carried_by: null, cod_amount: null, ...(undo.previous ?? {}) },
      });
  },
);
