import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Responses must not name the software behind the shop (Via, X-Powered-By) or carry Next.js's
// internal headers (x-middleware-rewrite, x-nextjs-*). infra/caddy/Caddyfile removes them at the
// edge. This reads the file only (which hosts use the rules); maintenance-caddy.test.ts sends
// requests through the real Caddy image where Docker is available, and the check on a live host
// is in docs/runbooks/deploy.md ("After the deploy").

const caddyfile = readFileSync(new URL("../../../infra/caddy/Caddyfile", import.meta.url), "utf8");
const block = (opening: string) => {
  const start = caddyfile.indexOf(`${opening} {`);
  expect(start, opening).toBeGreaterThan(-1);
  return caddyfile.slice(start, caddyfile.indexOf("\n}\n", start));
};
const hosts = ["www.", "", "api.", "admin."].map((sub) => block(`http://${sub}{$DOMAIN}:8080`));

describe("internal response headers in Caddy", () => {
  it("every host drops Server, Via and X-Powered-By", () => {
    const common = block("(common)");
    for (const name of ["Server", "Via", "X-Powered-By"]) {
      expect(common).toMatch(new RegExp(`^\\t\\t-${name}$`, "m"));
    }
    for (const host of hosts) expect(host).toMatch(/^\timport common$/m);
  });

  it("Next's internal headers go from everything except its own router's requests", () => {
    const next = block("(next_internal)");
    expect(next).toMatch(/^\t\t-X-Middleware-Rewrite$/m);
    expect(next).toMatch(/^\t\t-X-Nextjs-Cache$/m);
    // The browser router reads some x-nextjs-* on RSC and server action responses: kept there.
    expect(next).toMatch(
      /@not_next_router \{\s*not header RSC \*\s*not header Next-Action \*\s*\}/,
    );
    expect(next).toMatch(/^\theader @not_next_router -X-Nextjs-\*$/m);
    // Response headers only: nothing sent to the app is touched.
    expect(next).not.toMatch(/request_header|header_up/);
  });

  it("both Next.js upstreams (the shop and the CMS) use it", () => {
    expect(hosts[1]).toMatch(/^\timport next_internal$/m);
    expect(hosts[3]).toMatch(/handle @cms \{\s*import next_internal\s/);
  });
});
