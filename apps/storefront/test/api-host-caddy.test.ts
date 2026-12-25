import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "../src/lib/security-headers.ts";

// The public API host (api.<domain>) in infra/caddy/Caddyfile. Customer auth is POST only (#213),
// and Google sign-in (#920) is closed: the storefront server calls those routes over the Docker
// network, the browser never does.

const caddyfile = readFileSync(new URL("../../../infra/caddy/Caddyfile", import.meta.url), "utf8");
const start = caddyfile.indexOf("http://api.{$DOMAIN}:8080 {");
const api = caddyfile.slice(start, caddyfile.indexOf("\n}\n", start));

describe("api host: customer auth", () => {
  it("closes every Google sign-in path, before Medusa is proxied", () => {
    expect(api).toMatch(
      /^\s*@google_auth path \/auth\/customer\/google \/auth\/customer\/google\/\*$/m,
    );
    expect(api).toMatch(/handle @google_auth \{\s*respond 404\s*\}/);
    expect(api.indexOf("handle @google_auth")).toBeLessThan(api.indexOf("handle @medusa"));
  });

  it("other customer auth stays POST (and OPTIONS) only", () => {
    expect(api).toMatch(
      /@customer_auth_not_post \{\s*path \/auth\/customer\/\*\s*not method POST OPTIONS\s*\}/,
    );
    expect(api.indexOf("handle @customer_auth_not_post")).toBeLessThan(
      api.indexOf("handle @medusa"),
    );
  });
});

describe("api host: storefront-only Store routes", () => {
  const raw = /^\s*@internal path_regexp (\S+)$/m.exec(api)?.[1] ?? "";
  // Caddy's Go regexp spells case-insensitive as a (?i) prefix; JavaScript as the "i" flag.
  const internal = new RegExp(raw.replace(/^\(\?i\)/, ""), raw.startsWith("(?i)") ? "i" : "");

  it("closes the redirect list, the 404 log and the theme preview, also with a trailing slash", () => {
    for (const path of [
      "/store/redirects",
      "/store/redirects/",
      "/store/not-found",
      "/store/not-found/",
      "/store/email-opt-out",
      "/store/email-opt-out/",
      "/store/builder/metrics",
      "/store/builder/metrics/",
      "/store/meta/events",
      "/store/meta/events/",
      "/store/theme/preview",
      "/store/theme/preview/",
      "/store/Theme/Preview",
      "/store/theme/preview/session",
      "/store/theme/preview/session/",
    ])
      expect([path, internal.test(path)]).toEqual([path, true]);
    for (const path of [
      "/store/products",
      "/store/theme",
      "/store/redirects-x",
      "/store/settings/storefront",
    ])
      expect([path, internal.test(path)]).toEqual([path, false]);
    expect(api.indexOf("handle @internal")).toBeLessThan(api.indexOf("handle @medusa"));
  });
});

describe("api host: theme preview token (issue 1423)", () => {
  it("drops x-theme-preview-token from every request proxied to Medusa", () => {
    const medusa = api.slice(api.indexOf("handle @medusa {"));
    const block = medusa.slice(0, medusa.indexOf("\n\t}"));
    expect(block).toMatch(/^\s*request_header -x-theme-preview-token$/m);
    expect(block.indexOf("request_header -x-theme-preview-token")).toBeLessThan(
      block.indexOf("import upstream medusa-server:9000"),
    );
  });
});

describe("search (issue 1723)", () => {
  it("has no way in from outside: Caddy never passes anything to Meilisearch", () => {
    expect(caddyfile).not.toMatch(/upstream meilisearch|meilisearch:7700|multi-search/);
  });

  it("is asked by the storefront server only, and pages may only call their own host", () => {
    const source = (path: string) =>
      readFileSync(new URL(`../src/lib/${path}`, import.meta.url), "utf8");
    // `server-only` stops the build when a browser component imports it.
    for (const path of ["search.ts", "env.ts"])
      expect(source(path)).toMatch(/^import "server-only";/);
    const connect = contentSecurityPolicy(["shop.test"]).match(/connect-src [^;]+/)![0];
    expect(connect).toMatch(/^connect-src 'self' /);
    expect(connect).not.toContain("shop.test");
  });
});
