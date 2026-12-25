import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { emitEventStep } from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { withStockLock } from "../../lib/stock-lock";

/** Stock held for an order line that does not exist. Holds staff made without a line stay. */
export const LOST_HOLD = `
  r.deleted_at is null and r.line_item_id is not null
  and not exists (select 1 from order_line_item li where li.id = r.line_item_id)`;

type Input = { id: string; inventory_item_id: string; actor: AuditActor };

/** Read again under the product's stock lock: only a hold whose order line does not exist. */
const releaseHoldStep = createStep(
  "release-lost-hold",
  async ({ id, inventory_item_id }: Input, { container }) => {
    const hold = await withStockLock(container, [inventory_item_id], async () => {
      const { rows } = await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
        `select r.location_id, r.quantity::text as quantity, r.line_item_id
           from reservation_item r where r.id = ? and ${LOST_HOLD}`,
        [id],
      );
      const [found] = rows as { location_id: string; quantity: string; line_item_id: string }[];
      if (found) await container.resolve(Modules.INVENTORY).softDeleteReservationItems([id]);
      return found ?? null;
    });
    return new StepResponse({ released: !!hold, hold }, hold && { id, inventory_item_id });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await withStockLock(container, [undo.inventory_item_id], () =>
      container.resolve(Modules.INVENTORY).restoreReservationItems([undo.id]),
    );
  },
);

/** Releases one such hold, with its audit entry (fail-closed: no entry, no change). */
export const releaseHoldWorkflow = createWorkflow("release-lost-hold", (input: Input) => {
  const result = releaseHoldStep(input);
  when(result, ({ released }) => released).then(() => {
    emitEventStep({
      eventName: "reservation-item.deleted",
      data: transform(input, ({ id }) => ({ id })),
    });
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "stock.hold_released",
        entity_type: "inventory_item",
        entity_id: input.inventory_item_id,
        before: { reservation_id: input.id, ...result.hold },
        source: "system" as const,
      })),
    );
  });
  return new WorkflowResponse(result);
});
