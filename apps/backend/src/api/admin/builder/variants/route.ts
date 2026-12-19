import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { builderVariantChoices } from "../../../../lib/builder-settings";
import { BUILDER_ACCESSORY_KEYS } from "../../../../lib/settings/schemas";

/** At most one id per accessory slot of the Builder rules (7 since the add-ons, #1341). */
const SLOTS = BUILDER_ACCESSORY_KEYS.length;

export const VariantsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  // Comma-separated variant ids (the saved accessories), at most one per slot.
  ids: z
    .string()
    .max(64 * SLOTS)
    .optional()
    .transform((v) => (v ? v.split(",").filter(Boolean) : []))
    .pipe(z.array(z.string().regex(/^variant_[A-Za-z0-9]+$/)).max(SLOTS)),
});

/**
 * GET /admin/builder/variants?q=<name or SKU> | ?ids=<variant ids> (`settings.view` and
 * `catalogue.view`, issue 566): the products the Builder rules' accessory pickers offer, and the
 * saved ones' names. → `{ variants: [{ id, title, product_title, sku }] }`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = VariantsQuery.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
  }
  const { q, ids } = parsed.data;
  res.json({ variants: await builderVariantChoices(req.scope, { ...(q ? { q } : {}), ids }) });
}
