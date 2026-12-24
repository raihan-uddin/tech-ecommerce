import { beginReturnOrderWorkflow, requestItemReturnWorkflow } from "@medusajs/medusa/core-flows";
import { createWorkflow, transform, WorkflowResponse } from "@medusajs/framework/workflows-sdk";
import { recordAuditStep } from "../../lib/audit/record";
import { shopperActor } from "../../lib/google-customer";

// Customer return request (issue 230). The route checks ownership, the return window and the
// quantities under the order's lock, then runs this: the first two steps of Medusa's own return,
// as the admin does (begin, add the items with the reason), and stops there. Confirming is for
// staff only: core's confirm lowers the order's total and, on a COD order not yet captured,
// cancels its payment and makes a new one (security review of PR 1680). The open return shows in
// the admin on the order as "Return initiated", to continue (filled in), confirm or cancel. Audited as the
// shopper with no IP or browser, and without the note's text.

type Input = {
  order_id: string;
  customer_id: string;
  /** Where the order shipped from; staff may change it before receiving. */
  location_id: string | null;
  reason_id: string;
  note: string | null;
  items: { id: string; quantity: number }[];
};

export const customerReturnRequestWorkflow = createWorkflow(
  "customer-return-request",
  (input: Input) => {
    const change = beginReturnOrderWorkflow.runAsStep({
      input: transform({ input }, ({ input }) => ({
        order_id: input.order_id,
        location_id: input.location_id ?? undefined,
        created_by: input.customer_id,
        metadata: { requested_by: "customer" },
      })),
    });
    const returnId = transform({ change }, ({ change }) => change.return_id as string);
    requestItemReturnWorkflow.runAsStep({
      input: transform({ input, returnId }, ({ input, returnId }) => ({
        return_id: returnId,
        items: input.items.map((i) => ({
          id: i.id,
          quantity: i.quantity,
          reason_id: input.reason_id,
          ...(input.note ? { internal_note: input.note } : {}),
        })),
      })),
    });
    recordAuditStep(
      transform({ input, returnId }, ({ input, returnId }) => ({
        actor: shopperActor(),
        action: "order.return_request",
        entity_type: "order",
        entity_id: input.order_id,
        after: {
          return_id: returnId,
          reason_id: input.reason_id,
          items: input.items,
          note_given: !!input.note,
        },
      })),
    );
    return new WorkflowResponse(returnId);
  },
);
