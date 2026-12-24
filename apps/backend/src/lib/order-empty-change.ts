import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import {
  cancelBeginOrderClaimWorkflow,
  cancelBeginOrderEditWorkflow,
  cancelBeginOrderExchangeWorkflow,
  cancelReturnReceiveWorkflow,
  cancelReturnRequestWorkflow,
} from "@medusajs/medusa/core-flows";
import type { AuditActor } from "./audit/record";
import { recordAudit } from "./audit/record";

/**
 * Ends the order's open change when it holds no action and no note (issue 2087), so that a change
 * nobody filled in cannot block the order. A change with any action stays as it is.
 * Medusa's admin pages could begin one that no page shows; with it open, Medusa refuses to pack,
 * refund or cancel. Ended with Medusa's own "cancel" for its kind, which changes no total, item
 * or payment, and audited as `order.empty_change_ended`.
 *
 * Call it under the order's lock (`withOrderMetadataLock` or `holdOrderLock`): the routes that add
 * to a change take the same lock, so a first action cannot be lost between the check and the end.
 */
export async function endEmptyChange(
  container: MedusaContainer,
  orderId: string,
  actor: AuditActor,
): Promise<boolean> {
  const [open] = await container
    .resolve(Modules.ORDER)
    .listOrderChanges(
      { order_id: orderId, status: ["pending", "requested"] },
      { relations: ["actions"], take: 1 },
    );
  // A note is work of a colleague too. Core's type leaves the column out.
  const note = (open as { internal_note?: string | null } | undefined)?.internal_note;
  if (!open || open.actions?.length || note) return false;

  switch (open.change_type as string) {
    case "edit":
      await cancelBeginOrderEditWorkflow(container).run({ input: { order_id: orderId } });
      break;
    case "return_request":
      await cancelReturnRequestWorkflow(container).run({ input: { return_id: open.return_id! } });
      break;
    case "return_receive":
      await cancelReturnReceiveWorkflow(container).run({ input: { return_id: open.return_id! } });
      break;
    case "claim":
      await cancelBeginOrderClaimWorkflow(container).run({ input: { claim_id: open.claim_id! } });
      break;
    case "exchange":
      await cancelBeginOrderExchangeWorkflow(container).run({
        input: { exchange_id: open.exchange_id! },
      });
      break;
    default:
      return false; // a transfer, or a kind we do not know: never ended here
  }
  await recordAudit(container, {
    actor,
    action: "order.empty_change_ended",
    entity_type: "order",
    entity_id: orderId,
    before: { change_id: open.id, change_type: open.change_type, begun_at: open.created_at },
    source: actor.user_id ? "medusa" : "system",
  });
  return true;
}
