import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { staffAccess } from "../../../lib/rbac/guard";
import { listPoints, withReorderPoints } from "../../../lib/reorder-points";
import { loadStockByLocation, queryStock } from "../../../lib/stock-by-location";
import { getStockState } from "../../../lib/stock-state";

const StockQuery = z.object({
  q: z.string().max(100).default(""),
  product_id: z
    .string()
    .regex(/^prod_[0-9A-Za-z]{1,64}$/)
    .optional(),
  // Several products at once, comma-separated (Catalogue → Prices, issue 2319): one page's.
  product_ids: z
    .string()
    .regex(/^prod_[0-9A-Za-z]{1,64}(,prod_[0-9A-Za-z]{1,64}){0,49}$/)
    .optional(),
  low: z.enum(["true", "false"]).default("false"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * GET /admin/stock-by-location (`stock.view`, issue 315): stock per variant and location.
 * Query: q (product name, variant name or SKU), product_ids (these products only, up to 50,
 * comma-separated), product_id (that product only; the answer then also
 * has `product_status`, the product's state in the shop over all its variants, issue 2335), low (`true` = low, out of stock or at a reorder point), limit,
 * offset. → { locations: [{id, name, skus_in_stock, sells, editable}], rows, count, offset, limit }.
 * Every location is shown; `sells` says whether the shop sells from it (issue 1761), `editable` says where this staff member may change stock (their own
 * location when limited to one, issue 1615). No price or cost is returned.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = StockQuery.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
  }
  const { q, product_id, product_ids, low, limit, offset } = parsed.data;
  const [{ locations, rows: stock }, points, states] = await Promise.all([
    loadStockByLocation(req.scope, staffAccess(req)),
    listPoints(req.scope),
    product_id ? getStockState(req.scope, [product_id]) : undefined,
  ]);
  // Reorder points (issue 316): each row also carries `reorder_at` (over all locations),
  // `reorder_at_by_location` and `reorder_reached` (which are reached). `status` stays the shop's
  // stock state whatever the points say (lib/reorder-points.ts).
  const all = withReorderPoints(
    stock,
    points,
    locations.map((l) => l.id),
  );
  const { rows, count } = queryStock(all, {
    q,
    product_id,
    ...(product_ids && { product_ids: product_ids.split(",") }),
    low: low === "true",
    limit,
    offset,
  });
  res.json({
    locations,
    rows,
    count,
    offset,
    limit,
    ...(states && { product_status: states[product_id!]!.stock_state }),
  });
}
