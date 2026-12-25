import { Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { cancelOrderReturnStep } from "@medusajs/medusa/core-flows";
import type { AuditActor } from "../../lib/audit/record";
import { appendStaffNoteStep } from "./append-staff-note";

type Input = {
  order_id: string;
  return_id: string;
  unused_parcels: string[];
  metadata: Record<string, unknown>;
  note: string;
  actor: AuditActor;
};

/** Not undone: nobody uses such a label once staff said that nothing comes. */
const cancelUnusedParcelsStep = createStep(
  "cancel-unused-return-parcels",
  async (ids: string[], { container }) => {
    const fulfillment = container.resolve(Modules.FULFILLMENT);
    for (const id of ids) await fulfillment.cancelFulfillment(id);
    return new StepResponse(undefined);
  },
);

/**
 * Closes the return of an exchange or claim (issue 2003; checks in lib/replacement-return.ts).
 * Medusa's `cancelReturnWorkflow` refuses while its parcel is marked as sent, the usual state of a
 * lost one, so this runs its step itself, last: nothing after it can fail. No stock is touched.
 */
export const closeReplacementReturnWorkflow = createWorkflow(
  "close-replacement-return",
  (input: Input) => {
    cancelUnusedParcelsStep(input.unused_parcels);
    when({ input }, ({ input }) => !!input.note).then(() => {
      appendStaffNoteStep(
        transform({ input }, ({ input }) => ({
          order_id: input.order_id,
          text: input.note,
          actor: input.actor,
        })),
      );
    });
    cancelOrderReturnStep(
      transform({ input }, ({ input }) => ({
        order_id: input.order_id,
        return_id: input.return_id,
        metadata: input.metadata,
        ...(input.actor.user_id && { created_by: input.actor.user_id }),
      })),
    );
    return new WorkflowResponse(input.return_id);
  },
);
