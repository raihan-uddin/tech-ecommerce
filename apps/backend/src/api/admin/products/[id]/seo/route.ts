import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { productionDomains } from "../../../../../lib/indexnow";
import { sameSiteCanonical } from "../../../../../lib/seo-canonical";
import { validateContent } from "../../../../../lib/page-content";
import { updateProductPageContentWorkflow } from "../../../../../workflows/content/update-page-content";

/**
 * POST /admin/products/:id/seo (`catalogue.edit_content` or `catalogue.edit`, issue 304): the
 * product's search and sharing overrides in metadata: `seo_title`, `seo_description`, their
 * `_bn` twins and `og_image`; and `canonical_url` (a path on this site; a full URL of this shop
 * is saved as its path), `merchant_feed` (false keeps it out of the Google and Meta feeds),
 * `gtin` and `mpn`. Only the keys sent change; "" clears one. Checked with the storefront's own
 * read rules, audited as `product.seo.update`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = req.body as Record<string, unknown> | undefined;
  const input =
    body && typeof body === "object" && "canonical_url" in body
      ? {
          ...body,
          canonical_url: sameSiteCanonical(
            body.canonical_url,
            await productionDomains(),
            process.env.STOREFRONT_URL,
          ),
        }
      : body;
  const check = validateContent("product_seo", input);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const { result } = await updateProductPageContentWorkflow(req.scope).run({
    input: {
      product_id: req.params.id!,
      action: "product.seo.update",
      changes: check.value,
      actor: auditActor(req),
    },
  });
  res.json({ seo: result.content });
}
