import type { StaffAccess } from "../../modules/staff-rbac/service";
import { satisfies } from "./guard";
import { findRule } from "./route-table";

/**
 * Admin menu link → the list request its page makes first. A link whose request the route table
 * refuses for a role is hidden from that role's menu, so nobody is offered a page that can only
 * say "no access". Links not listed here (Store, Regions, Profile …) are open to every
 * signed-in staff member.
 */
export const MENU_PAGES: Record<string, string> = {
  "/orders": "/admin/orders",
  "/products": "/admin/products",
  "/collections": "/admin/collections",
  "/categories": "/admin/product-categories",
  "/brands": "/admin/brands",
  "/inventory": "/admin/inventory-items",
  "/reservations": "/admin/reservations",
  "/customers": "/admin/customers",
  "/customer-groups": "/admin/customer-groups",
  "/promotions": "/admin/promotions",
  "/campaigns": "/admin/campaigns",
  "/price-lists": "/admin/price-lists",
  "/demand": "/admin/demand/summary",
  "/settings/users": "/admin/users",
  "/settings/staff-roles": "/admin/staff",
  "/settings/activity-log": "/admin/audit",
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
export function hiddenMenu(access: StaffAccess): string[] {
  return Object.entries(MENU_PAGES)
    .filter(([, api]) => {
      const need = findRule("GET", api)?.need ?? { owner: true as const };
      // A rule decided per request is left visible: the page itself explains a refusal.
      return !("check" in need) && !satisfies(access, need);
    })
    .map(([link]) => link);
}
