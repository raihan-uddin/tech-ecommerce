import { randomBytes } from "node:crypto";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { previewStockCount } from "../../../../lib/stock-count";
import { withStockLock } from "../../../../lib/stock-lock";
import { applyStockCountWorkflow } from "../../../../workflows/stock/apply-stock-count";
import type { ApplyStockCountBody } from "../validators";

/**
 * POST /admin/stock-count/apply {csv, token} (`stock.edit`, #318): sets the counted quantities.
 * The diff is worked out again; if it is not the one the preview showed (`token`), nothing is
 * written (409) and staff preview again; 409 "try again" when another stock write holds one of
 * the products (src/lib/stock-lock.ts). Valid rows are applied, rejected rows are returned.
 * One audit entry per changed level, all with the returned `batch_id`. Applying the same sheet
 * again changes nothing: every row is then unchanged.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof ApplyStockCountBody>>,
  res: MedusaResponse,
) {
  const { csv, token } = req.validatedBody;
  const moved = () =>
    res.status(409).json({
      type: "conflict",
      message: "Stock has changed since the preview. Preview the file again.",
    });
  // Unlocked, to learn which products the sheet changes: the lock keys.
  const first = await previewStockCount(req.scope, csv);
  if (first.token !== token) return void moved();
  if (!first.changes.length) {
    res.json({ batch_id: null, updated: 0, unchanged: first.unchanged, issues: first.issues });
    return;
  }
  // Read again under the stock lock (issue 1622): the same token means the same products, and
  // no other stock write can land between this read and the write.
  await withStockLock(
    req.scope,
    first.changes.map((c) => c.inventory_item_id),
    async () => {
      const {
        changes,
        unchanged,
        issues,
        token: current,
      } = await previewStockCount(req.scope, csv);
      if (current !== token) return void moved();
      const batch_id = `count_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
      await applyStockCountWorkflow(req.scope).run({
        input: { batch_id, changes, actor: auditActor(req) },
      });
      res.json({ batch_id, updated: changes.length, unchanged, issues });
    },
  );
}
