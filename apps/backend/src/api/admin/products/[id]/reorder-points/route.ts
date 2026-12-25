import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { can, outsideOwnLocation, staffAccess } from "../../../../../lib/rbac/guard";
import { pointOf } from "../../../../../lib/reorder-points";
import { REORDER_POINT_MODULE } from "../../../../../modules/reorder-point";
import type ReorderPointModuleService from "../../../../../modules/reorder-point/service";

/**
 * GET /admin/products/:id/reorder-points (`stock.view`, issue 316): what the product page's
 * "Reorder points" widget draws. → { variants: [{id, title, sku}] (stock tracked only),
 * locations: [{id, name, editable}], all_locations_editable, reorder_points }. `editable` says
 * where this staff member may set a point (`stock.edit`; staff limited to a location: their own
 * only, and not the all-locations point). POST /admin/reorder-points checks the same.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const access = staffAccess(req);
  const [everyVariant, locations] = await Promise.all([
    req.scope.resolve(Modules.PRODUCT).listProductVariants(
      { product_id: req.params.id! },
      {
        select: ["id", "title", "sku", "manage_inventory"],
        order: { variant_rank: "ASC", created_at: "ASC" },
      },
    ),
    req.scope
      .resolve(Modules.STOCK_LOCATION)
      .listStockLocations({}, { select: ["id", "name"], order: { name: "ASC" } }),
  ]);
  const variants = everyVariant.filter((v) => v.manage_inventory !== false);
  const points = variants.length
    ? await req.scope
        .resolve<ReorderPointModuleService>(REORDER_POINT_MODULE)
        .listReorderPoints({ variant_id: variants.map((v) => v.id) })
    : [];
  const edit = can(access, "stock.edit");
  res.json({
    variants: variants.map((v) => ({ id: v.id, title: v.title ?? null, sku: v.sku ?? null })),
    locations: locations.map((l) => ({
      id: l.id,
      name: l.name,
      editable: edit && !outsideOwnLocation(access, l.id),
    })),
    all_locations_editable: edit && !outsideOwnLocation(access, ""),
    reorder_points: points.map(pointOf),
  });
}
