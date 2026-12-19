import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import {
  deleteFilterPageWorkflow,
  updateFilterPageWorkflow,
} from "../../../../workflows/filter-page/filter-page-admin";
import { updatePatch } from "../route";
import type { UpdateFilterPageBody } from "../validators";

/**
 * POST /admin/filter-pages/:id: the page's text, SEO overrides, published switch,
 * search-demand notes and an attribute page's address (`slug`; the old address gets a 301).
 * Only the fields sent change. Audited as `filter_page.update`.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateFilterPageBody>>,
  res: MedusaResponse,
) {
  const { result } = await updateFilterPageWorkflow(req.scope).run({
    input: {
      id: req.params.id!,
      patch: {
        ...updatePatch(req.validatedBody),
        ...(req.validatedBody.slug !== undefined ? { slug: req.validatedBody.slug } : {}),
      },
      actor: auditActor(req),
    },
  });
  res.json({ filter_page: result });
}

/**
 * DELETE /admin/filter-pages/:id: the page is gone from the shop and the sitemap; its URL
 * redirects to the category. Audited as `filter_page.delete`.
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  await deleteFilterPageWorkflow(req.scope).run({
    input: { id: req.params.id!, actor: auditActor(req) },
  });
  res.json({ id: req.params.id, object: "filter_page", deleted: true });
}
