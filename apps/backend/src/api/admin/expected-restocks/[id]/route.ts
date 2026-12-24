import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../lib/audit/actor";
import {
  updateExpectedRestockWorkflow,
  withExpectedRestockLock,
} from "../../../../workflows/stock/expected-restock";
import { parse, UpdateExpectedRestockBody } from "../validators";

/**
 * POST /admin/expected-restocks/:id {quantity?, expected_date?, supplier_name?, reference?}
 * (`stock.edit`, issue 319): edits an open record. A received or cancelled record is refused.
 * Audited as `expected_restock.update`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = parse(UpdateExpectedRestockBody, req.body);
  const data = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined));
  const { result } = await withExpectedRestockLock(req.scope, req.params.id!, () =>
    updateExpectedRestockWorkflow(req.scope).run({
      input: { id: req.params.id!, data, actor: auditActor(req) },
    }),
  );
  res.json({ expected_restock: result });
}
