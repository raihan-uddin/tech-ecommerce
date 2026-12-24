import { WorkflowManager } from "@medusajs/framework/orchestration";
import { MedusaError } from "@medusajs/framework/utils";
import { cancelOrderWorkflowId } from "@medusajs/medusa/core-flows";
import { MONEY_NOT_REFUNDED, orderHoldsMoney } from "../../lib/payments/gateway-refunds";

// Medusa's cancel-order workflow refunds whatever is captured, by itself. No refund happens
// without staff approving it (owner, 24 Dec 2026), so the workflow stops while the order holds
// money, whoever started it: staff, the customer or the pickup hold job. The check runs in the
// workflow's own validation step, after it has read the order and before its refund step and
// every other write. Core offers no hook there, so the step's handler is wrapped; if a Medusa
// update renames the step, the server does not start.

const STEP = "cancel-validate-order";

type Command = { invoke?: (args: { payload?: unknown }) => Promise<unknown> };
const step = (
  WorkflowManager.getWorkflow(cancelOrderWorkflowId)?.handlers_ as unknown as
    Map<string, Command> | undefined
)?.get(STEP);
const validate = step?.invoke;
if (!step || !validate) {
  throw new Error(`Medusa's ${cancelOrderWorkflowId} workflow has no step ${STEP} to guard`);
}

step.invoke = async (args) => {
  const result = await validate(args);
  const orderId = (args.payload as { order_id?: unknown } | undefined)?.order_id;
  if (typeof orderId !== "string" || (await orderHoldsMoney(orderId))) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, MONEY_NOT_REFUNDED);
  }
  return result;
};
