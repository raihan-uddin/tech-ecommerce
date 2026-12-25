import type { MedusaContainer } from "@medusajs/framework/types";
import type { StaffAccess } from "../../modules/staff-rbac/service";
import { satisfies } from "./guard";
import { findRule, paramsOf, resolveNeed } from "./route-table";

/**
 * Admin menu link → the request(s) its page cannot work without (checked in a browser against
 * the dashboard: the Store page, for one, needs the price preferences). A link with a request
 * the route table refuses for a role is hidden from that role's menu, so nobody is offered a
 * page that can only say "no access". Links not listed here (Regions, Profile …) are open to
 * every signed-in staff member.
 */
export const MENU_PAGES: Record<string, string | string[]> = {
  "/orders": "/admin/orders",
  "/order-queue": "/admin/order-queue",
  "/cash-on-delivery": "/admin/cod-cash",
  "/shipments": "/admin/shipments",
  "/draft-orders": ["/admin/draft-orders", "/admin/customers"],
  "/products": "/admin/products",
  "/products-overview": "/admin/products-overview",
  "/attributes": "/admin/attributes",
  "/comparisons": "/admin/comparisons",
  "/collections": "/admin/collections",
  "/categories": "/admin/product-categories",
  "/brands": "/admin/brands",
  "/media": "/admin/media",
  "/redirects": "/admin/redirects",
  "/home-banners": "/admin/home-banners/defaults",
  "/campaign-pages": "/admin/settings/campaign_pages",
  "/shop-by-need": "/admin/shop-by-need/defaults",
  "/builder-rules": ["/admin/settings/builder", "/admin/builder/variants"],
  "/seo": "/admin/seo/indexnow",
  "/inventory": "/admin/inventory-items",
  "/stock-by-location": "/admin/stock-by-location",
  "/stock-count": "/admin/stock-count/template",
  "/reservations": "/admin/reservations",
  "/customers": "/admin/customers",
  "/customer-groups": "/admin/customer-groups",
  "/promotions": "/admin/promotions",
  "/campaigns": "/admin/campaigns",
  "/price-lists": "/admin/price-lists",
  "/demand": "/admin/demand/summary",
  "/reviews": "/admin/reviews",
  "/settings/store": "/admin/price-preferences",
  "/settings/users": "/admin/users",
  "/settings/business": "/admin/settings/business",
  "/settings/notifications": "/admin/settings/notifications",
  "/settings/theme": "/admin/settings/theme",
  "/settings/staff-roles": "/admin/staff",
  "/settings/activity-log": "/admin/audit",
  "/settings/sign-in-log": "/admin/sign-in-log",
  "/settings/system-status": "/admin/system-status",
  "/settings/tax-regions": "/admin/tax-regions",
  "/settings/return-reasons": "/admin/return-reasons",
  "/settings/refund-reasons": "/admin/refund-reasons",
  "/settings/sales-channels": "/admin/sales-channels",
  "/settings/product-types": "/admin/product-types",
  "/settings/product-tags": "/admin/product-tags",
  "/settings/locations": "/admin/stock-locations",
  "/settings/publishable-api-keys": "/admin/api-keys",
  "/settings/secret-api-keys": "/admin/api-keys",
  "/settings/workflows": "/admin/workflows-executions",
  "/settings/translations": "/admin/translations",
};

/** The menu links `access` cannot open. Hiding only: the guard still checks every request. */
export async function hiddenMenu(access: StaffAccess, scope: MedusaContainer): Promise<string[]> {
  const hidden: string[] = [];
  for (const [link, apis] of Object.entries(MENU_PAGES)) {
    for (const api of [apis].flat()) {
      const rule = findRule("GET", api);
      const need = rule
        ? await resolveNeed(rule.need, { body: {}, params: paramsOf(rule.path, api), scope })
        : { owner: true as const };
      if (satisfies(access, need)) continue;
      hidden.push(link);
      break;
    }
  }
  return hidden;
}
