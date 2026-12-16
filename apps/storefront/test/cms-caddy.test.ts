import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Where the CMS is served (owner, 16 Dec 2026; issue 1303): Payload's admin at /cms and its REST
// API at /cms/api on admin.<domain>, behind the same Cloudflare Access check as Medusa's admin,
// and never on the shop host. infra/caddy/Caddyfile is the only router in front of the apps.

const caddyfile = readFileSync(new URL("../../../infra/caddy/Caddyfile", import.meta.url), "utf8");
const site = (address: string) => {
  const start = caddyfile.indexOf(`${address} {`);
  expect(start, address).toBeGreaterThan(-1);
  return caddyfile.slice(start, caddyfile.indexOf("\n}\n", start));
};
const shop = site("http://{$DOMAIN}:8080");
const admin = site("http://admin.{$DOMAIN}:8080");

describe("CMS routing in Caddy", () => {
  it("the shop host answers 404 for /cms*, /admin* and /api* before anything reaches the app", () => {
    const line = /^\s*@not_public path (.+)$/m.exec(shop)?.[1]?.split(/\s+/);
    expect(line).toEqual(
      expect.arrayContaining(["/cms", "/cms/*", "/admin", "/admin/*", "/api", "/api/*"]),
    );
    expect(shop).toMatch(/handle @not_public \{\s*respond 404\s*\}/);
    expect(shop.indexOf("handle @not_public")).toBeLessThan(shop.lastIndexOf("handle {"));
  });

  it("the admin host checks Cloudflare Access, then sends /cms and Next's files to the CMS container", () => {
    expect(admin).toMatch(/^\s*import cloudflare_access$/m);
    expect(admin.indexOf("import cloudflare_access")).toBeLessThan(admin.indexOf("handle"));
    expect(admin).toMatch(/^\s*@cms path \/cms \/cms\/\* \/_next\/\*$/m);
    expect(admin).toMatch(/handle @cms \{\s*import upstream storefront-cms:3000\s*\}/);
  });

  it("Medusa's admin keeps its paths, and they do not overlap the CMS", () => {
    const medusa = /^\s*@medusa_admin path (.+)$/m.exec(admin)?.[1]?.split(/\s+/) ?? [];
    expect(medusa).toEqual(expect.arrayContaining(["/app", "/app/*", "/admin/*"]));
    expect(medusa.some((p) => p.startsWith("/cms") || p.startsWith("/_next"))).toBe(false);
  });

  it("the shop's storefront container is never the CMS upstream", () => {
    expect(admin).not.toMatch(/upstream storefront:3000/);
  });

  it("there is no separate cms. host any more", () => {
    expect(caddyfile).not.toMatch(/http:\/\/cms\./);
  });
});
