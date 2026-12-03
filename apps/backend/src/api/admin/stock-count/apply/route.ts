import { randomBytes } from "node:crypto";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { previewStockCount } from "../../../../lib/stock-count";
import { applyStockCountWorkflow } from "../../../../workflows/stock/apply-stock-count";
import type { ApplyStockCountBody } from "../validators";

/**
 * POST /admin/stock-count/apply {csv, token} (`stock.edit`, #318): sets the counted quantities.
 * The diff is worked out again; if it is not the one the preview showed (`token`), nothing is
 * written (409) and staff preview again. Valid rows are applied, rejected rows are returned.
 * One audit entry per changed level, all with the returned `batch_id`. Applying the same sheet
 * again changes nothing: every row is then unchanged.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof ApplyStockCountBody>>,
  res: MedusaResponse,
) {
  const { csv, token } = req.validatedBody;
  const preview = await previewStockCount(req.scope, csv);
  if (preview.token !== token) {
    res.status(409).json({
      type: "conflict",
      message: "Stock has changed since the preview. Preview the file again.",
    });
    return;
  }
  const { changes, unchanged, issues } = preview;
  if (!changes.length) {
    res.json({ batch_id: null, updated: 0, unchanged, issues });
    return;
  }
  const batch_id = `count_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
  await applyStockCountWorkflow(req.scope).run({
    input: { batch_id, changes, actor: auditActor(req) },
  });
  res.json({ batch_id, updated: changes.length, unchanged, issues });
}
