import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// deploy.sh's smoke test for admin. (infra/scripts/lib.sh smoke_admin): with the Cloudflare Access
// check on (default) admin. must answer 403, also to a forged token; with ADMIN_ACCESS=off it must
// answer its own login pages and log a warning on every deploy. expect() and log() are stubbed:
// each expectation is printed instead of being requested.

const lib = new URL("../../../infra/scripts/lib.sh", import.meta.url).pathname;

function run(env: Record<string, string>, failing = "") {
  const script = `
    set -euo pipefail
    . "$1"
    expect() { echo "EXPECT $2 $3$4\${5:+ $5 $6}"; [ "$4" != "$FAIL" ]; }
    log() { echo "LOG $*"; }
    smoke_admin v1 && echo RESULT ok || echo RESULT failed`;
  const res = spawnSync("bash", ["-c", script, "smoke", lib], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      DOMAIN: "shop.test",
      FAIL: failing,
      ...env,
    } as unknown as NodeJS.ProcessEnv,
  });
  expect(res.stderr).toBe("");
  return res.stdout.trim().split("\n");
}

describe("smoke_admin (deploy.sh)", () => {
  const onModes: Record<string, string>[] = [
    {},
    { ADMIN_ACCESS: "on" },
    { ADMIN_ACCESS: "Off" },
    { ADMIN_ACCESS: "" },
  ];
  for (const env of onModes) {
    it(`expects 403 everywhere while Access is on (${JSON.stringify(env)})`, () => {
      expect(run(env)).toEqual([
        "EXPECT 403 admin.shop.test/app",
        "EXPECT 403 admin.shop.test/cms",
        "EXPECT 403 admin.shop.test/app --header Cf-Access-Jwt-Assertion: smoke.test.token",
        "EXPECT 403 admin.shop.test/cms --header Cf-Access-Jwt-Assertion: smoke.test.token",
        "RESULT ok",
      ]);
    });
  }

  it("with ADMIN_ACCESS=off: warns, expects the login pages and robots.txt, skips the token checks", () => {
    const out = run({ ADMIN_ACCESS: "off", COMPOSE_PROFILES: "storefront,cms" });
    expect(out[0]).toMatch(/^LOG .*⚠.*admin\.shop\.test is NOT behind Cloudflare Access/);
    expect(out.slice(2)).toEqual([
      "EXPECT 200|301|302|307|308 admin.shop.test/app",
      "EXPECT 200|301|302|303|307|308 admin.shop.test/cms",
      "EXPECT 200 admin.shop.test/robots.txt",
      "EXPECT 404 admin.shop.test/static/private-smoke-test.csv",
      "RESULT ok",
    ]);
    expect(out.join("\n")).not.toContain("Cf-Access-Jwt-Assertion");
  });

  it("with ADMIN_ACCESS=off and no CMS: /cms is not checked", () => {
    const out = run({ ADMIN_ACCESS: "off", COMPOSE_PROFILES: "storefront" });
    expect(out.some((l) => l.includes("/cms"))).toBe(false);
  });

  it("fails when any admin expectation fails, in both modes", () => {
    expect(run({}, "/cms").at(-1)).toBe("RESULT failed");
    expect(run({ ADMIN_ACCESS: "off" }, "/robots.txt").at(-1)).toBe("RESULT failed");
  });
});
