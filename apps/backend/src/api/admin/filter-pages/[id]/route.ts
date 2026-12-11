import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import {
  deleteFilterPageWorkflow,
  updateFilterPageWorkflow,
} from "../../../../workflows/filter-page/filter-page-admin";
import { checkedIntro } from "../route";
import type { UpdateFilterPageBody } from "../validators";

/** POST /admin/filter-pages/:id {intro: {en, bn}}: the page's text. Audited as `filter_page.update`. */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateFilterPageBody>>,
  res: MedusaResponse,
) {
  const { result } = await updateFilterPageWorkflow(req.scope).run({
    input: {
      id: req.params.id!,
      intro: checkedIntro(req.validatedBody.intro),
      actor: auditActor(req),
    },
  });
  res.json({ filter_page: result });
}

/**
 * DELETE /admin/filter-pages/:id: the page is gone from the shop and the sitemap; its URL shows
 * "not found" and the brand filter on the category is noindex again. Audited as
 * `filter_page.delete`.
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  await deleteFilterPageWorkflow(req.scope).run({
    input: { id: req.params.id!, actor: auditActor(req) },
  });
  res.json({ id: req.params.id, object: "filter_page", deleted: true });
}
