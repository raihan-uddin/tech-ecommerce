import { WorkflowManager } from "@medusajs/framework/orchestration";
import { MedusaError } from "@medusajs/framework/utils";
import { cancelOrderWorkflowId } from "@medusajs/medusa/core-flows";
import { MONEY_NOT_REFUNDED, orderHoldsMoney } from "../../lib/payments/gateway-refunds";

// Medusa's cancel-order workflow refunds whatever is captured, by itself. No refund happens
// without staff approving it (owner, 24 Dec 2026), so the workflow stops while the order holds
// money, whoever started it: staff, the customer or the pickup hold job. Core offers no hook
// for that, so two of its steps are wrapped; if a Medusa update renames one, the server does
// not start.

type Handler = (args: { payload?: unknown }) => Promise<unknown>;

function wrapStep(workflow: string, step: string, wrap: (core: Handler) => Handler) {
  const handler = (
    WorkflowManager.getWorkflow(workflow)?.handlers_ as unknown as
      Map<string, { invoke?: Handler }> | undefined
  )?.get(step);
  if (!handler?.invoke) throw new Error(`Medusa's ${workflow} has no step ${step} to guard`);
  handler.invoke = wrap(handler.invoke);
}
async function refuseWithMoney({ payload }: { payload?: unknown }) {
  const orderId = (payload as { order_id?: unknown } | undefined)?.order_id;
  if (typeof orderId !== "string" || (await orderHoldsMoney(orderId))) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, MONEY_NOT_REFUNDED);
  }
}

// The workflow's own validation: after it has read the order, before every write.
wrapStep(cancelOrderWorkflowId, "cancel-validate-order", (core) => async (args) => {
  const result = await core(args);
  await refuseWithMoney(args);
  return result;
});

// Its refund step reads the captures again, so it would refund money that came in after the
// check above. Checked once more before it: the cancel stops, and the order stays open. Whatever
// Medusa has read as captured by now is seen here too.
wrapStep(
  "refund-captured-payments-workflow",
  "refund-payments-workflow-as-step",
  (core) => async (args) => {
    await refuseWithMoney(args);
    return core(args);
  },
);
