import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { recordAudits } from "../../../../lib/audit/record";
import { attachMediaToProduct, mediaHttpError } from "../../../../lib/media";

export const AttachMediaBody = z
  .object({
    product_id: z.string().min(1).max(100),
    media_ids: z.array(z.string().min(1).max(100)).min(1).max(20),
  })
  .strict();

/**
 * POST /admin/media/attach {product_id, media_ids} (`media.edit` and a product photo right,
 * `catalogue.edit` or `catalogue.edit_content`): "Pick from library". Adds the chosen library
 * images to the product after its photos, skipping ones it already shows. Audited (names only).
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof AttachMediaBody>>,
  res: MedusaResponse,
) {
  try {
    const { product, added } = await attachMediaToProduct(
      req.scope,
      req.validatedBody.product_id,
      req.validatedBody.media_ids,
    );
    if (added.length) {
      await recordAudits(req.scope, auditActor(req), [
        {
          action: "media.attach",
          entity_type: "product",
          entity_id: product.id,
          after: { product: product.handle ?? product.title, files: added.map((m) => m.filename) },
        },
      ]);
    }
    res.json({ product_id: product.id, added: added.map((m) => m.id) });
  } catch (err) {
    throw mediaHttpError(err);
  }
}
