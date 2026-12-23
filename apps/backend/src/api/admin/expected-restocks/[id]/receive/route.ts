import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  receiveExpectedRestockWorkflow,
  withExpectedRestockLock,
} from "../../../../../workflows/stock/expected-restock";
import { parse, ReceiveExpectedRestockBody } from "../../validators";

/**
 * POST /admin/expected-restocks/:id/receive {location_id, quantity?} (`stock.edit` at that
 * location, issue 319): the goods arrived. `quantity` units (the record's quantity when left
 * out) are added to the stock of the location and the record is closed as received. Audited as
 * `expected_restock.receive`, with the stock before and after.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { location_id, quantity } = parse(ReceiveExpectedRestockBody, req.body);
  const { result } = await withExpectedRestockLock(req.scope, () =>
    receiveExpectedRestockWorkflow(req.scope).run({
      input: { id: req.params.id!, location_id, quantity, actor: auditActor(req) },
    }),
  );
  res.json(result);
}
