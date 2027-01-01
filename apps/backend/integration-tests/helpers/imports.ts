import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";

/** The runner waits for every workflow after a test: ends the product imports nobody started. */
export async function endWaitingImports(container: MedusaContainer) {
  const engine = container.resolve(Modules.WORKFLOW_ENGINE);
  const runs = await engine.listWorkflowExecutions({
    workflow_id: ["import-products", "import-products-as-chunks"],
    state: { $nin: ["done", "failed", "reverted"] },
  } as never);
  for (const run of runs) {
    await engine
      .setStepFailure({
        idempotencyKey: {
          action: "invoke",
          transactionId: run.transaction_id,
          stepId: "wait-confirmation-product-import",
          workflowId: run.workflow_id,
        },
        stepResponse: "never started",
        options: { throwOnError: false },
      } as never)
      .catch(() => {});
  }
}
