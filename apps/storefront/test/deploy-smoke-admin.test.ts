import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// deploy.sh and ADMIN_ACCESS (infra/scripts/lib.sh):
// - smoke_admin: with the Cloudflare Access check on (default) admin. answers 403, also to a forged
//   token; with ADMIN_ACCESS=off Medusa's admin answers its own login and a warning is logged on
//   every deploy, while the CMS stays at 403 in both modes (security review of #1474, M1).
//   expect() and log() are stubbed: each expectation is printed instead of being requested.
// - admin_off_problem: refuses ADMIN_ACCESS=off without the MFA key, while the CMS has no account
//   (review L3), or while a staff account has no two-factor unless ADMIN_ACCESS_ALLOW_NO_MFA=yes.
// - cms_switched_off_note: the reminder when deploy.sh rolls back by itself (issue 1741).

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

// panel.<domain>, the new admin (issue 2308): checked only with the admin profile. Public, no
// Access step (owner, 31 Dec 2026), whatever ADMIN_ACCESS says. compose() stands in for the
// reads through Caddy: robots.txt prints ROBOTS, /login prints HEADERS as busybox wget -S does.
const NO_STORE = "  HTTP/1.1 200 OK\r\n  Cache-Control: no-store\r\n  Content-Type: text/html\r";
const panel = (
  env: Record<string, string>,
  failing = "",
  robots = "User-agent: *\nDisallow: /",
  headers = NO_STORE,
) =>
  bash(
    `expect() { echo "EXPECT $2 $3$4\${5:+ $5 $6}"; [ "$4" != "$FAIL" ]; }
    compose() {
      echo "COMPOSE $*" >&2
      case "$*" in *robots.txt*) printf '%b\n' "$ROBOTS" ;; *) printf '%b\n' "$HEADERS" >&2 ;; esac
    }
    log() { echo "LOG $*"; }
    smoke_panel v1 2>/dev/null && echo RESULT ok || echo RESULT failed`,
    { FAIL: failing, ROBOTS: robots, HEADERS: headers, ...env },
  );

describe("smoke_panel (deploy.sh)", () => {
  it("checks nothing without the admin profile", () => {
    for (const profiles of [
      "",
      "storefront",
      "storefront,cms",
      "administrator",
      "storefront,admins",
    ]) {
      expect([profiles, panel({ COMPOSE_PROFILES: profiles })]).toEqual([profiles, ["RESULT ok"]]);
    }
  });

  for (const profiles of ["admin", "storefront,cms,admin", "admin,storefront"]) {
    it(`expects the sign-in page with no-store and a disallow-all robots.txt (${profiles})`, () => {
      for (const access of [{}, { ADMIN_ACCESS: "on" }, { ADMIN_ACCESS: "off" }] as Record<
        string,
        string
      >[]) {
        expect(panel({ COMPOSE_PROFILES: profiles, ...access })).toEqual([
          "EXPECT 200 panel.shop.test/login",
          "LOG   ✔ panel.shop.test/robots.txt disallows everything",
          "LOG   ✔ panel.shop.test/login is sent with Cache-Control: no-store",
          "RESULT ok",
        ]);
      }
    });
  }

  it("fails when the sign-in page does not answer, or robots.txt allows anything", () => {
    expect(panel({ COMPOSE_PROFILES: "admin" }, "/login").at(-1)).toBe("RESULT failed");
    for (const robots of ["", "User-agent: *\nDisallow:", "User-agent: *\nAllow: /"]) {
      const out = panel({ COMPOSE_PROFILES: "admin" }, "", robots);
      expect([robots, out.slice(1)]).toEqual([
        robots,
        [
          "LOG   ✖ panel.shop.test/robots.txt does not disallow everything",
          "LOG   ✔ panel.shop.test/login is sent with Cache-Control: no-store",
          "RESULT failed",
        ],
      ]);
    }
  });

  it("fails when the sign-in page may be cached: only Caddy's exact no-store passes (issue 2466)", () => {
    for (const headers of [
      "  HTTP/1.1 200 OK\r",
      "  HTTP/1.1 200 OK\r\n  Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate\r",
      "  HTTP/1.1 200 OK\r\n  Cache-Control: public, max-age=60\r",
      "  HTTP/1.1 200 OK\r\n  X-Cache-Control: no-store\r",
    ]) {
      const out = panel({ COMPOSE_PROFILES: "admin" }, "", undefined, headers);
      expect([headers, out.slice(2)]).toEqual([
        headers,
        ["LOG   ✖ panel.shop.test/login is not sent with Cache-Control: no-store", "RESULT failed"],
      ]);
    }
    const lower = "  HTTP/1.1 200 OK\n  cache-control: no-store";
    expect(panel({ COMPOSE_PROFILES: "admin" }, "", undefined, lower).at(-1)).toBe("RESULT ok");
  });

  it("the admin container gets COMPOSE_PROFILES as is, for the rail's Content (CMS) (issue 590)", () => {
    const compose = readFileSync(
      new URL("../../../infra/compose.prod.yaml", import.meta.url).pathname,
      "utf8",
    );
    const admin = /\n {2}admin:\n([\s\S]*?)\n\n/.exec(compose)?.[1] ?? "";
    expect(admin).toContain("profiles: [admin]");
    // Passed through unchanged, never a value of its own: the profiles stay the owner's switch.
    expect(admin).toMatch(/\n {6}COMPOSE_PROFILES: \$\{COMPOSE_PROFILES:-\}\n/);
  });

  it("deploy.sh runs it in the smoke test", () => {
    const deploy = readFileSync(
      new URL("../../../infra/scripts/deploy.sh", import.meta.url),
      "utf8",
    );
    const smokeTest = /^smoke_test\(\) \{[\s\S]*?^\}$/m.exec(deploy)![0];
    expect(smokeTest).toMatch(/^\s*smoke_panel "\$v" \|\| ok=1$/m);
  });
});

describe("admin_stop_off (deploy.sh)", () => {
  it("deploy.sh runs it after the CMS's own step and before the new containers start", () => {
    const deploy = readFileSync(
      new URL("../../../infra/scripts/deploy.sh", import.meta.url),
      "utf8",
    );
    const stop = deploy.indexOf("\nadmin_stop_off ");
    expect(stop).toBeGreaterThan(deploy.indexOf("\ncms_stop_off "));
    expect(stop).toBeLessThan(
      deploy.indexOf('\ncompose "$VERSION" up -d --wait --wait-timeout 300 --remove-orphans'),
    );
  });

  // A `docker` on the PATH that writes down each call; `ps` answers with the given ids.
  const run = (env: Record<string, string>, ids: string, failing = "none") => {
    const dir = mkdtempSync(join(tmpdir(), "admin-off-"));
    try {
      writeFileSync(
        join(dir, "docker"),
        `#!/usr/bin/env bash\necho "DOCKER $*" >> "${dir}/trace"\ncase "$1" in ps) printf '%s' "$IDS" ;; ${failing}) exit 1 ;; esac\n`,
        { mode: 0o755 },
      );
      const out = bash(`log() { echo "LOG $*"; }\nadmin_stop_off; echo END`, {
        PATH: `${dir}:${process.env.PATH}`,
        COMPOSE_PROJECT_NAME: "shop",
        IDS: ids,
        ...env,
      });
      let trace: string[] = [];
      try {
        trace = readFileSync(join(dir, "trace"), "utf8").trim().split("\n");
      } catch {
        trace = [];
      }
      return { out, trace };
    } finally {
      rmSync(dir, { recursive: true });
    }
  };

  it("does nothing at all while the admin profile is on", () => {
    expect(run({ COMPOSE_PROFILES: "storefront,admin" }, "abc")).toEqual({
      out: ["END"],
      trace: [],
    });
  });

  it("with the profile off and no container: asks, says nothing, starts nothing", () => {
    const { out, trace } = run({ COMPOSE_PROFILES: "storefront" }, "");
    expect(out).toEqual(["END"]);
    expect(trace).toEqual([
      "DOCKER ps -aq --filter label=com.docker.compose.project=shop --filter label=com.docker.compose.service=admin",
    ]);
  });

  it("with the profile off: removes a container left from when it was on", () => {
    const { out, trace } = run({ COMPOSE_PROFILES: "storefront" }, "abc\ndef");
    expect(out[0]).toMatch(/^LOG .*✔ the new admin is switched off/);
    expect(trace.at(-1)).toBe("DOCKER rm -f abc def");
  });

  it("only warns when Docker cannot remove it", () => {
    const { out } = run({ COMPOSE_PROFILES: "storefront" }, "abc", "rm");
    expect(out).toEqual([expect.stringMatching(/⚠⚠⚠ the new admin is switched off, but/), "END"]);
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

describe("cms_switched_off_note (deploy.sh, rolling back by itself)", () => {
  const note = (count: string) => bash(`cms_switched_off_note "${count}" v1.2.3; echo END`, {});

  it("names how many accounts are switched off, the release and the runbook", () => {
    const [line, end] = note("2");
    expect(line).toMatch(/^⚠ 2 CMS account\(s\) are switched off\. If v1\.2\.3 is older/);
    expect(line).toContain("docs/runbooks/rollback.md");
    expect(end).toBe("END");
  });

  it("says nothing with none switched off, no CMS, or a database without the column", () => {
    for (const count of ["0", "", "ERROR: column"]) expect(note(count)).toEqual(["END"]);
  });

  // The whole rollback() of deploy.sh, with a `docker` on the PATH that writes down each call.
  const rollback = (count: string, keepLogs = "") => {
    const deploy = new URL("../../../infra/scripts/deploy.sh", import.meta.url).pathname;
    const dir = mkdtempSync(join(tmpdir(), "rollback-"));
    const trace = join(dir, "trace");
    writeFileSync(
      join(dir, "docker"),
      `#!/usr/bin/env bash\necho "DOCKER $RELEASE \${*: 8}" >> "$TRACE"\ncase "$*" in *psql*) ${count} ;; esac\n`,
      { mode: 0o755 },
    );
    try {
      bash(
        `log() { echo "LOG $*" >> "$TRACE"; }
        clear_half_made() { :; }
        ${keepLogs}
        eval "$(sed -n -e '/^release_dir() {/p' -e '/^compose() {$/,/^}$/p' -e '/^rollback() {$/,/^}$/p' "${deploy}")"
        VERSION=v2 PREVIOUS=v1 ENV_DIR=/srv/shop ENV_FILE=/srv/shop/.env COMPOSE_PROJECT_NAME=shop
        (rollback "smoke test failed") || echo "EXIT $?" >> "$TRACE"`,
        { PATH: `${dir}:${process.env.PATH}`, TRACE: trace, CMS_COUNT_TIMEOUT: "1" },
      );
      return readFileSync(trace, "utf8").trim().split("\n");
    } finally {
      rmSync(dir, { recursive: true });
    }
  };

  const started = [
    "LOG ✖ v2 failed: smoke test failed",
    "LOG starting previous release v1 again",
    "DOCKER v1 up -d --wait --remove-orphans",
  ];

  it("starts the previous release first, then counts and reminds", () => {
    const [failed, starting, up, count, reminder, end, ...rest] = rollback("echo 1");
    expect([failed, starting, up]).toEqual(started);
    expect(count).toMatch(
      /^DOCKER v1 .*statement_timeout=5000.* from public\.users where disabled$/,
    );
    expect(reminder).toMatch(/^LOG ⚠ 1 CMS account/);
    expect([end, rest]).toEqual(["EXIT 1", []]);
  });

  // keep_logs (#31) runs first in rollback(); the two tests around this one have no keep_logs at all.
  it("goes back to the previous release when saving the logs fails", () => {
    for (const keepLogs of ["keep_logs() { return 1; }", "keep_logs() { no_such_command; }"]) {
      const lines = rollback("echo 0", `set -euo pipefail; ${keepLogs}`);
      expect([keepLogs, lines.slice(0, 3), lines.at(-1)]).toEqual([keepLogs, started, "EXIT 1"]);
    }
  });

  it("keep_logs itself: a script that is missing, fails or hangs is one line in the log", () => {
    const dir = mkdtempSync(join(tmpdir(), "keep-logs-"));
    const deploy = new URL("../../../infra/scripts/deploy.sh", import.meta.url).pathname;
    try {
      for (const script of ["", "exit 1", "sleep 60"]) {
        if (script) {
          writeFileSync(join(dir, "keep-logs.sh"), `#!/usr/bin/env bash\n${script}\n`, {
            mode: 0o755,
          });
        }
        const from = Date.now();
        const out = bash(
          `set -euo pipefail
          log() { echo "LOG $*"; }
          eval "$(sed -n '/^keep_logs() {/,/^}$/p' "${deploy}")"
          SCRIPTS=${dir} ENV_DIR=${dir} LOG=${dir}/deploy.log
          keep_logs 1; echo GOES ON`,
          {},
        );
        expect([script, out[0], out[1]]).toEqual([
          script,
          expect.stringContaining("the container logs were not saved"),
          "GOES ON",
        ]);
        expect(Date.now() - from).toBeLessThan(5000);
      }
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("log itself: a full disk does not end the script", () => {
    const deploy = new URL("../../../infra/scripts/deploy.sh", import.meta.url).pathname;
    const out = bash(
      `set -euo pipefail
      eval "$(grep '^log() {' "${deploy}")"
      LOG=/dev/full
      log starting v1 again 2> /dev/null; echo GOES ON`,
      {},
    );
    expect(out).toEqual([expect.stringContaining("starting v1 again"), "GOES ON"]);
  });

  it("ends normally without a reminder when the count is 0, fails or hangs", () => {
    for (const count of ["echo 0", "exit 1", "sleep 60"]) {
      const from = Date.now();
      const lines = rollback(count);
      expect([count, lines.slice(0, 3)]).toEqual([count, started]);
      expect([count, lines.slice(4)]).toEqual([count, ["EXIT 1"]]);
      expect(Date.now() - from).toBeLessThan(4000);
    }
  });
});
