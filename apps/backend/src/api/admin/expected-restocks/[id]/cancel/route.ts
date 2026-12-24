import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  cancelExpectedRestockWorkflow,
  withExpectedRestockLock,
} from "../../../../../workflows/stock/expected-restock";

/**
 * POST /admin/expected-restocks/:id/cancel (`stock.edit`, issue 319): the purchase is off. The
 * record is kept as cancelled and the shop stops showing "Expected" for it. Audited as
 * `expected_restock.cancel`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { result } = await withExpectedRestockLock(req.scope, req.params.id!, () =>
    cancelExpectedRestockWorkflow(req.scope).run({
      input: { id: req.params.id!, actor: auditActor(req) },
    }),
  );
  res.json({ expected_restock: result });
}
