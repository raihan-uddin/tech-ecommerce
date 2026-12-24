import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { REORDER_POINT_MODULE } from "../../modules/reorder-point";
import type ReorderPointModuleService from "../../modules/reorder-point/service";

// Reorder points (issue 316, `stock.edit`): set or clear the point of one variant, over all
// locations (`location_id` null) or at one location. Audited as `reorder_point.set` / `.clear`
// with the quantity before and after (fail-closed: the audit step is after the write, so a
// failed audit undoes it). Nothing a shopper sees depends on a point, so no re-index follows.

export type SetReorderPointInput = {
  variant_id: string;
  location_id: string | null;
  /** null clears the point. */
  quantity: number | null;
  actor: AuditActor;
};

const points = (c: MedusaContainer) => c.resolve<ReorderPointModuleService>(REORDER_POINT_MODULE);

/** One variant's points are written one at a time: two saves at once must not both insert. */
export const withReorderPointLock = <T>(
  container: MedusaContainer,
  variantId: string,
  job: () => Promise<T>,
) => container.resolve(Modules.LOCKING).execute(`reorder-point:${variantId}`, job);

type Key = { variant_id: string; location_id: string | null };

/** Writes `quantity` for the key (null = no point). */
async function write(container: MedusaContainer, key: Key, quantity: number | null) {
  const [row] = await points(container).listReorderPoints(key, { take: 1 });
  if (quantity === null) {
    if (row) await points(container).deleteReorderPoints(row.id);
  } else if (row) {
    await points(container).updateReorderPoints({ id: row.id, quantity });
  } else {
    await points(container).createReorderPoints({ ...key, quantity });
  }
  return row?.quantity ?? null;
}

const setStep = createStep(
  "set-reorder-point",
  async ({ variant_id, location_id, quantity }: SetReorderPointInput, { container }) => {
    const [variant] = await container
      .resolve(Modules.PRODUCT)
      .listProductVariants({ id: variant_id }, { select: ["id", "manage_inventory"], take: 1 });
    if (!variant) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product variant not found");
    if (variant.manage_inventory === false) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "This product's stock is not tracked, so it cannot have a reorder point.",
      );
    }
    if (location_id !== null) {
      const [location] = await container
        .resolve(Modules.STOCK_LOCATION)
        .listStockLocations({ id: location_id }, { select: ["id"], take: 1 });
      if (!location) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Stock location not found.");
      }
    }
    const key = { variant_id, location_id };
    const before = await write(container, key, quantity);
    return new StepResponse({ before, after: quantity }, { key, before });
  },
  async (undo, { container }) => {
    if (undo) await write(container, undo.key, undo.before);
  },
);

export const setReorderPointWorkflow = createWorkflow(
  "set-reorder-point",
  (input: SetReorderPointInput) => {
    const change = setStep(input);
    when({ change }, ({ change }) => change.before !== change.after).then(() => {
      recordAuditStep(
        transform({ input, change }, ({ input, change }) => ({
          actor: input.actor,
          action: change.after === null ? "reorder_point.clear" : "reorder_point.set",
          entity_type: "reorder_point",
          entity_id: `${input.variant_id}:${input.location_id ?? "all"}`,
          before: { quantity: change.before },
          after: {
            quantity: change.after,
            variant_id: input.variant_id,
            location_id: input.location_id,
          },
        })),
      );
    });
    return new WorkflowResponse(
      transform({ input, change }, ({ input, change }) => ({
        variant_id: input.variant_id,
        location_id: input.location_id,
        quantity: change.after,
      })),
    );
  },
);
