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
/** The part size in use. Only tests change it: a few products then make several parts. */
export const countPart = { size: COUNT_CHUNK };

/** Stop after this many parts in all whose products stay locked: each one waits 3 s or more. */
export const MAX_BUSY_PARTS = 3;

/**
 * Why a previewed change is not reported as applied: its stock moved, it stayed locked, or the
 * count stopped before it. `maybe_applied`: the count stopped on its part and what was saved is
 * not certain.
 */
export type NotApplied = Pick<CountChange, "line" | "sku" | "location" | "location_id"> & {
  problem: "stock_changed" | "stock_busy" | "write_failed" | "maybe_applied";
};

/**
 * Applies the previewed changes in parts of COUNT_CHUNK, each under its own hold of the stock
 * lock (issues 1622, 1726), so a checkout never waits for a whole catalogue. A part is written
 * and audited whole or not at all; parts already written stay. Inside the lock the stock is read
 * again: a change whose level is no longer what staff previewed is left out. A part that stays
 * locked is left out and the next one runs, up to MAX_BUSY_PARTS in all; any other failure
 * stops the count there. A part can also fail after it was saved (the lock was lost or not
 * released), so its levels are read again before anything is said about it. Every change not
 * known to be written is in `not_applied`. Throws when nothing at all was written.
 */
export async function applyStockCount(
  container: MedusaContainer,
  { batch_id, changes, actor }: Input,
): Promise<{ updated: number; not_applied: NotApplied[] }> {
  const { size } = countPart;
  const inventory = container.resolve(Modules.INVENTORY);
  /** The level of each change now, by `item:location`. */
  const levelsOf = async (rows: CountChange[]) => {
    const levels = await inventory.listInventoryLevels(
      { inventory_item_id: rows.map((c) => c.inventory_item_id) },
      { take: null },
    );
    const byKey = new Map(levels.map((l) => [`${l.inventory_item_id}:${l.location_id}`, l]));
    return (c: CountChange) => byKey.get(`${c.inventory_item_id}:${c.location_id}`);
  };
  const sorted = [...changes].sort((a, b) => (a.inventory_item_id < b.inventory_item_id ? -1 : 1));
  const not_applied: NotApplied[] = [];
  const leave = (rows: CountChange[], problem: NotApplied["problem"]) =>
    not_applied.push(
      ...rows.map(({ line, sku, location, location_id }) => ({
        line,
        sku,
        location,
        location_id,
        problem,
      })),
    );
  let updated = 0;
  let busy = 0;
  let failure: unknown;
  for (let i = 0; i < sorted.length; i += size) {
    const part = sorted.slice(i, i + size);
    // `still`: the changes whose stock has not moved, so to be written; unset until it is read.
    const run: { still?: CountChange[]; saved: boolean } = { saved: false };
    try {
      await withStockLock(
        container,
        part.map((c) => c.inventory_item_id),
        async () => {
          const level = await levelsOf(part);
          const same = part.filter(
            (c) =>
              (level(c)?.id ?? null) === c.level_id &&
              Number(level(c)?.stocked_quantity ?? 0) === c.from,
          );
          run.still = same;
          if (same.length) {
            await applyStockCountWorkflow(container).run({
              input: { batch_id, changes: same, actor },
            });
          }
          run.saved = true;
        },
      );
      updated += run.still!.length;
    } catch (err) {
      failure = err;
      if (err instanceof StockBusyError) {
        leave(part, "stock_busy");
        if (++busy < MAX_BUSY_PARTS) continue;
      } else {
        container
          .resolve(ContainerRegistrationKeys.LOGGER)
          .error(`[stock-count] ${batch_id} stopped after ${updated} changes: ${String(err)}`);
        if (run.still) {
          const level = await levelsOf(run.still).catch(() => null);
          for (const c of run.still) {
            const now = level && Number(level(c)?.stocked_quantity ?? 0);
            if (run.saved && now === c.to) updated++;
            else leave([c], !run.saved && now === c.from ? "write_failed" : "maybe_applied");
          }
        } else {
          leave(part, "write_failed");
        }
      }
      leave(sorted.slice(i + size), "write_failed");
      break;
    } finally {
      if (run.still) {
        const kept = new Set(run.still);
        leave(
          part.filter((c) => !kept.has(c)),
          "stock_changed",
        );
      }
    }
  }
  if (failure && !updated && !not_applied.some((r) => r.problem === "maybe_applied")) throw failure;
  not_applied.sort((a, b) => a.line - b.line);
  return { updated, not_applied };
}
