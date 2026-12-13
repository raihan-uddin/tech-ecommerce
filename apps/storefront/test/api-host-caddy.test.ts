import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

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
