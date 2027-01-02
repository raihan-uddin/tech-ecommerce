import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../lib/audit/actor";
import { recordAudit } from "../../../../lib/audit/record";
import { queueCsv } from "../../../../lib/order-queue";
import { queueFor } from "../query";

/**
 * GET /admin/order-queue/export (`orders.view` + `customers.export`, #342): the queue for the
 * same filters as GET /admin/order-queue (every row, no paging) as a CSV download. It holds
 * customers' names, phone numbers and addresses, hence the export key and the entry in the activity
 * log: which filters and how many orders, none of their data.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { query, rows } = await queueFor(req);
  // Before the file, as in the activity log's own export: no entry, no file.
  const filters = { ...query, limit: undefined, offset: undefined };
  await recordAudit(req.scope, {
    actor: auditActor(req),
    action: "orders.export",
    entity_type: "orders",
    after: { file: "order_queue", filters, rows: rows.length },
  });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="orders.csv"');
  res.setHeader("Cache-Control", "private, no-store");
  res.send(queueCsv(rows));
}
