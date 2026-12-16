import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import {
  checkedAuthorUrl,
  checkedContent,
  checkedVerdict,
  listComparisonViews,
} from "../../../lib/comparisons";
import {
  createComparisonWorkflow,
  type ComparisonFields,
} from "../../../workflows/comparison/comparison-admin";
import type { CreateComparisonBody, UpdateComparisonBody } from "./validators";

/** The editable fields, checked (verdict text, https author link, written content). */
export function checkedFields(body: z.infer<typeof UpdateComparisonBody>): ComparisonFields {
  return {
    verdict: checkedVerdict(body.verdict),
    author_name: body.author_name,
    author_url: checkedAuthorUrl(body.author_url),
    // Left out = unchanged; null clears it.
    ...(body.content === undefined ? {} : { content: checkedContent(body.content) }),
    published: body.published,
  };
}

/**
 * GET /admin/comparisons (`catalogue.view`; issue 194): the "X vs Y" pages, oldest first, each
 * with its products, site path and whether the shop shows it now (`live`).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ comparisons: await listComparisonViews(req.scope) });
}

/**
 * POST /admin/comparisons {product_a, product_b (handles), verdict: {en, bn}, author_name,
 * author_url?, content?, published?} (`catalogue.edit`, or `catalogue.edit_content` with
 * `content.publish`): a new page at `/compare/{a}-vs-{b}`. Refused (400) for the same product
 * twice or a pair that already has one (in either order); 404 for an unknown handle. Audited as
 * `comparison.create`.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CreateComparisonBody>>,
  res: MedusaResponse,
) {
  const { product_a, product_b, ...rest } = req.validatedBody;
  const { result } = await createComparisonWorkflow(req.scope).run({
    input: { data: { product_a, product_b, ...checkedFields(rest) }, actor: auditActor(req) },
  });
  res.status(201).json({ comparison: result });
}
