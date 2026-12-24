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
  const stubs = `set -euo pipefail
    . "$1/scripts/cms-shop.sh"
    REPO_DIR=/repo LOG=/dev/null ENV_FILE=/env SCRIPTS="$1/scripts" COMPOSE_PROJECT_NAME=t
    log() { echo "LOG $*"; }
    release_dir() { echo "$1/.." ; }
    git() { printf '%s\\n' m/20261216_070545_initial.ts m/20261223_211125_user_disabled.ts \\
      m/20261223_211125_user_disabled.json m/index.ts; }
    compose() {
      shift
      case "$*" in
        up*) echo "UP $*"; [ -z "\${NO_CMS:-}" ] ;;
        *payload_migrations*) echo "$*" | grep -q "'20261223_211125_user_disabled'" && echo "\${MIGRATED-1}" ;;
        *ON_ERROR_STOP*) sed -n 's/^/SQL /p' | head -n 2
          echo "WARNING: another database is open"; [ -z "\${NO_ROLE:-}" ] ;;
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
      CMS_SHOP_DB_PASSWORD: good,
      ...env,
    } as unknown as NodeJS.ProcessEnv,
  });
  return { out: res.stdout.trim().split("\n"), err: res.stderr };
}
/** The block of deploy.sh itself, up to the shop's start. */
const block = (() => {
  const deploy = read("scripts/deploy.sh");
  const from = deploy.indexOf("CMS_SHOP=false\n");
  const line = 'if [ "$CMS_SHOP" = true ]; then cms_signal_shop "$VERSION"; fi\n';
  return deploy.slice(from, deploy.indexOf(line) + line.length);
})();
const deploy = (env?: Record<string, string>) =>
  bash(
    `VERSION=v1; rollback() { echo ROLLBACK; exit 1; }
     ${block}
     echo "END read=$CMS_SHOP password=\${CMS_SHOP_DB_PASSWORD:+set}"`,
    env,
  );
const SHOP = "UP up -d --wait --wait-timeout 300 --remove-orphans";

describe("deploy.sh: the shop reads the CMS", () => {
  it("the CMS, its migrations, the role, the shop, then the signal", () => {
    const { out, err } = deploy();
    expect(err).toBe("");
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
      "END read=true password=set",
    ]);
  });

  it("the CMS is off: only the shop's start, as before", () => {
    for (const COMPOSE_PROFILES of ["storefront", ""]) {
      expect(deploy({ COMPOSE_PROFILES }).out).toEqual([SHOP, "END read=false password="]);
    }
  });

  it("the shop starts with the CMS stopped, not migrated, or without its role", () => {
    for (const [env, said] of [
      [{ NO_CMS: "", MIGRATED: "" }, /CMS database is not ready \(20261223_211125_user_disabled/],
      [{ NO_ROLE: "1" }, /could NOT be set up/],
      [{ CMS_SHOP_DB_PASSWORD: "it's-broken".padEnd(40, "x") }, /could NOT be set up/],
      [{ CMS_SHOP_DB_PASSWORD: "" }, /shop does not read the CMS/],
    ] as const) {
      const { out, err } = deploy(env);
      const text = out.join("\n");
      expect(text).toMatch(said);
      expect(out).toContain(SHOP);
      expect(text).not.toMatch(/SIGNAL|ROLLBACK/);
      expect(out.at(-1)).toMatch(/^END read=false/);
      expect(text + err).not.toContain("broken");
    }
    // The CMS's own start fails.
    const { out } = bash('if cms_before_shop v1; then echo READS; else echo "SHOP STARTS"; fi', {
      NO_CMS: "1",
    });
    expect(out.slice(1)).toEqual([
      expect.stringMatching(/⚠⚠⚠ the CMS did not start/),
      "SHOP STARTS",
    ]);
  });

  it("tries the role twice, and a signal that fails only warns", () => {
    expect(deploy({ NO_ROLE: "1" }).out.filter((line) => line.startsWith("WARNING"))).toHaveLength(
      2,
    );
    const { out } = deploy({ NO_SIGNAL: "1" });
    expect(out.join("\n")).toMatch(/⚠⚠⚠ the CMS's signal did not reach the shop/);
    expect(out.at(-1)).toBe("END read=true password=set");
  });

  it("a roll back drops the previous image's info pages too", () => {
    expect(read("scripts/deploy.sh")).toMatch(
      /compose "\$PREVIOUS" up .*\n +if \[ "\$CMS_SHOP" = true \]; then cms_signal_shop "\$PREVIOUS"; fi/,
    );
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
