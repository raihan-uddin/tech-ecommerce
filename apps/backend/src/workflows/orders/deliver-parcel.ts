import { Modules } from "@medusajs/framework/utils";
import { createStep, createWorkflow, StepResponse } from "@medusajs/framework/workflows-sdk";
import { markOrderFulfillmentAsDeliveredWorkflow } from "@medusajs/medusa/core-flows";
import { codAtDelivery } from "../../lib/courier-api/booking";

type Input = { orderId: string; fulfillmentId: string; no_notification?: boolean };

const saveParcelCashStep = createStep(
  "save-parcel-cash-at-delivery",
  async ({ orderId, fulfillmentId }: Input, { container }) => {
    const { cod_amount } = await codAtDelivery(container, orderId, fulfillmentId);
    if (cod_amount === undefined) return new StepResponse(undefined, null);
    const fulfillments = container.resolve(Modules.FULFILLMENT);
    const { metadata } = await fulfillments.retrieveFulfillment(fulfillmentId, {
      select: ["id", "metadata"],
    });
    // Medusa merges metadata: the parcel's other keys stay.
    await fulfillments.updateFulfillment(fulfillmentId, { metadata: { cod_amount } });
    return new StepResponse(undefined, {
      id: fulfillmentId,
      cod_amount: metadata?.cod_amount ?? null,
    });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve(Modules.FULFILLMENT)
      .updateFulfillment(undo.id, { metadata: { cod_amount: undo.cod_amount } });
  },
);

/**
 * Staff mark a parcel delivered. One that was never marked shipped gets its `cod_amount` here,
 * before the delivery (afterwards nobody can tell what it was to collect); a delivery that core
 * refuses takes it back. Call it under the order's metadata lock.
 */
export const deliverParcelWorkflow = createWorkflow("deliver-parcel", (input: Input) => {
  saveParcelCashStep(input);
  markOrderFulfillmentAsDeliveredWorkflow.runAsStep({ input });
});
