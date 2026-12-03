import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { normalizeBdMobile } from "../../../../lib/bd-mobile";
import { DEMAND_MODULE } from "../../../../modules/demand";
import { ALERT_STATUSES } from "../../../../modules/demand/models/demand";
import type DemandModuleService from "../../../../modules/demand/service";
import { likePattern, listParams, productIdsMatching, withProductInfo } from "../helpers";

const FIELDS = [
  "id",
  "variant_id",
  "product_id",
  "email",
  "phone",
  "status",
  "created_at",
  "notified_at",
] as const;

/** GET /admin/demand/alerts?status&q&limit&offset (`demand.view`, #322): newest first. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { status, q, limit, offset } = listParams(req.query, ALERT_STATUSES);
  const filters: Record<string, unknown> = status ? { status } : {};
  if (q) {
    const like = likePattern(q);
    const phone = normalizeBdMobile(q);
    const productIds = await productIdsMatching(req.scope, q);
    filters.$or = [
      { email: { $ilike: like } },
      { phone: { $ilike: phone ? likePattern(phone) : like } },
      ...(productIds.length ? [{ product_id: productIds }] : []),
    ];
  }
  const [alerts, count] = await req.scope
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listAndCountStockAlerts(filters, {
      select: [...FIELDS],
      order: { created_at: "DESC" },
      take: limit,
      skip: offset,
    });
  res.json({ alerts: await withProductInfo(req.scope, alerts), count, limit, offset });
}
