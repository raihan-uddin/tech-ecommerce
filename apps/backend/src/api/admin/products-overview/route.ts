import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import {
  inTab,
  loadOverview,
  matchesSearch,
  OVERVIEW_TABS,
  STOCK_TABS,
  tabCounts,
} from "../../../lib/products-overview";
import { can, staffAccess } from "../../../lib/rbac/guard";

const OverviewQuery = z.object({
  tab: z.enum(OVERVIEW_TABS).default("all"),
  q: z.string().max(100).default(""),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * GET /admin/products-overview (`catalogue.view`, issue 306): products by name with content,
 * SEO, photo and stock flags.
 * Query: tab (all | published | draft | low_stock | out_of_stock | missing_seo | missing_content
 * | needs_photo | noindex), q (name, handle or SKU), limit, offset.
 * → { products, count, offset, limit, counts (per tab, for this search), stock }.
 * Stock states and the two stock tabs are only for roles with `stock.view` (`stock: false`
 * otherwise; asking for a stock tab is then 403).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = OverviewQuery.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
  }
  const { tab, q, limit, offset } = parsed.data;
  const stock = can(staffAccess(req), "stock.view");
  if (!stock && STOCK_TABS.includes(tab)) {
    throw new MedusaError(MedusaError.Types.FORBIDDEN, "Your role does not allow this.");
  }
  const found = (await loadOverview(req.scope, stock)).filter((r) => matchesSearch(r, q));
  const rows = found.filter((r) => inTab(r, tab));
  res.json({
    products: rows.slice(offset, offset + limit),
    count: rows.length,
    offset,
    limit,
    counts: tabCounts(
      found,
      OVERVIEW_TABS.filter((t) => stock || !STOCK_TABS.includes(t)),
    ),
    stock,
  });
}
