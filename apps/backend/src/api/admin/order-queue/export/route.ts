import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { queueCsv } from "../../../../lib/order-queue";
import { queueFor } from "../query";

/**
 * GET /admin/order-queue/export (`orders.view` + `customers.export`, #342): the queue for the
 * same filters as GET /admin/order-queue (every row, no paging) as a CSV download. It holds
 * customers' names, phone numbers and addresses, hence the export key.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { rows } = await queueFor(req);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="orders.csv"');
  res.setHeader("Cache-Control", "private, no-store");
  res.send(queueCsv(rows));
}
