import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import {
  deleteComparisonWorkflow,
  updateComparisonWorkflow,
} from "../../../../workflows/comparison/comparison-admin";
import { checkedFields } from "../route";
import type { UpdateComparisonBody } from "../validators";

/**
 * POST /admin/comparisons/:id {verdict, author_name, author_url?, content?, published?}: the page's
 * text (short answer and written content: pros, cons, "Best for", badges, "Our verdict", author
 * role and description), byline and published flag (the products stay; delete and add another to change them).
 * Audited as `comparison.update`.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateComparisonBody>>,
  res: MedusaResponse,
) {
  const { result } = await updateComparisonWorkflow(req.scope).run({
    input: { id: req.params.id!, data: checkedFields(req.validatedBody), actor: auditActor(req) },
  });
  res.json({ comparison: result });
}

/** DELETE /admin/comparisons/:id: the page is gone from the shop and the sitemap. Audited. */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  await deleteComparisonWorkflow(req.scope).run({
    input: { id: req.params.id!, actor: auditActor(req) },
  });
  res.json({ id: req.params.id, object: "comparison", deleted: true });
}
