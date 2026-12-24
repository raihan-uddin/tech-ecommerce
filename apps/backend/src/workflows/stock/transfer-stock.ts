import { createHash } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import {
  actorEmail,
  maskSecrets,
  recordAuditInTransaction,
  type AuditActor,
} from "../../lib/audit/record";
import { withStockLock } from "../../lib/stock-lock";
import {
  inStockTransaction,
  lockLevels,
  setStocked,
  type StockTransaction,
} from "../../lib/stock-transaction";
import { stockChanged } from "./stock-changed";

// Stock transfer (issue 317, `stock.edit`): moves units of one product from one stock location
// to another. Both levels and the audit entry (both levels before and after) are one database
// transaction: all or nothing, also when the server stops in the middle (issue 2018). The entry's
// id comes from the transfer's own id, so sending the same transfer again moves nothing and gets
// the first one's result. The events follow the transaction, so the back-in-stock notices, the
// search index and the storefront do too.

export type TransferStockInput = {
  /** Made by the screen, one per transfer: a second try has the same one. */
  transfer_id: string;
  variant_id: string;
  from_location_id: string;
  to_location_id: string;
  quantity: number;
  note?: string | null | undefined;
  actor: AuditActor;
};

type Variant = {
  id: string;
  sku?: string | null;
  manage_inventory?: boolean | null;
  inventory_items?: {
    inventory_item_id: string;
    required_quantity?: number | null;
  }[];
};

const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

/**
 * The variant with its one inventory item. Refused for a product whose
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

type Transferred = {
  inventory_item_id: string;
  sku: string | null;
  from_stocked: number;
  to_stocked: number;
  note: string | null;
  /** An earlier try had moved the units; this one moved nothing. */
  repeated: boolean;
};

const ALREADY_DONE =
  "An earlier try of this transfer went through with other values. Nothing was moved now. Reload the page and check the stock before you transfer more.";

/** One id per staff member and transfer: nobody can take, or ask about, somebody else's. */
const entryId = ({ actor, transfer_id }: TransferStockInput) =>
  `audit_${createHash("sha256")
    .update(`stock.transfer:${actor.user_id ?? ""}:${transfer_id.toLowerCase()}`)
    .digest("hex")
    .slice(0, 32)}`;

/** What an earlier try of the same transfer did, or null. */
async function earlierTry(
  trx: StockTransaction,
  input: TransferStockInput,
): Promise<Transferred | null> {
  const { rows } = await trx.raw(`select entity_id, after from audit_entry where id = ?`, [
    entryId(input),
  ]);
  if (!rows[0]) return null;
  const did = rows[0].after as TransferStockInput & Transferred;
  const same =
    (["variant_id", "from_location_id", "to_location_id", "quantity"] as const).every(
      (key) => did[key] === input[key],
    ) && did.note === maskSecrets(input.note ?? null);
  if (!same) throw invalid(ALREADY_DONE);
  return { ...did, inventory_item_id: rows[0].entity_id as string, repeated: true };
}

/** Moves the units, once per `transfer_id`. Run under the stock lock (`transferStock`). */
const moveStep = createStep(
  "move-stock",
  async (input: TransferStockInput, { container }): Promise<StepResponse<Transferred>> => {
    const { from_location_id: from, to_location_id: to, quantity } = input;
    if (from === to) throw invalid("Pick two different locations.");
    const found = await container
      .resolve(Modules.STOCK_LOCATION)
      .listStockLocations({ id: [from, to] }, { select: ["id"] });
    if (found.length !== 2) throw invalid("Stock location not found.");
    const { variant, item } = await transferable(container, input.variant_id);
    const email = await actorEmail(container, input.actor.user_id);
    const { inventory_item_id } = item;
    const moved = await inStockTransaction(container, async (trx) => {
      const [source, target] = await lockLevels(trx, inventory_item_id, [from, to]);
      const done = await earlierTry(trx, input);
      if (done) return done;
      // Reserved units belong to orders: they stay where the order will be packed.
      const available = source!.stocked - source!.reserved;
      if (quantity > available) {
        throw invalid(
          `Only ${Math.max(0, available)} can be moved from this location (stocked minus reserved).`,
        );
      }
      const result: Transferred = {
        inventory_item_id,
        sku: variant.sku ?? null,
        from_stocked: source!.stocked - quantity,
        to_stocked: target!.stocked + quantity,
        note: input.note ?? null,
        repeated: false,
      };
      await setStocked(trx, source!, result.from_stocked);
      await setStocked(trx, target!, result.to_stocked);
      await recordAuditInTransaction(
        trx,
        {
          actor: input.actor,
          action: "stock.transfer",
          entity_type: "inventory_item",
          entity_id: inventory_item_id,
          before: { from_stocked: source!.stocked, to_stocked: target!.stocked },
          after: {
            from_stocked: result.from_stocked,
            to_stocked: result.to_stocked,
            quantity,
            from_location_id: from,
            to_location_id: to,
            variant_id: input.variant_id,
            sku: result.sku,
            note: result.note,
          },
        },
        email,
        entryId(input),
      );
      return result;
    });
    return new StepResponse(moved);
  },
);

export const transferStockWorkflow = createWorkflow(
  "transfer-stock",
  (input: TransferStockInput) => {
    const moved = moveStep(input);
    return new WorkflowResponse(
      transform({ input, moved }, ({ input, moved }) => ({
        variant_id: input.variant_id,
        inventory_item_id: moved.inventory_item_id,
        sku: moved.sku,
        quantity: input.quantity,
        from: { location_id: input.from_location_id, stocked_quantity: moved.from_stocked },
        to: { location_id: input.to_location_id, stocked_quantity: moved.to_stocked },
        note: moved.note,
        repeated: moved.repeated,
      })),
    );
  },
);

/**
 * Runs the transfer alone on its product, under the stock lock every stock write shares (issue
 * 1622, `withStockLock`): a manual edit, a stock count, a delivery received, a checkout or a
 * fulfilment of the same product waits, and the plan step reads both levels inside the lock.
 * One inventory item holds both locations' levels, so one key covers both writes. The key is
 * read from the database (never from the request). 409 "try again" when the product stays
 * locked: nothing is written.
 */
export async function transferStock(container: MedusaContainer, input: TransferStockInput) {
  // Unlocked, only to learn the lock key; everything is read again inside the lock.
  const { item } = await transferable(container, input.variant_id);
  const done = await withStockLock(container, [item.inventory_item_id], () =>
    transferStockWorkflow(container).run({ input }),
  );
  await stockChanged(container, {
    inventory_item_id: done.result.inventory_item_id,
    location_id: [input.from_location_id, input.to_location_id],
  });
  return done;
}
