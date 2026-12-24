import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { batchInventoryItemLevelsWorkflow } from "@medusajs/medusa/core-flows";
import { recordAudits, type AuditActor } from "../../lib/audit/record";
import type { CountChange } from "../../lib/stock-count";
import { StockBusyError, withStockLock } from "../../lib/stock-lock";

// Stock count upload (#318): the counted quantities are written through Medusa's inventory
// workflow (module events → search index and storefront follow), then one audit entry per
// changed level, all carrying the batch id. Fail-closed: if the audit cannot be written, the
// stock levels are put back. A big count runs the workflow once per part (`applyStockCount`).

type Input = { batch_id: string; changes: CountChange[]; actor: AuditActor };

const recordCountAuditStep = createStep(
  "record-stock-count-audit",
  async ({ batch_id, changes, actor }: Input, { container }) => {
    const entries = await recordAudits(
      container,
      actor,
      changes.map((c) => ({
        action: "stock.count",
        entity_type: "stock_count",
        entity_id: batch_id,
        before: { stocked_quantity: c.from },
        after: {
          stocked_quantity: c.to,
          sku: c.sku,
          location: c.location,
          inventory_item_id: c.inventory_item_id,
        },
      })),
    );
    return new StepResponse(entries.length);
  },
);

export const applyStockCountWorkflow = createWorkflow("apply-stock-count", (input: Input) => {
  const levels = transform(input, ({ changes }) => {
    const level = (c: CountChange) => ({
      inventory_item_id: c.inventory_item_id,
      location_id: c.location_id,
      stocked_quantity: c.to,
    });
    return {
      create: changes.filter((c) => !c.level_id).map(level),
      update: changes.filter((c) => c.level_id).map((c) => ({ id: c.level_id!, ...level(c) })),
      delete: [],
    };
  });
  batchInventoryItemLevelsWorkflow.runAsStep({ input: levels });
  const audited = recordCountAuditStep(input);
  return new WorkflowResponse(audited);
});

/** Changes written under one hold of the stock lock (numbers: issue 1726). */
export const COUNT_CHUNK = 50;

/** Why a previewed change was not written: its stock moved, it stayed locked, or the write failed. */
export type NotApplied = Pick<CountChange, "line" | "sku" | "location"> & {
  problem: "stock_changed" | "stock_busy" | "write_failed";
};

/**
 * Applies the previewed changes in parts of COUNT_CHUNK, each under its own hold of the stock
 * lock (issues 1622, 1726), so a checkout never waits for a whole catalogue. A part is written
 * and audited whole or not at all; parts already written stay. Inside the lock the stock is read
 * again: a change whose level is no longer what staff previewed is left out. A part that stays
 * locked is left out and the next one runs; any other failure stops the count there. Every
 * change left out is in `not_applied`; the quantities are absolute, so previewing and applying
 * the sheet again only writes what still differs. Throws when nothing at all was written.
 */
export async function applyStockCount(
  container: MedusaContainer,
  { batch_id, changes, actor }: Input,
): Promise<{ updated: number; not_applied: NotApplied[] }> {
  const inventory = container.resolve(Modules.INVENTORY);
  const sorted = [...changes].sort((a, b) => (a.inventory_item_id < b.inventory_item_id ? -1 : 1));
  const not_applied: NotApplied[] = [];
  const leave = (rows: CountChange[], problem: NotApplied["problem"]) =>
    not_applied.push(...rows.map(({ line, sku, location }) => ({ line, sku, location, problem })));
  let updated = 0;
  let failure: unknown;
  for (let i = 0; i < sorted.length; i += COUNT_CHUNK) {
    const part = sorted.slice(i, i + COUNT_CHUNK);
    const items = part.map((c) => c.inventory_item_id);
    try {
      const same = await withStockLock(container, items, async () => {
        const levels = await inventory.listInventoryLevels(
          { inventory_item_id: items },
          { take: null },
        );
        const now = new Map(levels.map((l) => [`${l.inventory_item_id}:${l.location_id}`, l]));
        const still = part.filter((c) => {
          const level = now.get(`${c.inventory_item_id}:${c.location_id}`);
          return (
            (level?.id ?? null) === c.level_id && Number(level?.stocked_quantity ?? 0) === c.from
          );
        });
        if (still.length) {
          await applyStockCountWorkflow(container).run({
            input: { batch_id, changes: still, actor },
          });
        }
        return new Set(still);
      });
      updated += same.size;
      leave(
        part.filter((c) => !same.has(c)),
        "stock_changed",
      );
    } catch (err) {
      failure = err;
      if (err instanceof StockBusyError) {
        leave(part, "stock_busy");
        continue;
      }
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(`[stock-count] ${batch_id} stopped after ${updated} changes: ${String(err)}`);
      leave(sorted.slice(i), "write_failed");
      break;
    }
  }
  if (!updated && failure) throw failure;
  not_applied.sort((a, b) => a.line - b.line);
  return { updated, not_applied };
}
