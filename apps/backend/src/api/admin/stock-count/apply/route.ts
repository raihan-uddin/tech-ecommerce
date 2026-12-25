import { randomBytes } from "node:crypto";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { previewStockCount, STOCK_MOVED_MESSAGE } from "../../../../lib/stock-count";
import { applyStockCount } from "../../../../workflows/stock/apply-stock-count";
import type { ApplyStockCountBody } from "../validators";

/**
 * POST /admin/stock-count/apply {csv, token} (`stock.edit`, #318): sets the counted quantities.
 * The diff is worked out again; if it is not the one the preview showed (`token`), nothing is
 * written (409) and staff preview again. Valid rows are applied, rejected rows are returned.
 * One audit entry per changed level, all with the returned `batch_id`.
 *
 * Applied in parts, each under its own stock lock (issue 1726, `applyStockCount`). When some
 * changes could not be written the answer is still 200: `updated` counts what was written and
 * `not_applied` lists every change that was not, or may not have been, with the reason. When nothing was written it is
 * an error: 409 "try again" (another stock write holds the products), 409 "preview again" (their
 * stock moved) or 500. The quantities are absolute: applying the same sheet again sets a product
 * that was sold since back to the counted number, so staff upload only the rows that are left.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof ApplyStockCountBody>>,
  res: MedusaResponse,
) {
  const { csv, token } = req.validatedBody;
  const moved = () => res.status(409).json({ type: "conflict", message: STOCK_MOVED_MESSAGE });
  const { changes, unchanged, issues, token: current } = await previewStockCount(req.scope, csv);
  if (current !== token) return void moved();
  if (!changes.length) {
    res.json({ batch_id: null, updated: 0, unchanged, issues, not_applied: [] });
    return;
  }
  const batch_id = `count_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
  const { updated, not_applied } = await applyStockCount(req.scope, {
    batch_id,
    changes,
    actor: auditActor(req),
  });
  if (!updated && not_applied.every((r) => r.problem === "stock_changed")) return void moved();
  res.json({ batch_id, updated, unchanged, issues, not_applied });
}
