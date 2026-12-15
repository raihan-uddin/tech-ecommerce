import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { builderVariantChoices } from "../../../../lib/builder-settings";

const Query = z.object({
  q: z.string().trim().max(100).optional(),
  // Comma-separated variant ids (the saved accessories), at most the five slots.
  ids: z
    .string()
    .max(400)
    .optional()
    .transform((v) => (v ? v.split(",").filter(Boolean) : []))
    .pipe(z.array(z.string().regex(/^variant_[A-Za-z0-9]+$/)).max(5)),
});

/**
 * GET /admin/builder/variants?q=<name or SKU> | ?ids=<variant ids> (`settings.view` and
 * `catalogue.view`, issue 566): the products the Builder rules' accessory pickers offer, and the
 * saved ones' names. → `{ variants: [{ id, title, product_title, sku }] }`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Query.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
  }
  const { q, ids } = parsed.data;
  res.json({ variants: await builderVariantChoices(req.scope, { ...(q ? { q } : {}), ids }) });
}
