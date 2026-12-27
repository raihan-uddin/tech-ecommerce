import { readFileSync } from "node:fs";
import { listClients } from "@technova/clients";
import type { NextConfig } from "next";
import { describe, expect, it, vi } from "vitest";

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
    expect(admin).toMatch(
      /handle @cms \{\s*import next_internal\s*import upstream storefront-cms:3000\s*\}/,
    );
  });

  it("Medusa's admin keeps its paths, and they do not overlap the CMS", () => {
    const medusa = /^\s*@medusa_admin path (.+)$/m.exec(admin)?.[1]?.split(/\s+/) ?? [];
    expect(medusa).toEqual(expect.arrayContaining(["/app", "/app/*", "/admin/*"]));
    expect(medusa.some((p) => p.startsWith("/cms") || p.startsWith("/_next"))).toBe(false);
  });

  it("Medusa's security headers apply to Medusa's paths only, never to the CMS", () => {
    // Set for the whole host, Caddy would replace the CMS app's strict CSP with Medusa's loose one.
    expect(admin).not.toMatch(/^\t(?:import security_headers|import medusa_headers)/m);
    const handle = (name: string) => {
      const start = admin.indexOf(`handle ${name} {`);
      return admin.slice(start, admin.indexOf("\n\t}", start));
    };
    expect(handle("@medusa_admin")).toMatch(/import medusa_headers/);
    expect(handle("/")).toMatch(/import medusa_headers/);
    expect(handle("@cms")).not.toMatch(/headers/);
    expect(caddyfile).toMatch(/\(medusa_headers\) \{\s*import security_headers "/);
  });

  it("the shop's storefront container is never the CMS upstream", () => {
    expect(admin).not.toMatch(/upstream storefront:3000/);
  });

  it("only the admin host takes bodies as large as a photo", async () => {
    expect(shop).toMatch(/^\trequest_body @no_length \{\s*max_size 10MiB\s*\}$/m);
    expect(shop).toContain("int({header.Content-Length}) > 10485760");
    // It would keep every error of the shop, such as a 502, out of the error log.
    expect(shop).not.toMatch(/^\s*handle_errors/m);
    // Nothing on the CMS's host or the backend's: photos and the import file keep their limits.
    expect(admin).not.toMatch(/request_body/);
    expect(site("http://api.{$DOMAIN}:8080")).not.toMatch(/request_body/);
    vi.stubEnv("CLIENT", process.env.CLIENT || listClients()[0]);
    const { default: config } = await import("../next.config.ts");
    vi.unstubAllEnvs();
    expect((config as NextConfig).experimental?.proxyClientMaxBodySize).toBe("32mb");
  });

  it("there is no separate cms. host any more", () => {
    expect(caddyfile).not.toMatch(/http:\/\/cms\./);
  });
});
