import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../lib/audit/actor";
import { recordAudit } from "../../../../lib/audit/record";
import { queueCsv } from "../../../../lib/order-queue";
import { queueFor } from "../query";

/**
 * GET /admin/order-queue/export (`orders.view` + `customers.export`, #342): the queue for the
 * same filters as GET /admin/order-queue (every row, no paging) as a CSV download. It holds
 * customers' names, phone numbers and addresses, hence the export key and the entry in the activity
 * log: how many orders and the names of the filters, never what was typed in them.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { query, rows } = await queueFor(req);
  // Before the file, as in the activity log's own export: no entry, no file.
  const filters = Object.keys(req.query).filter(
    (name) => name in query && !["limit", "offset"].includes(name),
  );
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
