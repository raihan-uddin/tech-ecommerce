import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../../../../modules/demand";
import type DemandModuleService from "../../../../modules/demand/service";
import { listParams } from "../helpers";

/**
 * GET /admin/demand/deletion-requests?limit&offset (`demand.view` and `customers.view`, issue
 * 223): customers who asked for their account to be deleted, the oldest first. Open requests only.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { limit, offset } = listParams(req.query, ["open"]);
  const [rows, count] = await req.scope
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listAndCountAccountDeletionRequests(
      {},
      {
        select: ["id", "customer_id", "created_at"],
        order: { created_at: "ASC", id: "ASC" },
        take: limit,
        skip: offset,
      },
    );
  const customers = rows.length
    ? await req.scope
        .resolve(Modules.CUSTOMER)
        .listCustomers(
          { id: rows.map((r) => r.customer_id) },
          { select: ["id", "first_name", "last_name", "phone", "email"], take: rows.length },
        )
    : [];
  const byId = new Map(customers.map((c) => [c.id, c]));
  res.json({
    deletion_requests: rows.map((r) => {
      const c = byId.get(r.customer_id);
      return {
        id: r.id,
        customer_id: r.customer_id,
        created_at: r.created_at,
        name: [c?.first_name, c?.last_name].filter(Boolean).join(" ") || null,
        phone: c?.phone ?? null,
        email: c?.email ?? null,
      };
    }),
    count,
    limit,
    offset,
  });
}
