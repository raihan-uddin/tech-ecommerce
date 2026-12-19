import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// deploy.sh and ADMIN_ACCESS (infra/scripts/lib.sh):
// - smoke_admin: with the Cloudflare Access check on (default) admin. answers 403, also to a forged
//   token; with ADMIN_ACCESS=off Medusa's admin answers its own login and a warning is logged on
//   every deploy, while the CMS stays at 403 in both modes (security review of #1474, M1).
//   expect() and log() are stubbed: each expectation is printed instead of being requested.
// - admin_off_problem: refuses ADMIN_ACCESS=off without the MFA key, while the CMS has no account
//   (review L3), or while a staff account has no two-factor unless ADMIN_ACCESS_ALLOW_NO_MFA=yes.

const lib = new URL("../../../infra/scripts/lib.sh", import.meta.url).pathname;

function bash(script: string, env: Record<string, string>) {
  const res = spawnSync("bash", ["-c", `set -euo pipefail\n. "$1"\n${script}`, "t", lib], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      DOMAIN: "shop.test",
      ...env,
    } as unknown as NodeJS.ProcessEnv,
  });
  expect(res.stderr).toBe("");
  return res.stdout.trim().split("\n");
}

const smoke = (env: Record<string, string>, failing = "") =>
  bash(
    `expect() { echo "EXPECT $2 $3$4\${5:+ $5 $6}"; [ "$4" != "$FAIL" ]; }
    log() { echo "LOG $*"; }
    smoke_admin v1 && echo RESULT ok || echo RESULT failed`,
    { FAIL: failing, ...env },
  );

const CMS = [
  "EXPECT 403 admin.shop.test/cms",
  "EXPECT 403 admin.shop.test/cms --header Cf-Access-Jwt-Assertion: smoke.test.token",
];

describe("smoke_admin (deploy.sh)", () => {
  const onModes: Record<string, string>[] = [
    {},
    { ADMIN_ACCESS: "on" },
    { ADMIN_ACCESS: "Off" },
    { ADMIN_ACCESS: "" },
  ];
  for (const env of onModes) {
    it(`expects 403 everywhere while Access is on (${JSON.stringify(env)})`, () => {
      expect(smoke(env)).toEqual([
        "EXPECT 403 admin.shop.test/app",
        "EXPECT 403 admin.shop.test/app --header Cf-Access-Jwt-Assertion: smoke.test.token",
        ...CMS,
        "RESULT ok",
      ]);
    });
  }

  it("with ADMIN_ACCESS=off: warns, expects Medusa's login and robots.txt, the CMS still 403", () => {
    const out = smoke({ ADMIN_ACCESS: "off" });
    expect(out[0]).toMatch(/^LOG .*⚠.*admin\.shop\.test\/app is NOT behind Cloudflare Access/);
    expect(out.slice(2)).toEqual([
      "EXPECT 200|301|302|307|308 admin.shop.test/app",
      "EXPECT 200 admin.shop.test/robots.txt",
      "EXPECT 404 admin.shop.test/static/private-smoke-test.csv",
      ...CMS,
      "RESULT ok",
    ]);
  });

  it("fails when any admin expectation fails, in both modes", () => {
    expect(smoke({}, "/cms").at(-1)).toBe("RESULT failed");
    expect(smoke({ ADMIN_ACCESS: "off" }, "/cms").at(-1)).toBe("RESULT failed");
    expect(smoke({ ADMIN_ACCESS: "off" }, "/robots.txt").at(-1)).toBe("RESULT failed");
  });
});

describe("admin_off_problem (deploy.sh, before ADMIN_ACCESS=off goes out)", () => {
  const check = (env: Record<string, string>, users: string, noMfa = "0") =>
    bash(`admin_off_problem "${users}" "${noMfa}" && echo GO || echo STOP`, env);
  const off = { ADMIN_ACCESS: "off", AUTH_MFA_ENCRYPTION_KEY: "k".repeat(64) };

  it("never stops a deploy with Access on", () => {
    expect(check({}, "", "")).toEqual(["GO"]);
    expect(check({ COMPOSE_PROFILES: "storefront,cms" }, "0", "7")).toEqual(["GO"]);
  });

  it("stops without AUTH_MFA_ENCRYPTION_KEY", () => {
    const out = check({ ADMIN_ACCESS: "off" }, "3");
    expect(out.at(-1)).toBe("STOP");
    expect(out[0]).toMatch(/AUTH_MFA_ENCRYPTION_KEY/);
  });

  it("stops while the CMS runs with no account, or its accounts could not be counted", () => {
    for (const users of ["0", "", "ERROR"]) {
      const out = check({ ...off, COMPOSE_PROFILES: "storefront,cms" }, users);
      expect([users, out.at(-1)]).toEqual([users, "STOP"]);
      expect(out[0]).toMatch(/CMS has no account/);
    }
  });

  it("stops while any staff account has no two-factor, or the count is unknown", () => {
    for (const [noMfa, said] of [
      ["2", /2 staff account\(s\) have no two-factor/],
      ["", /an unknown number of staff/],
      ["ERROR: relation", /an unknown number of staff/],
    ] as const) {
      const out = check(off, "", noMfa);
      expect([noMfa, out.at(-1)]).toEqual([noMfa, "STOP"]);
      expect(out[0]).toMatch(said);
      expect(out[0]).toMatch(/ADMIN_ACCESS_ALLOW_NO_MFA=yes/);
    }
  });

  it("goes ahead without two-factor only with ADMIN_ACCESS_ALLOW_NO_MFA=yes, and says so loudly", () => {
    const out = check({ ...off, ADMIN_ACCESS_ALLOW_NO_MFA: "yes" }, "", "2");
    expect(out).toEqual([
      "⚠⚠⚠ ADMIN_ACCESS_ALLOW_NO_MFA=yes: admin. is open to the internet while 2 staff account(s) have no two-factor sign-in",
      "GO",
    ]);
    for (const v of ["YES", "true", "1", ""]) {
      expect(check({ ...off, ADMIN_ACCESS_ALLOW_NO_MFA: v }, "", "2").at(-1)).toBe("STOP");
    }
  });

  it("goes ahead with the key, a CMS account and every staff account on two-factor", () => {
    expect(check({ ...off, COMPOSE_PROFILES: "storefront,cms" }, "1", "0")).toEqual(["GO"]);
    expect(check({ ...off, COMPOSE_PROFILES: "storefront" }, "", "0")).toEqual(["GO"]);
  });
});
