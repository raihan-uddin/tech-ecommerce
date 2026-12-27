import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// In production Caddy answers 404 for /api/* on the shop host, except the paths in its
// @public_api allow-list (infra/caddy/Caddyfile). A storefront route the browser calls but Caddy
// does not list works in every test and breaks only in production, so every route under
// src/app/api must be named here, and the public ones must pass Caddy's pattern.

/** Called from outside, mostly by the browser: must be in Caddy's @public_api. `[id]` etc. stand for one segment. */
const PUBLIC = [
  "/api/cart/summary",
  // Where a page sends a shopper whose cart is another customer's (lib/cart.ts pageCart).
  "/api/cart/renew",
  "/api/search/suggest",
  "/api/not-found",
  "/api/account/orders/[id]/invoice",
  // The customer's own quotation PDF (issue 925).
  "/api/account/quotations/[id]/pdf",
  "/api/wishlist",
  "/api/builder/quote",
  // The builder's anonymous insights counter (issue 569).
  "/api/builder/metrics",
  // An admin's theme preview link and the preview bar's Exit (issue 358).
  "/api/theme-preview",
  "/api/theme-preview/exit",
  // A staff member's CMS draft preview link and its bar's Exit (issue 580).
  "/api/cms-preview",
  "/api/cms-preview/exit",
  // The desktop mega menu's columns, per locale (issue 1455).
  "/api/mega-menu/[locale]",
  // The compare tray's product names and categories (issue 152).
  "/api/compare",
  // A mail app's one-click unsubscribe (issue 1738).
  "/api/email-opt-out",
  // The uptime check: `ok` or `unavailable`, nothing else (issue 1872).
  "/api/status",
  // The Meta Conversions API relay (issue 558): the browser's copy of a pixel event.
  "/api/meta/events",
];
/**
 * Called over the Docker network only (the backend) or inside the container (the healthcheck):
 * must NOT be reachable through Caddy.
 */
const INTERNAL = ["/api/revalidate", "/api/health"];

const root = new URL("../../../", import.meta.url).pathname;
const apiDir = join(root, "apps/storefront/src/app/api");

function routes(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return routes(path);
    if (!/^route\.tsx?$/.test(entry.name)) return [];
    return [`/api/${relative(apiDir, dir).split(sep).join("/")}`];
  });
}

const caddyfile = readFileSync(join(root, "infra/caddy/Caddyfile"), "utf8");
const pattern = /^\s*@public_api path_regexp (\S+)$/m.exec(caddyfile)?.[1];
const publicApi = new RegExp(pattern ?? "(?!)");
/** A real request path for a route: a locale, and any other dynamic segment an id as Medusa makes them. */
const sample = (route: string) =>
  route.replace("[locale]", "bn").replace(/\[[^\]]+\]/g, "order_01KBX4Z9-abc");

describe("storefront /api routes and Caddy's allow-list", () => {
  it("every route file is listed as public or internal", () => {
    expect(routes(apiDir).sort()).toEqual([...PUBLIC, ...INTERNAL].sort());
  });

  it("Caddy lets every public route through, and nothing else under /api", () => {
    expect(pattern).toBeDefined();
    for (const route of PUBLIC)
      expect([route, publicApi.test(sample(route))]).toEqual([route, true]);
    for (const path of [
      ...INTERNAL,
      "/api",
      "/api/",
      "/api/users/login",
      "/api/graphql",
      "/api/cart/summary/x",
      "/api/status/x",
      "/api/account/orders/a/b/invoice",
      "/api/account/orders/../revalidate/invoice",
      "/api/mega-menu/xx",
      "/api/mega-menu/en/x",
    ]) {
      expect([path, publicApi.test(path)]).toEqual([path, false]);
    }
  });

  it("the allow-listed block comes before the block that answers 404 for /api", () => {
    expect(caddyfile.indexOf("handle @public_api")).toBeGreaterThan(-1);
    expect(caddyfile.indexOf("handle @public_api")).toBeLessThan(
      caddyfile.indexOf("handle @not_public"),
    );
  });
});
