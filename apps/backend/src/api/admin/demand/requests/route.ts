import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { normalizeBdMobile } from "../../../../lib/bd-mobile";
import { DEMAND_MODULE } from "../../../../modules/demand";
import { REQUEST_STATUSES } from "../../../../modules/demand/models/demand";
import type DemandModuleService from "../../../../modules/demand/service";
import { likePattern, listParams, productIdsMatching, withProductInfo } from "../helpers";

export const REQUEST_FIELDS = [
  "id",
  "variant_id",
  "product_id",
  "product_text",
  "quantity",
  "name",
  "phone",
  "email",
  "note",
  "staff_note",
  "status",
  "created_at",
] as const;

/** GET /admin/demand/requests?status&q&limit&offset (`demand.view`, #322): newest first. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { status, q, limit, offset } = listParams(req.query, REQUEST_STATUSES);
  const filters: Record<string, unknown> = status ? { status } : {};
  if (q) {
    const like = likePattern(q);
    const phone = normalizeBdMobile(q);
    const productIds = await productIdsMatching(req.scope, q);
    filters.$or = [
      { name: { $ilike: like } },
      { email: { $ilike: like } },
      { phone: { $ilike: phone ? likePattern(phone) : like } },
      { product_text: { $ilike: like } },
      ...(productIds.length ? [{ product_id: productIds }] : []),
    ];
  }
  const [requests, count] = await req.scope
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listAndCountProductRequests(filters, {
      select: [...REQUEST_FIELDS],
      order: { created_at: "DESC" },
      take: limit,
      skip: offset,
    });
  res.json({ requests: await withProductInfo(req.scope, requests), count, limit, offset });
}
