import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../lib/audit/actor";
import { unblockReviewAuthorWorkflow } from "../../../../workflows/reviews/moderate";

/**
 * DELETE /admin/review-blocks/:id (`reviews.moderate` + `customers.view`, issue 326): the
 * customer may write reviews and questions again. Audited (`review_block.delete`).
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  await unblockReviewAuthorWorkflow(req.scope).run({ input: { id, actor: auditActor(req) } });
  res.json({ id, deleted: true });
}
