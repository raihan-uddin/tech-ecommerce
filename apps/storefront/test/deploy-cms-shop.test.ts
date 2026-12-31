import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { CMS_TAGS, verifySignature } from "../src/lib/revalidate.ts";

// infra/scripts/cms-shop.sh (issue 586): the CMS first, then the shop's database role, then the
// shop, then one signal. With the CMS off nothing of it runs; a failure only warns, so the shop
// starts with the CMS stopped. Docker, git and psql are stubbed: each call is printed.

const infra = new URL("../../../infra/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, infra), "utf8");
const good = randomBytes(32).toString("hex");

function bash(script: string, env: Record<string, string> = {}) {
  const stubs = `set -euo pipefail; exec 5>&2
    . "$1/scripts/cms-shop.sh"
    REPO_DIR=/repo LOG=/dev/null ENV_FILE=/env SCRIPTS="$1/scripts" COMPOSE_PROJECT_NAME=t
    log() { echo "LOG $*"; }
    release_dir() { echo "$1/.." ; }
    grep() { [ -z "\${OLD:-}" ] || [[ $2 != CMS_SHOP_DATABASE_URL && $2 != CMS_UNPUBLISHED_PAGES ]] || return 1; command grep "$@"; }
    git() { printf '%s\\n' m/20261216_070545_initial.ts m/20261223_211125_user_disabled.ts \\
      m/20261223_211125_user_disabled.json m/index.ts; }
    compose() {
      shift
      case "$*" in
        *storefront-cms) echo "UP $*"; [ -z "\${NO_CMS:-}" ] ;;
        up*) echo "UP $*" ;;
        *payload_shop*) read -r pw; echo TRY >&5
          [ "$pw" = "$CMS_SHOP_DB_PASSWORD" ] && [ -z "\${NO_LOGIN:-}" ] ;;
        *payload_migrations*) echo "$*" | grep -q "'20261223_211125_user_disabled'" && echo "\${MIGRATED-1}" ;;
        *ON_ERROR_STOP*) sed -n 's/^/SQL /p' | head -n 2
          echo "WARNING: another database is open"; [ -z "\${NO_ROLE:-}" ] ;;
        *to_regclass*) [ -z "\${NO_LIST:-}" ] || return 1; echo "\${HAS_CMS-t}" ;;
        *"string_agg(p.slug"*) echo "\${GONE-refund,terms}" ;;
        *string_agg*) echo "/privacy" ;;
      esac
    }
    timeout() { shift; echo "SIGNAL $*" | sed 's/.* exec/SIGNAL exec/'; cat > /dev/null; [ -z "\${NO_SIGNAL:-}" ]; }
    ${script}`.replace('echo "$1/.."', `echo "${infra.pathname}/.."`);
  const res = spawnSync("bash", ["-c", stubs, "t", infra.pathname], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      COMPOSE_PROFILES: "storefront,cms",
      CMS_WAIT: "0",
      CMS_WAIT_STEP: "0",
      CMS_SHOP_DB_PASSWORD: good,
      PAYLOAD_S3_ENDPOINT: "https://r2.example.test",
      PAYLOAD_S3_BUCKET: "b",
      PAYLOAD_S3_ACCESS_KEY_ID: "k",
      PAYLOAD_S3_SECRET_ACCESS_KEY: good,
      PAYLOAD_S3_FILE_URL: "https://cms-media.example.test",
      ...env,
    } as unknown as NodeJS.ProcessEnv,
  });
  return { out: res.stdout.trim().split("\n"), err: res.stderr };
}
/** deploy.sh's own lines: around the shop's start, and the last ones. */
const block = (() => {
  const deploy = read("scripts/deploy.sh");
  const line = 'if [ "$CMS_SHOP" = true ]; then cms_signal_shop "$VERSION"; fi\n';
  const start = deploy.slice(deploy.indexOf('cms_for_shop "$VERSION"'), deploy.indexOf(line));
  return start + line + deploy.slice(deploy.indexOf('log "✔ $VERSION is live'));
})();
const deploy = (env?: Record<string, string>) =>
  bash(
    `cms_stop_off() { \${ORDER:+echo STOP_OFF}; }; admin_stop_off() { :; }; VERSION=v1 ENV_DIR=/srv/t; outside_status() { :; }; keep_logs() { \${ORDER:+echo LOGS}; }; rollback() { echo ROLLBACK; exit 1; }
     trap 'echo "END read=$CMS_SHOP password=\${CMS_SHOP_DB_PASSWORD:+set} gone=$CMS_UNPUBLISHED_PAGES"' EXIT
     ${block}`,
    env,
  );
const LIVE = "LOG ✔ v1 is live on t";
const SHOP = "UP up -d --wait --wait-timeout 300 --remove-orphans";

describe("deploy.sh: the shop reads the CMS", () => {
  it("the CMS, its migrations, the role, the shop, then the signal", () => {
    const { out, err } = deploy();
    expect(err).toBe("TRY\n");
    expect(out).toEqual([
      "LOG the shop's access to the CMS (issue 586)",
      "UP up -d --no-deps storefront-cms",
      "SQL SET LOCAL log_min_error_statement = 'panic';",
      // The line with the password is on psql's stdin, never in the output.
      "WARNING: another database is open",
      "LOG   ✔ the shop's CMS role is set up",
      SHOP,
      "SIGNAL exec -T storefront-cms node --input-type=module -",
      "LOG   ✔ the shop dropped its copies of CMS pages",
      LIVE,
      "END read=true password=set gone=",
    ]);
  });

  it("no CMS was ever there: only the shop's start, as before", () => {
    for (const COMPOSE_PROFILES of ["storefront", ""]) {
      const { out } = deploy({ COMPOSE_PROFILES, HAS_CMS: "f" });
      expect(out).toEqual([SHOP, LIVE, "END read=false password= gone="]);
    }
  });

  it("the CMS is switched off: the shop still gets the pages that staff unpublished", () => {
    const off: Record<string, string>[] = [
      { COMPOSE_PROFILES: "storefront" },
      { CMS_SHOP_DB_PASSWORD: "" },
    ];
    for (const env of off) {
      expect(deploy(env).out.slice(-4)).toEqual([
        "LOG   unpublished in the CMS, still 404: refund, terms",
        SHOP,
        LIVE,
        "END read=false password= gone=refund,terms",
      ]);
    }
    const all = deploy({ COMPOSE_PROFILES: "storefront", GONE: "" }).out;
    expect(all).toEqual([SHOP, LIVE, "END read=false password= gone="]);
  });

  it("warns when the list cannot be read, and starts the shop", () => {
    const { out } = deploy({ NO_LOGIN: "1", NO_LIST: "1" });
    expect(out.join("\n")).toMatch(/⚠⚠⚠ the pages unpublished in the CMS could NOT be listed/);
    expect(out).toContain(SHOP);
    expect(out.at(-3)).toMatch(/look whether one is VISIBLE AGAIN/);
  });

  it("the login fails: the shop starts with the release's pages, and the last lines say so", () => {
    for (const [env, said] of [
      [{ NO_CMS: "1" }, /⚠⚠⚠ the CMS did not start/],
      [{ MIGRATED: "" }, /CMS database is not ready \(20261223_211125_user_disabled/],
      [{ NO_ROLE: "1" }, /could NOT be set up/],
      [{ CMS_SHOP_DB_PASSWORD: "it's-broken".padEnd(40, "x") }, /could NOT be set up/],
    ] as const) {
      const { out, err } = deploy({ NO_LOGIN: "1", ...env });
      const text = out.join("\n");
      expect(text).toMatch(said);
      expect(text).not.toMatch(/SIGNAL|ROLLBACK/);
      expect(text + err).not.toContain("broken");
      expect(out.slice(-7)).toEqual([
        SHOP,
        LIVE,
        expect.stringMatching(/⚠⚠⚠ THE SHOP DOES NOT SHOW THE CMS/),
        expect.stringMatching(/⚠⚠⚠ Info pages .*: \/privacy$/),
        "LOG unpublished in the CMS, still 404: refund, terms",
        expect.stringMatching(/⚠⚠⚠ Fix the cause .*, then: \S+\/scripts\/deploy\.sh \/srv\/t v1$/),
        // An empty address: the shop shows the release's pages (cms-read.test.ts, "off").
        "END read=failed password= gone=refund,terms",
      ]);
    }
  });

  it("a release from before the shop could read the CMS: no CMS step, and the same last lines", () => {
    const { out, err } = deploy({ OLD: "1" });
    expect(err).toBe("");
    const visible = /⚠⚠⚠ unpublished in the CMS, now VISIBLE AGAIN: refund, terms/;
    expect(out).toEqual([
      expect.stringMatching(visible),
      SHOP,
      LIVE,
      expect.stringMatching(/⚠⚠⚠ THE SHOP DOES NOT SHOW THE CMS/),
      expect.stringMatching(/⚠⚠⚠ Info pages .*: \/privacy$/),
      expect.stringMatching(visible),
      expect.stringMatching(/⚠⚠⚠ v1 is older .*docs\/runbooks\/rollback\.md/),
      "END read=old password=set gone=refund,terms",
    ]);
    // Reading was never switched on: nothing changes for the customer.
    expect(deploy({ OLD: "1", CMS_SHOP_DB_PASSWORD: "", GONE: "" }).out.slice(0, 2)).toEqual([
      SHOP,
      LIVE,
    ]);
  });

  it("one timeout does not switch reading off, five failed logins do", () => {
    const tries = (env: Record<string, string>) => deploy(env).err.match(/TRY/g)?.length;
    expect(tries({})).toBe(1);
    expect(tries({ NO_LOGIN: "1" })).toBe(5);
  });

  it("an empty password: the role is closed, the shop does not read", () => {
    const { out } = deploy({ CMS_SHOP_DB_PASSWORD: "" });
    expect(out.join("\n")).toMatch(/shop does not read the CMS\n/);
    expect(out.slice(-3)).toEqual([SHOP, LIVE, "END read=false password= gone=refund,terms"]);
  });

  it("a role from before keeps the shop reading when its setup fails; tried twice", () => {
    const { out } = deploy({ NO_ROLE: "1" });
    expect(out.filter((line) => line.startsWith("WARNING"))).toHaveLength(2);
    expect(out.at(-1)).toBe("END read=true password=set gone=");
  });

  it("a signal that fails only warns", () => {
    const { out } = deploy({ NO_SIGNAL: "1" });
    expect(out.join("\n")).toMatch(/⚠⚠⚠ the CMS's signal did not reach the shop/);
    expect(out.at(-1)).toBe("END read=true password=set gone=");
  });

  // rollback() of deploy.sh, after the CMS step left CMS_SHOP as given ("" = it never ran).
  const rolledBack = (state: string, env: Record<string, string> = {}) => {
    const script = read("scripts/deploy.sh");
    const fn = script.slice(script.indexOf("rollback() {"));
    const { out, err } = bash(
      `docker() { echo 0; }; cms_switched_off_note() { :; }; clear_half_made() { :; }
       VERSION=v2 PREVIOUS=v1 ENV_DIR=/srv/t; ${state && `CMS_SHOP=${state}`}
       ${fn.slice(0, fn.indexOf("\n}\n") + 3)}
       (rollback "smoke test failed") || echo "EXIT $?"`,
      env,
    );
    expect(err).toBe("");
    expect(out.slice(0, 3)).toEqual([
      "LOG ✖ v2 failed: smoke test failed",
      "LOG starting previous release v1 again",
      "UP up -d --wait --remove-orphans",
    ]);
    expect(out.at(-1)).toBe("EXIT 1");
    return out.slice(3, -1).join("\n");
  };

  it("a roll back: the signal while the shop reads, the last lines when it no longer does", () => {
    expect(rolledBack("true")).toMatch(/^SIGNAL .*\nLOG +✔ the shop dropped its copies/);
    expect(rolledBack("failed")).toMatch(/DOES NOT SHOW THE CMS[\s\S]*Fix the cause/);
    // An older release failed and the newer one is back: it reads the CMS again.
    expect(rolledBack("old")).toMatch(/^SIGNAL .*\nLOG +✔ the shop dropped its copies[^\n]*$/);
    for (const state of ["true", "failed"]) {
      const said = rolledBack(state, { OLD: "1" });
      expect(said).toMatch(
        /DOES NOT SHOW THE CMS[\s\S]*VISIBLE AGAIN: refund, terms[\s\S]*v1 is older/,
      );
      expect(said).not.toMatch(/SIGNAL/);
    }
  });

  it("a roll back with the CMS off, or before the CMS step ran, does nothing more", () => {
    expect(rolledBack("")).toBe("");
    expect(rolledBack("false")).toBe("");
    expect(read("scripts/deploy.sh")).toMatch(/^CMS_SHOP=false /m);
  });
});

describe("deploy.sh: the CMS's image storage", () => {
  it("names missing settings in the last lines, never a value; nothing with the CMS off", () => {
    const missing = { PAYLOAD_S3_BUCKET: "", PAYLOAD_S3_FILE_URL: "" };
    const { out } = deploy(missing);
    expect(out.slice(out.indexOf(LIVE) + 1).join("\n")).toMatch(
      /^LOG ⚠⚠⚠ .* can be lost at the next deploy\. Not set: PAYLOAD_S3_BUCKET PAYLOAD_S3_FILE_URL\nLOG ⚠⚠⚠ Add no images\./,
    );
    expect(out.join("\n")).not.toContain(good);
    expect(deploy({ ...missing, COMPOSE_PROFILES: "storefront" }).out.join("\n")).not.toMatch(/⚠/);
  });
});

describe("compose.prod.yaml and restore.sh", () => {
  it("the shop does not wait for the CMS and gets none of its keys", () => {
    const compose = read("compose.prod.yaml");
    const shop = compose.slice(
      compose.indexOf("\n  storefront:\n"),
      compose.indexOf("\n  storefront-cms:\n"),
    );
    expect(shop).toContain(
      "CMS_SHOP_DATABASE_URL: ${CMS_SHOP_DB_PASSWORD:+postgres://payload_shop:",
    );
    expect(shop).not.toMatch(/PAYLOAD_(SECRET|ENABLED|ADMIN|DATABASE_URL|S3_\w*KEY)\w*:/);
    expect(shop).toMatch(/depends_on:\n +medusa-server: .*\n +mem_limit/);
  });

  it("a restore of `payload` sets the role up again, and only warns when it fails", () => {
    const restore = read("scripts/restore.sh");
    expect(restore).toMatch(
      /if \[ "\$DB" = payload \] && cms_on; then\n +if cms_shop_sql [\s\S]*?--single-transaction[\s\S]*?else\n +echo "⚠⚠⚠[^\n]*>&2\n +fi\nfi/,
    );
    expect(restore.indexOf("cms_shop_sql")).toBeGreaterThan(restore.indexOf("pg_restore -U"));
  });
});

describe("cms-signal.mjs", () => {
  it("sends the three CMS tags, signed as the shop checks it; says why when refused", async () => {
    const { signal, TAGS } = (await import(new URL("scripts/cms-signal.mjs", infra).href)) as {
      signal(env: Record<string, string>): Promise<string | null>;
      TAGS: string[];
    };
    expect([...TAGS].sort()).toEqual([...CMS_TAGS].sort());
    let status = 200;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const head = (name: string) => String(req.headers[name]);
        const signed = verifySignature(
          good,
          head("x-revalidate-timestamp"),
          body,
          head("x-revalidate-signature"),
        );
        const right = signed && req.url === "/api/revalidate" && req.headers["content-length"];
        res.writeHead(right ? status : 401).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const env = {
      STOREFRONT_INTERNAL_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      CMS_REVALIDATE_SECRET: good,
    };
    expect(await signal(env)).toBeNull();
    status = 429;
    expect(await signal(env)).toBe("the shop answered 429");
    await new Promise((resolve) => server.close(resolve));
    expect(await signal({})).toMatch(/is not set/);
  });
});

describe("the CMS is switched off: its container stops (issue 2001)", () => {
  // `docker` is a program here: xargs cannot run a shell function.
  const stop = (env: Record<string, string> = {}) =>
    bash(
      `D=$(mktemp -d); trap 'rm -r "$D"' EXIT; export D PATH="$D:$PATH"
       cat > "$D/docker" <<'SH'
#!/bin/bash
echo "$*" >> "$D/calls"
case $1 in
  ps) [ -z "$NO_PS" ] || exit 1; printf '%s' "$RUNNING" ;;
  update) [ -z "$NO_UPDATE" ] ;;
  stop) [ -z "$NO_STOP" ] ;;
esac
SH
       chmod +x "$D/docker"; cms_stop_off; [ ! -e "$D/calls" ] || cat "$D/calls"`,
      {
        COMPOSE_PROFILES: "storefront",
        RUNNING: "",
        NO_PS: "",
        NO_UPDATE: "",
        NO_STOP: "",
        ...env,
      },
    ).out;
  const PS =
    "ps -q --filter label=com.docker.compose.project=t --filter label=com.docker.compose.service=storefront-cms";

  it("stops this installation's CMS, also for after a reboot, and never removes it", () => {
    expect(stop({ RUNNING: "abc123\n" })).toEqual([
      "LOG   ✔ the CMS is switched off: its container is stopped, its database stays (pictures without R2: docs/runbooks/deploy.md)",
      PS,
      "update --restart unless-stopped abc123",
      "stop abc123",
    ]);
  });

  it("deploy.sh does it after the logs are saved and before the new containers start", () => {
    const { out } = deploy({ COMPOSE_PROFILES: "storefront", HAS_CMS: "f", ORDER: "1" });
    expect(out.slice(0, 3)).toEqual(["LOGS", "STOP_OFF", SHOP]);
  });

  it("nothing to stop: says nothing", () => {
    expect(stop()).toEqual([PS]);
  });

  it("the CMS is on, also without the shop's own reading: Docker is not asked", () => {
    for (const COMPOSE_PROFILES of ["storefront,cms", "cms"]) {
      expect(stop({ COMPOSE_PROFILES, RUNNING: "abc123\n" })).toEqual([""]);
    }
  });

  it("a failure warns, and the deploy goes on", () => {
    expect(stop({ NO_PS: "1" })[0]).toMatch(/⚠⚠⚠ .* may still run/);
    const failures: Record<string, string>[] = [{ NO_UPDATE: "1" }, { NO_STOP: "1" }];
    for (const fails of failures) {
      expect(stop({ RUNNING: "abc123\n", ...fails })[0]).toMatch(/⚠⚠⚠ .* may still run/);
    }
  });
});
