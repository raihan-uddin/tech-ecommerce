import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The public API host (api.<domain>) in infra/caddy/Caddyfile. Customer auth is POST only (#213),
// and Google and Facebook sign-in (#920) are closed: the storefront server calls those routes over the Docker
// network, the browser never does.

const caddyfile = readFileSync(new URL("../../../infra/caddy/Caddyfile", import.meta.url), "utf8");
const start = caddyfile.indexOf("http://api.{$DOMAIN}:8080 {");
const api = caddyfile.slice(start, caddyfile.indexOf("\n}\n", start));

describe("api host: customer auth", () => {
  it("closes every Google and Facebook sign-in path, before Medusa is proxied", () => {
    const line = /^\s*@social_auth path (.+)$/m.exec(api)?.[1]?.split(" ");
    expect(line).toEqual([
      "/auth/customer/google",
      "/auth/customer/google/*",
      "/auth/customer/facebook",
      "/auth/customer/facebook/*",
    ]);
    expect(api).toMatch(/handle @social_auth \{\s*respond 404\s*\}/);
    expect(api.indexOf("handle @social_auth")).toBeLessThan(api.indexOf("handle @medusa"));
  });

  it("Meta's data-deletion callback is reachable (under /hooks/)", () => {
    expect(api).toMatch(/@medusa path [^\n]*\/hooks\/\*/);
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
