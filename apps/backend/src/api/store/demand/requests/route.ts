import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { demandProducts, OWN_DEMAND_LIMIT, ownRequestView } from "../../../../lib/customer-demand";
import { assertDemandOn } from "../../../../lib/demand-settings";
import { DEMAND_MODULE } from "../../../../modules/demand";
import type DemandModuleService from "../../../../modules/demand/service";
import { createProductRequestWorkflow } from "../../../../workflows/demand/store-demand";
import { customerId } from "../alerts/route";
import type { StoreCreateRequest } from "../validators";

/**
 * POST /store/demand/requests: "Request this product" (#186). A product (variant_id or
 * product_id) or free text, quantity, name, BD mobile, optional email and note. No account.
 * 400 when the shop turned product requests off (`demand.product_requests`, #323).
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof StoreCreateRequest>>,
  res: MedusaResponse,
) {
  await assertDemandOn(req.scope, "product_requests");
  const { website, ...body } = req.validatedBody;
  if (!website) {
    await createProductRequestWorkflow(req.scope).run({
      input: { ...body, customer_id: customerId(req) },
    });
  }
  res.status(201).json({ ok: true });
}

/**
 * GET /store/demand/requests: the signed-in customer's own product and quote requests with their
 * status, newest first (issue 925). No contact details and no staff notes.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const rows = await req.scope
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listProductRequests(
      { customer_id: req.auth_context.actor_id },
      { take: OWN_DEMAND_LIMIT, order: { created_at: "DESC" } },
    );
  const products = await demandProducts(
    req.scope,
    rows.map((r) => r.product_id),
  );
  res.json({ requests: rows.map((r) => ownRequestView(r, products)) });
}
