import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { demandProducts, OWN_DEMAND_LIMIT, ownRequestView } from "../../../../lib/customer-demand";
import { accountService } from "../../../../lib/builder/account";
import { assertDemandOn } from "../../../../lib/demand-settings";
import { quotationStatus } from "../../../../lib/quotation";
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
 * status, newest first (issue 925). No contact details and no staff notes. A request staff
 * answered with a quotation (#607) carries that quotation's number, status and total (the
 * latest one that was not cancelled); the quotation itself is `/store/customers/me/quotations`.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const rows = await req.scope
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listProductRequests(
      { customer_id: req.auth_context.actor_id },
      { take: OWN_DEMAND_LIMIT, order: { created_at: "DESC" } },
    );
  const [products, quotes] = await Promise.all([
    demandProducts(
      req.scope,
      rows.map((r) => r.product_id),
    ),
    rows.length
      ? accountService(req.scope).listQuotations(
          {
            customer_id: req.auth_context.actor_id,
            request_id: rows.map((r) => r.id),
            status: ["quoted", "accepted"],
          },
          { order: { quoted_at: "DESC" } },
        )
      : [],
  ]);
  const now = new Date();
  const quoteOf = (requestId: string) => {
    const q = quotes.find((x) => x.request_id === requestId);
    return q
      ? { id: q.id, number: q.number, status: quotationStatus(q, now), total: q.total }
      : null;
  };
  res.json({
    requests: rows.map((r) => ({ ...ownRequestView(r, products), quotation: quoteOf(r.id) })),
  });
}
