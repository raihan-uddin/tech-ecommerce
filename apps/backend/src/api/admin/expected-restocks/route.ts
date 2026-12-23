import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { auditActor } from "../../../lib/audit/actor";
import { EXPECTED_RESTOCK_MODULE } from "../../../modules/expected-restock";
import type ExpectedRestockModuleService from "../../../modules/expected-restock/service";
import { createExpectedRestockWorkflow } from "../../../workflows/stock/expected-restock";
import { CreateExpectedRestockBody, ListExpectedRestocksQuery, parse } from "./validators";

/**
 * GET /admin/expected-restocks?product_id&variant_id&status&limit&offset (`stock.view`, issue
 * 319): the expected restock records, soonest first. Staff data: the supplier and the reference
 * are never in the Store API.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const q = parse(ListExpectedRestocksQuery, req.query);
  let variantIds = q.variant_id ? [q.variant_id] : undefined;
  if (q.product_id) {
    const variants = await req.scope
      .resolve(Modules.PRODUCT)
      .listProductVariants({ product_id: q.product_id }, { select: ["id"] });
    const ids = variants.map((v) => v.id);
    variantIds = variantIds ? variantIds.filter((id) => ids.includes(id)) : ids;
  }
  // A product without variants has no records (an empty id list must not mean "no filter").
  if (variantIds && !variantIds.length) {
    res.json({ expected_restocks: [], count: 0, limit: q.limit, offset: q.offset });
    return;
  }
  const [expected_restocks, count] = await req.scope
    .resolve<ExpectedRestockModuleService>(EXPECTED_RESTOCK_MODULE)
    .listAndCountExpectedRestocks(
      {
        ...(variantIds ? { variant_id: variantIds } : {}),
        ...(q.status ? { status: q.status } : {}),
      },
      { order: { expected_date: "ASC", created_at: "ASC" }, take: q.limit, skip: q.offset },
    );
  res.json({ expected_restocks, count, limit: q.limit, offset: q.offset });
}

/**
 * POST /admin/expected-restocks {variant_id, quantity, expected_date, supplier_name?, reference?}
 * (`stock.edit`): records a purchase that is on its way. While the record is open and its date
 * has not passed, a sold-out product shows "Expected ~date" in the shop. Audited as
 * `expected_restock.create`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { result } = await createExpectedRestockWorkflow(req.scope).run({
    input: { data: parse(CreateExpectedRestockBody, req.body), actor: auditActor(req) },
  });
  res.status(201).json({ expected_restock: result });
}
