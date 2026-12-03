import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { stripCost } from "../guard";
import { findRule, resolveNeed, ROUTE_TABLE } from "../route-table";

const ADMIN_API = join(__dirname, "../../../api/admin");

/** Every route file under src/api/admin as `METHOD /admin/path` (Medusa's file routing). */
function customAdminRoutes(dir = ADMIN_API): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return customAdminRoutes(full);
    if (!/^route\.[jt]s$/.test(name)) return [];
    const path =
      "/admin/" +
      relative(ADMIN_API, dir)
        .split(sep)
        .map((s) => s.replace(/^\[(.+)\]$/, ":$1"))
        .join("/");
    const methods = [
      ...readFileSync(full, "utf8").matchAll(
        /export (?:async )?(?:function|const) (GET|POST|PUT|PATCH|DELETE)\b/g,
      ),
    ].map((m) => m[1]);
    return methods.map((m) => `${m} ${path}`);
  });
}

describe("admin route table (#284)", () => {
  it("CI check: every custom admin route has its own exact rule", () => {
    const routes = customAdminRoutes();
    expect(routes.length).toBeGreaterThan(0);
    const unmapped = routes.filter((r) => {
      const [method, path] = r.split(" ") as [string, string];
      return !ROUTE_TABLE.some(
        (rule) =>
          rule.path === path && (rule.methods === "*" || rule.methods.includes(method as "GET")),
      );
    });
    expect(unmapped).toEqual([]);
  });

  it("unmapped routes have no rule (the guard then allows the Owner only)", () => {
    expect(findRule("GET", "/admin/api-keys")).toBeUndefined();
    expect(findRule("POST", "/admin/promotions")).toBeUndefined();
    expect(findRule("GET", "/admin/workflows-executions/x")).toBeUndefined();
    expect(findRule("GET", "/admin/something-new")).toBeUndefined();
  });

  it("maps core routes to the matrix keys", () => {
    const need = (m: string, p: string, body?: unknown) => resolveNeed(findRule(m, p)!.need, body);
    expect(need("GET", "/admin/products")).toEqual({ all: ["catalogue.view"] });
    expect(need("GET", "/admin/products/prod_1/variants")).toEqual({ all: ["catalogue.view"] });
    expect(need("DELETE", "/admin/products/prod_1")).toEqual({ all: ["catalogue.edit"] });
    expect(need("POST", "/admin/products/export")).toEqual({ all: ["catalogue.view"] });
    expect(need("POST", "/admin/orders/o_1/fulfillments/f_1/shipments")).toEqual({
      all: ["orders.fulfil"],
    });
    expect(need("POST", "/admin/orders/o_1/cancel")).toEqual({ all: ["orders.edit"] });
    expect(need("POST", "/admin/payments/p_1/refund")).toEqual({ all: ["refunds.create"] });
    expect(need("POST", "/admin/customers/export")).toEqual({ all: ["customers.export"] });
    expect(need("DELETE", "/admin/customers/c_1")).toEqual({ owner: true });
    expect(need("POST", "/admin/tax-rates/t_1")).toEqual({ all: ["settings.edit"] });
    expect(need("GET", "/admin/users/me")).toEqual({ signedIn: true });
    expect(need("GET", "/admin/users/me/")).toEqual({ signedIn: true });
  });

  it("product text and media need edit_content; anything else needs catalogue.edit", () => {
    const rule = findRule("POST", "/admin/products/prod_1")!;
    expect(resolveNeed(rule.need, { description: "x", title: "y" })).toEqual({
      any: ["catalogue.edit_content", "catalogue.edit"],
    });
    expect(resolveNeed(rule.need, { description: "x", status: "published" })).toEqual({
      all: ["catalogue.edit"],
    });
    expect(resolveNeed(rule.need, {})).toEqual({ all: ["catalogue.edit"] });
  });
});

describe("cost filter (#285)", () => {
  it("removes cost and margin fields at any depth and keeps everything else", () => {
    const at = new Date();
    expect(
      stripCost({
        pricing: { amount: 5000, cost_amount: 4200, margin_pct: 16, at },
        list: [{ id: "v", variant_cost: { cost_amount: 1 }, margin: 2, title: "t" }],
      }),
    ).toEqual({ pricing: { amount: 5000, at }, list: [{ id: "v", title: "t" }] });
  });
});
