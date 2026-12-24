import { completeCartWorkflowId, reserveInventoryStepId } from "@medusajs/medusa/core-flows";
import { WorkflowManager } from "@medusajs/framework/orchestration";
import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { refuseShortOrder } from "../../lib/payments/short-order";

// A cart whose money is taken becomes an order also when the stock ran out meanwhile (issue 1820).
// Medusa's checkout refuses it when it reserves the stock, and has no hook there, so this wraps
// that one step: refused for stock, and `refuseShortOrder` has no objection, it reserves once more without the
// limit. The product's free stock is then below zero, so nobody else can buy the missing pieces.
// Staff hear of it from the order (`stock_short`, payment-matches-shipping.ts). The step's undo
// stays Medusa's own. If a Medusa upgrade moves or renames the step, boot throws.

const FILE = "apps/backend/src/workflows/hooks/reserve-paid-order.ts";

type StepArgs = { container: MedusaContainer; payload?: unknown };
type StepHandler = { invoke: (args: StepArgs) => Promise<unknown> };
type Item = Record<string, unknown>;
type Inventory = { createReservationItems: (items: Item[], ...rest: unknown[]) => unknown };

/** Medusa's step; `workflow` is the real registration unless a test passes a stand-in. */
export function reserveStep(
  workflow: unknown = WorkflowManager.getWorkflow(completeCartWorkflowId),
): StepHandler {
  const handlers = (workflow as { handlers_?: unknown } | undefined)?.handlers_;
  const step = handlers instanceof Map ? handlers.get(reserveInventoryStepId) : undefined;
  if (typeof step?.invoke !== "function") {
    throw new Error(
      `${FILE}: workflow "${completeCartWorkflowId}" has no step "${reserveInventoryStepId}" any more. ` +
        `A cart that is paid while its stock runs out would be refused.`,
    );
  }
  return step as StepHandler;
}

/** The container for the second try: the same, but reservations may go beyond the stock. */
function beyondStock(container: MedusaContainer): MedusaContainer {
  const inventory = container.resolve(Modules.INVENTORY) as unknown as Inventory;
  const service = {
    createReservationItems: (items: Item[], ...rest: unknown[]) =>
      inventory.createReservationItems(
        items.map((i) => ({ ...i, allow_backorder: true })),
        ...rest,
      ),
  };
  return new Proxy(container, {
    get: (target, key) =>
      key === "resolve"
        ? (name: string, ...rest: []) =>
            name === Modules.INVENTORY ? service : target.resolve(name, ...rest)
        : Reflect.get(target, key),
  });
}

const step = reserveStep();
const reserve = step.invoke;
step.invoke = async (args) => {
  try {
    return await reserve(args);
  } catch (err) {
    const cartId = (args.payload as { id?: string } | undefined)?.id;
    const short = (err as MedusaError).type === MedusaError.Types.NOT_ALLOWED;
    if (!short || !cartId) throw err;
    const refused = await refuseShortOrder(args.container, cartId);
    if (refused) throw refused;
    return reserve({ ...args, container: beyondStock(args.container) });
  }
};
