import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import {
  ALSO_FILTERS,
  getOverviewRows,
  OVERVIEW_TABS,
  queryOverview,
  STOCK_TABS,
  withoutPrices,
  withoutVariants,
  withVariantCosts,
  type OverviewTab,
} from "../../../lib/products-overview";
import { can, staffAccess } from "../../../lib/rbac/guard";

// A Medusa id (`brand_…`, `pcat_…`): letters, digits and underscores.
const Id = z
  .string()
  .regex(/^[A-Za-z0-9_]{1,64}$/)
  .optional();

const OverviewQuery = z.object({
  tab: z.enum(OVERVIEW_TABS).default("all"),
  q: z.string().max(100).default(""),
  // Comma-separated extra filters, all of which must hold: `also=draft,missing_seo`.
  also: z
    .string()
    .max(200)
    .default("")
    .transform((v) => v.split(",").filter(Boolean))
    .pipe(
      z.array(z.enum(ALSO_FILTERS as [OverviewTab, ...OverviewTab[]])).max(ALSO_FILTERS.length),
    ),
  // Issue 2370: one product, for the new admin's product screen.
  id: Id,
  // Issue 2302: one brand, one category; sub-categories are included unless `subcats=no`.
  brand: Id,
  category: Id,
  subcats: z.enum(["yes", "no"]).default("yes"),
  // Issue 2329: each product's variants with what customers pay (`prices.view`).
  variants: z.enum(["true", "false"]).default("false"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * GET /admin/products-overview (`catalogue.view`, issue 306): products by name with content,
 * SEO, photo and stock flags.
 * Query: tab (all | published | draft | in_stock | low_stock | out_of_stock | stock_not_counted | no_price
 * | no_category | missing_seo | missing_content | unique_content | distributor_copy | needs_photo | noindex | needs_check | possible_duplicates), also (comma-separated extra filters from the same list, all must
 * hold, e.g. `draft,missing_seo`), q (every word in the name, handle or a SKU), id (one product, issue 2370), brand (a brand id), category (a
 * category id; its sub-categories too unless `subcats=no`, issue 2302), variants (`true`: see
 * below), limit, offset.
 * → { products, count, offset, limit, counts (per tab, for this search), stock }. Each product
 * carries `content_status` (unique | distributor_copy | missing, issue 303), and `brand_id` and
 * `brand_name` (null without a brand, issue 2339).
 * Each product also carries its cash price (issue 2312): `price` (the lowest price customers pay
 * of its variants: the region price when set, else the shop price, `readShopPrice().paid` of
 * lib/shop-price, issue 2329), `price_varies` and `call_for_price`, only for roles with
 * `prices.view` (`prices: false` otherwise).
 * With `variants=true` (issue 2329, `prices.view`, 403 otherwise) each product also carries
 * `variants`: [{id, title, sku, paid, call_for_price, shop_amount, region_amount, card_amount,
 * price_updated_at}], `paid` being what customers pay (null when the variant has no price or is
 * call for price), the rest as GET /admin/variants/:id/pricing answers them (issue 2385), without
 * its `special_prices` (issue 2450: only the product screen asks for it), so the
 * new admin's Prices table loads a page in one request. With `cost.view` also `cost_amount`,
 * `margin_pct` and `min_margin_pct` (the response filter strips cost and margin for every other
 * role). Paging stays by product.
 * Stock states, `stock_total` (units over the locations the shop sells from),
 * `stock_by_location` ([{location_id, name, units, sells}]; both null when stock is not counted)
 * and the three stock tabs (in_stock, issue 2329) are only for roles with `stock.view` (`stock: false` otherwise; asking
 * for a stock tab is then 403).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = OverviewQuery.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
  }
  const { tab, q, also, id, brand, category, subcats, limit, offset } = parsed.data;
  const withVariants = parsed.data.variants === "true";
  const access = staffAccess(req);
  const stock = can(access, "stock.view");
  const prices = can(access, "prices.view");
  if ((!stock && [tab, ...also].some((t) => STOCK_TABS.includes(t))) || (!prices && withVariants)) {
    throw new MedusaError(MedusaError.Types.FORBIDDEN, "Your role does not allow this.");
  }
  const started = performance.now();
  // Issue 1076: the rows are reused while the tables they come from are unchanged.
  const { rows, cached } = await getOverviewRows(req.scope, stock);
  const {
    products: page,
    count,
    counts,
  } = queryOverview(rows, {
    tab,
    q,
    also,
    id,
    brand,
    category,
    subcats: subcats === "yes",
    limit,
    offset,
    tabs: OVERVIEW_TABS.filter((t) => stock || !STOCK_TABS.includes(t)),
  });
  const products = !prices
    ? page.map(withoutPrices)
    : !withVariants
      ? page.map(withoutVariants)
      : can(access, "cost.view")
        ? await withVariantCosts(req.scope, page)
        : page;
  // Issue 1076: the time to read, filter and page the whole catalogue, for the "under 1 s" check
  // (browser dev tools → Network → Timing shows it as "overview").
  res.setHeader(
    "Server-Timing",
    `overview;dur=${Math.round(performance.now() - started)};desc="${cached ? "cached" : "read"}"`,
  );
  res.json({ products, count, offset, limit, counts, stock, prices });
}
