import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { transferStock } from "../../../workflows/stock/transfer-stock";

const TransferBody = z
  .object({
    transfer_id: z.string(),
    variant_id: z.string().min(1),
    from_location_id: z.string().min(1),
    to_location_id: z.string().min(1),
    quantity: z.number().int().min(1).max(1_000_000),
    note: z
      .string()
      .trim()
      .max(500)
      .transform((v) => v || null)
      .nullable()
      .optional(),
  })
  .strict();

/** In both languages: a page opened before transfers had an id knows no translation of it. */
const OUTDATED_PAGE =
  "This page is out of date. Reload it and check whether the stock was already moved. If not, try again. / " +
  "পেজটি পুরোনো হয়ে গেছে। রিলোড করে দেখুন স্টক আগেই সরানো হয়েছে কি না। না হয়ে থাকলে আবার চেষ্টা করুন।";

/**
 * POST /admin/stock-transfers {transfer_id, variant_id, from_location_id, to_location_id, quantity, note?}
 * (`stock.edit`, issue 317): moves units of a product from one stock location to another, both
 * levels or neither. Refused (400) when more is asked than can be sold at the source (stocked
 * minus reserved), for the same location twice, and for a kit or untracked product. Staff
 * limited to a location may transfer out of their own location only, to any location (only the
 * source is checked: lead's decision of 24 Dec 2026 on the issue). Runs under the shared stock
 * lock (issue 1622): 409 "try again" while another stock write of the product is running.
 * `transfer_id` is made by the caller, one per transfer: sent again it moves nothing and answers
 * with the first result and `repeated: true` (issue 2018).
 * Audited as `stock.transfer` with both locations and both levels before and after.
 * → { transfer: { variant_id, inventory_item_id, sku, quantity, from: {location_id,
 * stocked_quantity}, to: {location_id, stocked_quantity}, note, repeated } }
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const id = (req.body as { transfer_id?: unknown } | undefined)?.transfer_id;
  if (!z.uuid().safeParse(id).success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, OUTDATED_PAGE);
  }
  const parsed = TransferBody.safeParse(req.body);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
  }
  const { result } = await transferStock(req.scope, { ...parsed.data, actor: auditActor(req) });
  res.json({ transfer: result });
}
