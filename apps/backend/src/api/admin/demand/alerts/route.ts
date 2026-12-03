import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { normalizeBdMobile } from "../../../../lib/bd-mobile";
import { DEMAND_MODULE } from "../../../../modules/demand";
import { ALERT_STATUSES } from "../../../../modules/demand/models/demand";
import type DemandModuleService from "../../../../modules/demand/service";
import {
  likePattern,
  listParams,
  productIdsMatching,
  seesContacts,
  withoutContacts,
  withProductInfo,
} from "../helpers";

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

/**
 * GET /admin/demand/alerts?status&q&limit&offset (`demand.view`, #322): newest first. `status`
 * may be a comma list. Without `customers.view` the rows carry no email/phone and `q` matches
 * the product only, so a search cannot confirm a contact.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { status, q, limit, offset } = listParams(req.query, ALERT_STATUSES);
  const contacts = seesContacts(req);
  const filters: Record<string, unknown> = status ? { status } : {};
  if (q) {
    const productIds = await productIdsMatching(req.scope, q);
    const phone = normalizeBdMobile(q);
    filters.$or = [
      ...(contacts
        ? [{ email: { $ilike: likePattern(q) } }, { phone: { $ilike: likePattern(phone ?? q) } }]
        : []),
      { product_id: productIds }, // [] matches nothing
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
  const rows = await withProductInfo(req.scope, alerts);
  res.json({ alerts: contacts ? rows : rows.map(withoutContacts), count, limit, offset });
}
