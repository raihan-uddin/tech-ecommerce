import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { tabCounts } from "../../../lib/order-queue";
import { queueFor } from "./query";

/**
 * GET /admin/order-queue (`orders.view`, #342): orders newest first.
 * Query: tab (all | new | paid | packed | shipped | delivered | cancelled | returns | to_send =
 * goods still have to leave, whatever the status), payment (cod | showroom | other), cod_call
 * (none | confirmed | no_answer | call_again | cancel_requested), delivery (inside_dhaka |
 * outside_dhaka | pickup | other), district, courier (a courier code or name, or `none` = an
 * order to deliver with no courier yet), from, to
 * (YYYY-MM-DD, Dhaka days), limit, offset.
 * → { orders, count, counts (per tab, for the other filters), districts and couriers (of the
 *     date range), capped (true when the date range holds more orders than the queue reads), from, to (the
 *     date range used: without `customers.export` it is at most 31 days, see query.ts) }.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { query, all, filtered, rows, capped } = await queueFor(req);
  res.json({
    orders: rows.slice(query.offset, query.offset + query.limit),
    count: rows.length,
    offset: query.offset,
    limit: query.limit,
    counts: tabCounts(filtered),
    districts: [...new Set(all.map((r) => r.district).filter((d): d is string => !!d))].sort(),
    couriers: [...new Set(all.map((r) => r.courier).filter((c): c is string => !!c))].sort(),
    capped,
    from: query.from,
    to: query.to,
  });
}
