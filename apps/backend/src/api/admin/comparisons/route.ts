import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import {
  checkedAuthorName,
  checkedAuthorUrl,
  checkedContent,
  checkedVerdict,
  listComparisonViews,
} from "../../../lib/comparisons";
import { shopNames } from "../../../lib/staff-name";
import {
  createComparisonWorkflow,
  type ComparisonFields,
} from "../../../workflows/comparison/comparison-admin";
import type { CreateComparisonBody, UpdateComparisonBody } from "./validators";

/** The editable fields, checked (verdict text, https author link, written content). */
export function checkedFields(body: z.infer<typeof UpdateComparisonBody>): ComparisonFields {
  return {
    verdict: checkedVerdict(body.verdict),
    author_name: checkedAuthorName(body.author_name),
    author_url: checkedAuthorUrl(body.author_url),
    // Left out = unchanged; null clears it.
    ...(body.content === undefined ? {} : { content: checkedContent(body.content) }),
    published: body.published,
  };
}

/**
 * GET /admin/comparisons (`catalogue.view`; issue 194): the "X vs Y" pages, oldest first, each
 * with its products, site path and whether the shop shows it now (`live`).
 * `shop_name` (both languages) is what customers read when a saved author name cannot be shown.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const [comparisons, shop_name] = await Promise.all([
    listComparisonViews(req.scope),
    shopNames(req.scope),
  ]);
  res.json({ comparisons, shop_name });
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
