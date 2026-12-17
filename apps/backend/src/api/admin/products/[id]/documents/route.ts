import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  buildDocumentEntries,
  MAX_DOCUMENTS_PER_PRODUCT,
  mediaHttpError,
  productDocuments,
} from "../../../../../lib/media";
import { updateProductPageContentWorkflow } from "../../../../../workflows/content/update-page-content";

/** GET /admin/products/:id/documents (`catalogue.view`): the PDF documents the product shows. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const [product] = await req.scope
    .resolve(Modules.PRODUCT)
    .listProducts({ id: req.params.id! }, { select: ["id", "metadata"], take: 1 });
  if (!product) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product not found");
  res.json({ documents: productDocuments(product.metadata) });
}

const Title = z
  .object({ en: z.string().max(100).optional(), bn: z.string().max(100).optional() })
  .strict();

export const SetProductDocumentsBody = z
  .object({
    documents: z
      .array(z.object({ media_id: z.string().min(1).max(100), title: Title.optional() }).strict())
      .max(MAX_DOCUMENTS_PER_PRODUCT),
  })
  .strict();

/**
 * POST /admin/products/:id/documents {documents: [{media_id, title?: {en, bn}}]} (`media.edit` and
 * a product edit right): sets the PDF documents the product page lists under "Downloads", in
 * this order. The whole list is replaced; `[]` removes it. Each document must be a PDF in the
 * media library; its address and size are taken from the library, not from the request. Audited as
 * `product.documents.update` (titles and file addresses, which are public).
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SetProductDocumentsBody>>,
  res: MedusaResponse,
) {
  try {
    const entries = await buildDocumentEntries(req.scope, req.validatedBody.documents);
    await updateProductPageContentWorkflow(req.scope).run({
      input: {
        product_id: req.params.id!,
        action: "product.documents.update",
        changes: { documents: entries },
        actor: auditActor(req),
      },
    });
    res.json({ documents: entries });
  } catch (err) {
    throw mediaHttpError(err);
  }
}
