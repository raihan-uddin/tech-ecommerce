import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { batchInventoryItemLevelsWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";

// Stock transfer (issue 317, `stock.edit`): moves units of one product from one stock location
// to another in one step. Both levels are written by one run of Medusa's inventory workflow
// (so the back-in-stock notices, the search index and the storefront follow), then one audit
// entry holds both levels before and after. If either write or the audit entry fails, the
// workflow's compensation puts both levels back: both locations change, or neither.

export type TransferStockInput = {
  variant_id: string;
  from_location_id: string;
  to_location_id: string;
  quantity: number;
  note?: string | null | undefined;
  actor: AuditActor;
};

type Level = {
  id: string;
  location_id: string;
  stocked_quantity?: unknown;
  reserved_quantity?: unknown;
};
type Variant = {
  id: string;
  sku?: string | null;
  manage_inventory?: boolean | null;
  inventory_items?: {
    inventory_item_id: string;
    required_quantity?: number | null;
    inventory?: { location_levels?: Level[] | null } | null;
  }[];
};

const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

/**
 * The variant with its one inventory item and that item's levels. Refused for a product whose
 * stock is not tracked and for a kit or bundle (the units of its parts are moved in Inventory).
 */
async function transferable(container: MedusaContainer, variantId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: [
      "id",
      "sku",
      "manage_inventory",
      "inventory_items.inventory_item_id",
      "inventory_items.required_quantity",
      "inventory_items.inventory.location_levels.id",
      "inventory_items.inventory.location_levels.location_id",
      "inventory_items.inventory.location_levels.stocked_quantity",
      "inventory_items.inventory.location_levels.reserved_quantity",
    ],
    filters: { id: variantId },
  });
  const variant = (data as Variant[])[0];
  if (!variant) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product variant not found");
  const items = variant.inventory_items ?? [];
  if (variant.manage_inventory === false || !items.length) {
    throw invalid("This product's stock is not tracked, so it cannot be transferred.");
  }
  if (items.length !== 1 || (items[0]!.required_quantity ?? 1) !== 1) {
    throw invalid("This product is sold as a set: transfer the stock of its parts in Inventory.");
  }
  return { variant, item: items[0]! };
}

type Plan = {
  inventory_item_id: string;
  sku: string | null;
  from: { level_id: string; before: number; after: number };
  /** `level_id` null: the product has no level at the destination yet. */
  to: { level_id: string | null; before: number; after: number };
};

/** What the transfer will write. Reads only; run under the stock lock (`transferStock`). */
const planStep = createStep(
  "plan-stock-transfer",
  async (input: TransferStockInput, { container }) => {
    const { from_location_id: from, to_location_id: to, quantity } = input;
    if (from === to) throw invalid("Pick two different locations.");
    const found = await container
      .resolve(Modules.STOCK_LOCATION)
      .listStockLocations({ id: [from, to] }, { select: ["id"] });
    if (found.length !== 2) throw invalid("Stock location not found.");
    const { variant, item } = await transferable(container, input.variant_id);
    const levels = item.inventory?.location_levels ?? [];
    const source = levels.find((l) => l.location_id === from);
    const stocked = Number(source?.stocked_quantity ?? 0);
    const available = stocked - Number(source?.reserved_quantity ?? 0);
    // Reserved units belong to orders: they stay where the order will be packed.
    if (!source || quantity > available) {
      throw invalid(
        `Only ${Math.max(0, available)} can be moved from this location (stocked minus reserved).`,
      );
    }
    const target = levels.find((l) => l.location_id === to);
    const targetStocked = Number(target?.stocked_quantity ?? 0);
    const plan: Plan = {
      inventory_item_id: item.inventory_item_id,
      sku: variant.sku ?? null,
      from: { level_id: source.id, before: stocked, after: stocked - quantity },
      to: { level_id: target?.id ?? null, before: targetStocked, after: targetStocked + quantity },
    };
    return new StepResponse(plan);
  },
);

export const transferStockWorkflow = createWorkflow(
  "transfer-stock",
  (input: TransferStockInput) => {
    const plan = planStep(input);
    batchInventoryItemLevelsWorkflow.runAsStep({
      input: transform({ input, plan }, ({ input, plan }) => {
        const item = { inventory_item_id: plan.inventory_item_id };
        const target = {
          ...item,
          location_id: input.to_location_id,
          stocked_quantity: plan.to.after,
        };
        return {
          create: plan.to.level_id ? [] : [target],
          update: [
            {
              id: plan.from.level_id,
              ...item,
              location_id: input.from_location_id,
              stocked_quantity: plan.from.after,
            },
            ...(plan.to.level_id ? [{ id: plan.to.level_id, ...target }] : []),
          ],
          delete: [],
        };
      }),
    });
    recordAuditStep(
      transform({ input, plan }, ({ input, plan }) => ({
        actor: input.actor,
        action: "stock.transfer",
        entity_type: "inventory_item",
        entity_id: plan.inventory_item_id,
        before: { from_stocked: plan.from.before, to_stocked: plan.to.before },
        after: {
          from_stocked: plan.from.after,
          to_stocked: plan.to.after,
          quantity: input.quantity,
          from_location_id: input.from_location_id,
          to_location_id: input.to_location_id,
          variant_id: input.variant_id,
          sku: plan.sku,
          note: input.note ?? null,
        },
      })),
    );
    return new WorkflowResponse(
      transform({ input, plan }, ({ input, plan }) => ({
        variant_id: input.variant_id,
        inventory_item_id: plan.inventory_item_id,
        sku: plan.sku,
        quantity: input.quantity,
        from: { location_id: input.from_location_id, stocked_quantity: plan.from.after },
        to: { location_id: input.to_location_id, stocked_quantity: plan.to.after },
        note: input.note ?? null,
      })),
    );
  },
);

/** Seconds a transfer waits for another stock write of the same product before giving up. */
const WAIT_SECONDS = 3;

/**
 * Runs the transfer alone on its product: the lock key is the inventory item id, the key Medusa's
 * own stock writes take (reservations at checkout, fulfilments, returns), so the plan step reads
 * both levels inside the lock and nothing else moves them before the write. One item, so one
 * key; the shared helper of issue 1622 (`withStockLock`, sorted keys) can replace the two lines
 * that take the lock without any other change. 409 when the product stays locked.
 */
export async function transferStock(container: MedusaContainer, input: TransferStockInput) {
  // Unlocked, only to learn the lock key; everything is read again inside the lock.
  const { item } = await transferable(container, input.variant_id);
  let started = false;
  try {
    return await container.resolve(Modules.LOCKING).execute(
      item.inventory_item_id,
      () => {
        started = true;
        return transferStockWorkflow(container).run({ input });
      },
      { timeout: WAIT_SECONDS },
    );
  } catch (err) {
    if (started) throw err;
    throw new MedusaError(
      MedusaError.Types.CONFLICT,
      "Someone else is changing this stock right now. Try again in a moment.",
    );
  }
}
