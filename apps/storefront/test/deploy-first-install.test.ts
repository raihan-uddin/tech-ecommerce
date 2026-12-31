import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

// deploy.sh from start to end with docker, crontab and curl stubbed:
// - The backup comes before the database is replaced; if that fails, the old one is started again
//   (issue 1948).
// - docker_version_problem (issue 1897): an old Docker stops a new release before any change, and
//   only warns on the way back to an older one.
// - a lost connection does not stop it, and a second deploy at the same time is refused.
// - --first-install (issue 1898): stops at the known point with the next command, never without the
//   cron jobs, and a normal deploy still rolls back when the shop does not answer.

const infra = new URL("../../../infra/", import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), "deploy-first-"));
afterAll(() => rmSync(root, { recursive: true }));

const lib = (script: string) =>
  spawnSync("bash", ["-c", `set -euo pipefail\n. "$1/scripts/lib.sh"\n${script}`, "t", infra], {
    encoding: "utf8",
  });

describe("docker_version_problem", () => {
  it.each([
    ["5.0.2", "25.0.0"],
    ["v5.8.1", "29.1.3"],
    ["5.3.1-desktop.1", "28.5.1-rd"],
    ["5.10.0+ds1", "25"],
    ["10.0.0", "101.2.0"],
  ])("goes ahead with Compose %s and Engine %s", (compose, engine) => {
    const res = lib(`docker_version_problem "${compose}" "${engine}"`);
    expect(res).toMatchObject({ status: 0, stdout: "" });
  });
  it.each([
    ["2.40.3", "29.1.3", /Docker Compose 2\.40\.3, needed is 5\.0\.2 or newer/],
    ["5.0.1", "29.1.3", /Docker Compose 5\.0\.1,/],
    ["", "29.1.3", /Docker Compose \(none found\),/],
    ["dev", "29.1.3", /Docker Compose dev,/],
    ["5.8.1", "24.0.9", /has Docker Engine 24\.0\.9, needed is 25 or newer/],
    ["5.8.1", "", /Docker Engine \(no answer\),/],
    ["2.39.4", "24.0.9", /Docker Compose 2\.39\.4, .*; Docker Engine 24\.0\.9,/],
  ])("stops with Compose '%s' and Engine '%s'", (compose, engine, said) => {
    const res = lib(`docker_version_problem "${compose}" "${engine}"`);
    expect(res.status).toBe(1);
    expect(res.stdout).toMatch(said);
    expect(res.stdout.trim().split("\n")).toHaveLength(1);
  });
});

// Answers for docker as a new, empty server gives them. HOME is what the shop's home page answers.
const DOCKER = `#!/usr/bin/env bash
echo "docker $*" >> "$ROOT/calls"
case "$*" in
  "compose version --short") echo "\${COMPOSE:-5.8.1}" ;;
  "version --format "*) echo "\${ENGINE:-29.1.3}" ;;
  *'count(*) from public."user"'*) echo "\${USERS:-0}" ;;
  "ps -a "*"status=created"*) printf '%b' "\${HALF_MADE:-}" ;;
  *" ps -q --status running postgres") [ -z "\${PS_FAILS:-}" ] || exit 1; echo "\${DB_RUNS:-}" ;;
  *"up -d --wait "*" postgres redis meilisearch")
    case " \${DB_FAILS:-} " in *" $RELEASE "*) echo "postgres is unhealthy"; exit 1 ;; esac ;;
  "volume ls "*_postgres-data\\$) echo "\${PG_FILES:+shop_postgres-data}" ;;
  "run --rm --network none "*) echo "\${PG_FILES:-}" ;;
  *"medusa db:migrate") [ -z "\${MIGRATE_FAILS:-}" ] || { echo "$MIGRATE_FAILS"; exit 1; } ;;
  *"up -d --wait --"*) echo "UP $*"; sleep "\${SLOW:-0}"; echo "after" ;;
  *seed-store.js*) if [ -n "\${SEED_FAILS:-}" ]; then echo "no region"; exit 1; fi
    echo "Publishable key (MEDUSA_PUBLISHABLE_KEY): pk_0a1b2c" ;;
  *7700/keys*) cat > /dev/null; echo '{"key":"made-by-meilisearch"}' ;;
  *" wget "*) case "$*" in
      *api.shop.test*/health) s=200 ;; *admin.shop.test*) s=403 ;;
      *"Host: shop.test http://127.0.0.1:8080/") s=$HOME_PAGE ;; *) s=404 ;; esac
    echo "  HTTP/1.1 $s x" >&2 ;;
esac
exit 0
`;

type Shop = {
  dir: string;
  env: (extra?: Record<string, string>) => NodeJS.ProcessEnv;
  /** `args`: flags, or another version than v1 first. */
  run: (env?: Record<string, string>, ...args: string[]) => Run;
};
type Run = { code: number | null; out: string; calls: string; cron: string; current: boolean };
let n = 0;

function shop(vars: Record<string, string>): Shop {
  const dir = join(root, `shop-${++n}`);
  const bin = join(dir, "bin");
  mkdirSync(join(dir, "releases/v1"), { recursive: true });
  mkdirSync(join(dir, "repo"));
  mkdirSync(bin);
  // The scripts from a copy, so backup.sh can be a stub; the release folder is ready to use.
  cpSync(infra, join(dir, "repo/infra"), { recursive: true });
  cpSync(infra, join(dir, "releases/v1/infra"), { recursive: true });
  const stubs = {
    docker: DOCKER,
    crontab: `#!/usr/bin/env bash
if [ "$1" = -l ]; then cat "$ROOT/cron" 2>/dev/null; else cat > "$ROOT/cron.new"; mv "$ROOT/cron.new" "$ROOT/cron"; fi
`,
    curl: "#!/usr/bin/env bash\nprintf 200\n",
  };
  for (const [name, text] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(
    join(dir, "repo/infra/scripts/backup.sh"),
    '#!/usr/bin/env bash\necho "backup $2" >> "$ROOT/calls"\n',
  );
  writeFileSync(join(dir, "cron"), "5 5 * * * /home/deploy/own-job.sh\n");
  const env = {
    COMPOSE_PROJECT_NAME: "shop",
    DOMAIN: "shop.test",
    DATABASE_URL: "postgres://medusa@postgres/medusa?sslmode=disable",
    CF_ACCESS_TEAM_DOMAIN: "team.test",
    CF_ACCESS_AUD: "a".repeat(32),
    COMPOSE_PROFILES: "storefront",
    MEILI_MASTER_KEY: randomUUID(),
    ...vars,
  };
  const file = Object.entries(env).map(([k, v]) => `${k}=${v}\n`);
  writeFileSync(join(dir, ".env"), file.join(""), { mode: 0o600 });
  const runEnv = (extra = {}) =>
    ({ PATH: `${bin}:${process.env.PATH}`, ROOT: dir, HOME_PAGE: "200", ...extra }) as never;
  return {
    dir,
    env: runEnv,
    run: (extra = {}, ...args) => {
      rmSync(join(dir, "calls"), { force: true });
      const res = spawnSync(
        "bash",
        [
          join(dir, "repo/infra/scripts/deploy.sh"),
          dir,
          ...(/^v/.test(args[0] ?? "") ? [] : ["v1"]),
          ...args,
        ],
        {
          encoding: "utf8",
          env: runEnv(extra),
        },
      );
      const read = (f: string) =>
        existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "";
      return {
        code: res.status,
        out: res.stdout + res.stderr,
        calls: read("calls"),
        cron: read("cron"),
        current: existsSync(join(dir, "current-release")),
      };
    },
  };
}

const JOBS = ["backup", "log-alerts", "backup-freshness", "disk-alert"];
const jobsIn = (cron: string) => JOBS.map((j) => cron.split(`/${j}.sh `).length - 1);
const BOOTSTRAP = {
  BOOTSTRAP_ADMIN_EMAIL: "Owner@shop.test",
  BOOTSTRAP_ADMIN_PASSWORD: randomUUID(),
};
const KEYS = { MEDUSA_PUBLISHABLE_KEY: "pk_0a1b2c", MEILI_SEARCH_KEY: "s1", MEILI_ADMIN_KEY: "a1" };
const MFA = "AUTH_MFA_ENCRYPTION_KEY";
const START = "--wait-timeout 300 --remove-orphans";

// Each run starts some hundred small programs: slow on a busy machine.
describe("deploy.sh", { timeout: 60_000 }, () => {
  it("changes nothing with an old Docker, but still goes back to an older release", () => {
    const olds: Record<string, string>[] = [{ COMPOSE: "2.40.3" }, { ENGINE: "24.0.9" }];
    for (const old of olds) {
      const res = shop(KEYS).run(old);
      expect(res.code).toBe(1);
      expect(res.out).toMatch(
        /✖ this server has Docker (Compose 2\.40\.3|Engine 24\.0\.9), needed/,
      );
      expect(res.calls.trim().split("\n")).toEqual([
        "docker compose version --short",
        "docker version --format {{.Server.Version}}",
      ]);
      const back = shop(KEYS);
      writeFileSync(join(back.dir, "current-release"), "v1.2\n");
      expect(back.run(old)).toMatchObject({ code: 0 });
      expect(log(back)).toMatch(
        /⚠⚠⚠ this server has Docker .* .*probably fail and start v1\.2 again\. Update/,
      );
    }
  });

  it("a good deploy is good, also when its output cannot be written to the file", () => {
    const s = shop(KEYS);
    mkdirSync(join(s.dir, "deploy-output.log"));
    expect(s.run().code).toBe(0);
    expect(log(s)).toMatch(/is live on shop\n.*deploy\.sh ended, exit code 0\n$/);
  });

  it("prints how to stop it on purpose: that ends it and frees the lock", async () => {
    const s = shop(KEYS);
    const script = await hangUp(s, { SLOW: "30" }, "UP ");
    const stop = /To stop it on purpose: (pkill -TERM -s \d+)\n/i.exec(log(s))![1]!;
    expect(spawnSync("bash", ["-c", stop]).status).toBe(0);
    await vi.waitFor(() => expect(log(s)).toMatch(/→ ⚠⚠⚠ THE SHOP MAY BE OFF\. Run/), 30_000);
    await vi.waitFor(() => {
      const next = spawnSync("bash", [script, s.dir, "v1"], { encoding: "utf8", env: s.env() });
      expect(next.status).toBe(0);
    }, 30_000);
  });

  // As sshd does it: the terminal is closed and everything in its session gets a hang-up.
  async function hangUp(s: Shop, env: Record<string, string>, after: string) {
    const script = join(s.dir, "repo/infra/scripts/deploy.sh");
    const child = spawn("bash", [script, s.dir, "v1"], {
      detached: true,
      env: s.env({ SLOW: "1", ...env }),
    });
    await new Promise<void>((seen) => {
      let out = "";
      child.stdout.on("data", (d) => (out += d).includes(after) && seen());
    });
    child.stdout.destroy();
    child.stderr.destroy();
    process.kill(-child.pid!, "SIGHUP");
    return script;
  }
  const log = (s: Shop) => readFileSync(join(s.dir, "deploy.log"), "utf8");
  const output = (s: Shop) => readFileSync(join(s.dir, "deploy-output.log"), "utf8");

  it("a lost connection in the middle of the switch: it goes on to the end", async () => {
    const s = shop(KEYS);
    const script = await hangUp(s, {}, "UP ");
    // Meanwhile a second deploy is refused.
    const second = spawnSync("bash", [script, s.dir, "v1"], { encoding: "utf8", env: s.env() });
    expect(second.status).toBe(1);
    expect(second.stderr).toMatch(/another deploy of .* is still running .*Nothing was changed/);
    await vi.waitFor(() => expect(log(s)).toContain("v1 is live on shop"), 30_000);
    // Written by another process than deploy.log, so perhaps a moment later.
    await vi.waitFor(() => expect(output(s)).toContain("v1 is live on shop"), 30_000);
    await vi.waitFor(() => expect(log(s)).toMatch(/ended, exit code 0\n$/), 30_000);
    // The lock is free again.
    await vi.waitFor(() => expect(s.run().code).toBe(0), 30_000);
  });

  it("a lost connection in the middle of a roll back: the old release is started", async () => {
    const s = shop(KEYS);
    writeFileSync(join(s.dir, "current-release"), "v0\n");
    cpSync(join(s.dir, "releases/v1"), join(s.dir, "releases/v0"), { recursive: true });
    await hangUp(s, { HOME_PAGE: "500" }, "starting previous release v0 again");
    await vi.waitFor(() => expect(output(s)).toMatch(/v0 again\nUP [^\n]*\nafter/), 30_000);
    await vi.waitFor(() => expect(log(s)).toMatch(/ended, exit code 1\n$/), 30_000);
  });

  // Which of these ran, in this order.
  const steps = (calls: string) =>
    [
      ...calls.matchAll(
        /^backup|releases\/v\d(?=.* (?:up -d --wait .*meilisearch|up -d .*orphans|db:migrate)$)/gm,
      ),
    ].map(([step]) => step.replace("releases/", ""));

  it("backs up before it replaces the running database", () => {
    expect(steps(shop(KEYS).run({ DB_RUNS: "3f2a" }).calls)).toEqual(["backup", "v1", "v1", "v1"]);
    // Not running (the server was off): it is started for the backup.
    expect(steps(shop(KEYS).run().calls)).toEqual(["v1", "backup", "v1", "v1"]);
    // First install: nothing to back up.
    expect(shop(KEYS).run({ DB_RUNS: "3f2a" }, "--first-install").calls).not.toContain("backup");
  });

  it("a new database that does not start: the old one comes back, the shop is not touched", () => {
    const s = shop(KEYS);
    writeFileSync(join(s.dir, "current-release"), "v0\n");
    cpSync(join(s.dir, "releases/v1"), join(s.dir, "releases/v0"), { recursive: true });
    const res = s.run({ DB_RUNS: "3f2a", DB_FAILS: "v1" });
    expect(res.code).toBe(1);
    expect(steps(res.calls)).toEqual(["backup", "v1", "v0"]);
    expect(res.calls).toMatch(/v0\/.* up -d --wait --remove-orphans postgres redis meilisearch\n/);
    expect(res.calls).not.toMatch(/db:migrate/);
    expect(log(s)).toMatch(/✖ v1 failed: the database, .*\n.*starting previous release v0 again/);
    expect(readFileSync(join(s.dir, "current-release"), "utf8")).toBe("v0\n");
  });

  it("changes nothing when it cannot see whether the database runs", () => {
    const res = shop(KEYS).run({ PS_FAILS: "1" });
    expect(res.code).toBe(1);
    expect(res.out).toContain("✖ could not see whether Postgres runs. Nothing was changed");
    expect(steps(res.calls)).toEqual([]);
  });

  it("removes what a stopped deploy left half made, before it starts anything", () => {
    const HALF_MADE = "aaa1 786e62d247d3_shop-medusa-server-1\\nbbb2 shop-redis-1\\n";
    const { code, calls } = shop(KEYS).run({ DB_RUNS: "3f2a", HALF_MADE });
    expect(code).toBe(0);
    expect(calls.match(/^docker rm .*$/gm)).toEqual(["docker rm aaa1"]);
    expect(calls.indexOf("docker rm")).toBeLessThan(calls.indexOf("up -d"));
    expect(shop(KEYS).run({ DB_RUNS: "3f2a" }).calls).not.toContain("docker rm");
  });

  it("removes them on the way back too, before the old release starts", () => {
    const s = shop(KEYS);
    writeFileSync(join(s.dir, "current-release"), "v0\n");
    cpSync(join(s.dir, "releases/v1"), join(s.dir, "releases/v0"), { recursive: true });
    const HALF_MADE = "aaa1 786e62d247d3_shop-postgres-1\\n";
    const { calls } = s.run({ DB_RUNS: "3f2a", DB_FAILS: "v1", HALF_MADE });
    const [, afterV1] = calls.split(/v1\/.* up -d .*\n/);
    expect(afterV1).toMatch(/docker rm aaa1\n[\s\S]*v0\/.* up -d /);
  });

  // The last line on the screen and, before the exit code, in deploy.log: what it says.
  const lastLine = (s: Shop, res: Run) => {
    expect(res.code).toBe(1);
    const said = res.out.trim().split("\n").at(-1)!;
    expect(said).toMatch(/^\S+Z → /);
    expect(log(s).trim().split("\n").at(-2)).toBe(said);
    return said
      .slice(said.indexOf("→") + 2)
      .replaceAll(join(s.dir, "repo/infra/scripts"), "SCRIPTS")
      .replaceAll(s.dir, "DIR");
  };
  const withReleases = (current: string, ...others: string[]) => {
    const s = shop(KEYS);
    writeFileSync(join(s.dir, "current-release"), `${current}\n`);
    for (const v of others)
      cpSync(join(s.dir, "releases/v1"), join(s.dir, "releases", v), { recursive: true });
    return s;
  };
  const UNTOUCHED =
    "The shop's own containers were not touched: the shop is as it was before this command. ";
  const SAME = "Fix what is said above, then run the same command again";
  const CAUSE = "Do not try v1 again before the cause is found: look at the lines above";
  const OFF = "Is the shop off? Then run: SCRIPTS/deploy.sh DIR v0";
  const NOW = "⚠⚠⚠ THE SHOP MAY BE OFF. Run this now: SCRIPTS/deploy.sh DIR v0";

  it("after a stop, the last line says what runs now and what to do", () => {
    const last = (env: Record<string, string>) => {
      const s = withReleases("v0", "v0");
      return lastLine(s, s.run({ DB_RUNS: "3f2a", ...env }));
    };
    expect(last({ PS_FAILS: "1" })).toBe(`Nothing was changed. ${SAME}`);
    expect(last({ MIGRATE_FAILS: "1" })).toBe(`${UNTOUCHED}${SAME}. ${OFF}`);
    expect(last({ DB_FAILS: "v1" })).toBe(`${UNTOUCHED}${CAUSE}. ${OFF}`);
    // The server was off: the way back started only the databases.
    expect(last({ DB_FAILS: "v1", DB_RUNS: "" })).toBe(`${UNTOUCHED}${CAUSE}. ${OFF}`);
    expect(last({ HOME_PAGE: "500" })).toBe(`The shop runs v0 again. ${CAUSE}`);
    expect(last({ DB_FAILS: "v1 v0" })).toBe(NOW);
    // The same release again: there is no older one to go back to.
    const same = withReleases("v1");
    expect(lastLine(same, same.run({ HOME_PAGE: "500" }))).toBe(
      `${NOW.replace(/v0$/, "v1")}   Does it fail again? See docs/runbooks/rollback.md`,
    );
  });

  // upgrade-postgres.sh marked the new volume, but was cut off before it wrote current-release.
  it("never goes back to a release with another Postgres: the shop stays closed", () => {
    const failing = (previousImage: string, env: Record<string, string>) => {
      const s = withReleases("v0", "v0");
      const file = join(s.dir, "releases/v0/infra/compose.prod.yaml");
      const compose = readFileSync(file, "utf8");
      const image = /image: postgres:\S+/;
      expect(compose).toMatch(image);
      writeFileSync(file, compose.replace(image, `image: ${previousImage}`));
      const res = s.run({ DB_RUNS: "3f2a", ...env });
      return { s, res, ups: res.calls.match(/^docker compose .*releases\/v0\/.* up -d.*$/gm) };
    };
    const faults: Record<string, string>[] = [{ HOME_PAGE: "500" }, { DB_FAILS: "v1" }];
    for (const env of faults) {
      const { s, res, ups } = failing("postgres:17.12-alpine", env);
      expect(ups).toBeNull();
      expect(res.calls).toMatch(/releases\/v1\/.* stop cloudflared\n/);
      expect(log(s)).toMatch(
        /✖ v0 is not started: it uses Postgres 17, and the shop's data is in Postgres 18\. The shop stays closed/,
      );
      expect(lastLine(s, res)).toBe(
        "⚠⚠⚠ THE SHOP IS CLOSED. v0 cannot open the shop's data. Repair the cause (the lines above), then run: SCRIPTS/deploy.sh DIR v1   See docs/runbooks/postgres-upgrade.md",
      );
    }
    // Another version of the same Postgres: back as always, and the tunnel is left alone.
    const { s, res, ups } = failing("postgres:18.1-alpine", { HOME_PAGE: "500" });
    expect(ups).toHaveLength(1);
    expect(res.calls).not.toContain("stop cloudflared");
    expect(lastLine(s, res)).toBe(`The shop runs v0 again. ${CAUSE}`);
  });

  it("explains the lock of a migration that was stopped earlier, and leaves it alone", () => {
    const HINT = 'docs/runbooks/deploy.md, "Failed to acquire lock"';
    const locked = shop(KEYS).run({
      DB_RUNS: "3f2a",
      MIGRATE_FAILS: "Failed to acquire lock for key",
    });
    expect(locked.code).toBe(1);
    expect(locked.out).toContain(HINT);
    expect(locked.calls).not.toMatch(/redis-cli/);
    const other = shop(KEYS).run({ DB_RUNS: "3f2a", MIGRATE_FAILS: "syntax error" });
    expect(other.out).toContain("✖ the migrations failed");
    expect(other.out).not.toContain(HINT);
  });

  it("for a wrong database version, never says to run the same command again", () => {
    const s = withReleases("v0", "v0");
    const { code, out, calls } = s.run({ DB_RUNS: "3f2a", PG_FILES: "15" });
    expect(code).toBe(1);
    expect(out).toContain("files are from Postgres 15");
    expect(out).toContain("Nothing was changed and the shop keeps running");
    expect(out + log(s)).not.toContain("the same command again");
    expect(steps(calls)).toEqual([]);
  });

  it("after a failed way back it never says that the shop runs", () => {
    // The command that the last line gave, stopped by its migration.
    const s = withReleases("v0", "v0");
    expect(lastLine(s, s.run({ DB_RUNS: "3f2a", DB_FAILS: "v1 v0" }))).toBe(NOW);
    const again = s.run({ DB_RUNS: "3f2a", MIGRATE_FAILS: "1" }, "v0");
    expect(lastLine(s, again)).toBe(`${UNTOUCHED}${SAME}. ${OFF}`);
    // Another release whose database does not start; this time the way back works.
    const other = withReleases("v0", "v0", "v2");
    expect(lastLine(other, other.run({ DB_RUNS: "3f2a", DB_FAILS: "v2 v0" }, "v2"))).toBe(NOW);
    expect(lastLine(other, other.run({ DB_RUNS: "3f2a", DB_FAILS: "v1" }))).toBe(
      `${UNTOUCHED}${CAUSE}. ${OFF}`,
    );
  });

  it("--first-install: 'does not run yet' only where no release is live", () => {
    const s = shop(KEYS);
    expect(lastLine(s, s.run({ DB_FAILS: "v1" }, "--first-install"))).toBe(
      `The shop does not run yet. ${SAME}`,
    );
    const live = withReleases("v0", "v0");
    expect(lastLine(live, live.run({ MIGRATE_FAILS: "1" }, "--first-install"))).toBe(
      `${UNTOUCHED}${SAME}. ${OFF}`,
    );
  });

  it("--first-install without keys: sets up, installs the jobs, prints the next command", () => {
    const s = shop(BOOTSTRAP);
    // The home page would answer 500: it is not even asked.
    const res = s.run({ HOME_PAGE: "500" }, "--first-install");
    expect(res.code).toBe(0);
    expect(res.out).toContain("step 1 of 2 done");
    expect(res.out).toContain("Set MEDUSA_PUBLISHABLE_KEY, MEILI_SEARCH_KEY, MEILI_ADMIN_KEY.");
    expect(res.out).toContain("MEDUSA_PUBLISHABLE_KEY=pk_0a1b2c");
    expect(res.out).toContain(`/scripts/deploy.sh ${s.dir} v1 --first-install\n`);
    expect(res.out).not.toMatch(/✖|is live on/);
    expect(res.calls).toContain("medusa user -e owner@shop.test");
    expect(res.calls).not.toContain(START);
    expect(res.current).toBe(false);
    expect(jobsIn(res.cron)).toEqual([1, 1, 1, 1]);
    expect(res.cron).toContain("own-job.sh");
    // The keys are on the screen only.
    expect(existsSync(join(s.dir, "deploy-output.log"))).toBe(false);
    expect(log(s)).not.toMatch(/made-by-meilisearch|pk_/);
  });

  it("--first-install with the keys: starts the shop; no second admin, seed, keys or jobs", () => {
    const s = shop({ ...BOOTSTRAP, ...KEYS });
    s.run({}, "--first-install");
    const res = s.run({ USERS: "1" }, "--first-install");
    expect(res.out).toContain("v1 is live on shop");
    expect(res.code).toBe(0);
    expect(res.calls).toContain(START);
    expect(res.calls).not.toMatch(/medusa user|seed-store|7700\/keys/);
    expect(res.current).toBe(true);
    expect(jobsIn(res.cron)).toEqual([1, 1, 1, 1]);
  });

  it("warns in every deploy while the two-factor key is empty, and never stops for it", () => {
    const warned = (res: Run) => res.out.split(`⚠⚠⚠ ${MFA} is empty`).length - 1;
    // At the start, and again right above the line that says it is live.
    for (const vars of [KEYS, { ...KEYS, [MFA]: "" }]) {
      const s = shop(vars);
      const res = s.run();
      expect([res.code, warned(res)]).toEqual([0, 2]);
      expect(res.out).toMatch(
        /infra\/README\.md §2 step 4\), then deploy .*\n.*✔ v1 is live on shop/,
      );
      expect(log(s)).toContain(`${MFA} is empty`);
    }
    // First install, step 1: at the start and with what to do next.
    const first = shop(BOOTSTRAP).run({}, "--first-install");
    expect([first.code, warned(first)]).toEqual([0, 2]);
    expect(first.out).toMatch(/step 1 of 2 done.*\n.*is empty/);
  });

  it("says nothing with the two-factor key set, and never shows it", () => {
    const value = randomUUID();
    const s = shop({ ...KEYS, [MFA]: value });
    const res = s.run();
    expect(res.code).toBe(0);
    expect(res.out + log(s)).not.toContain(MFA);
    expect(res.out + log(s) + output(s)).not.toContain(value);
  });

  it("ADMIN_ACCESS=off is still refused without the two-factor key", () => {
    const res = shop({ ...KEYS, ADMIN_ACCESS: "off" }).run();
    expect(res.code).toBe(1);
    expect(res.out).toContain(`✖ ADMIN_ACCESS=off needs ${MFA}`);
    expect(res.calls).not.toContain(START);
  });

  it("names only the keys that are missing", () => {
    const res = shop({ ...KEYS, MEDUSA_PUBLISHABLE_KEY: "" }).run({}, "--first-install");
    expect(res.out).toContain("Set MEDUSA_PUBLISHABLE_KEY.");
    expect(res.calls).not.toContain("7700/keys");
  });

  it("a failed store set-up stops with its own message, the jobs are installed", () => {
    const res = shop(BOOTSTRAP).run({ SEED_FAILS: "1" }, "--first-install");
    expect(res.code).toBe(1);
    expect(res.out).toContain("no region");
    expect(res.out).toContain("the store set-up failed");
    expect(res.out).not.toContain("step 1 of 2 done");
    expect(jobsIn(res.cron)).toEqual([1, 1, 1, 1]);
  });

  it("a shop that answers 500 still fails, in step 2 and in a normal deploy", () => {
    for (const flags of [["--first-install"], []]) {
      const res = shop(KEYS).run({ HOME_PAGE: "500" }, ...flags);
      expect(res.code).toBe(1);
      expect(res.out).toContain("shop.test/ → 500, expected 200");
      expect(res.out).toContain("smoke test failed");
      expect(res.current).toBe(false);
    }
  });

  it("a normal deploy leaves the server's jobs and the store set-up alone", () => {
    const res = shop(KEYS).run();
    expect(res.code).toBe(0);
    expect(jobsIn(res.cron)).toEqual([0, 0, 0, 0]);
    expect(res.calls).not.toMatch(/seed-store|medusa user/);
  });
});

describe("check-env.sh", () => {
  const check = (vars: Record<string, string>, mode = 0o600) => {
    const { dir } = shop(vars);
    chmodSync(join(dir, ".env"), mode);
    const res = spawnSync("bash", [join(infra, "scripts/check-env.sh"), dir], {
      encoding: "utf8",
      env: { PATH: process.env.PATH } as never,
    });
    return { code: res.status, out: res.stdout + res.stderr };
  };

  it("warns while the two-factor key is empty, whatever ADMIN_ACCESS says, except off", () => {
    const shops: Record<string, string>[] = [
      {},
      { [MFA]: "" },
      { ADMIN_ACCESS: "on" },
      { ADMIN_ACCESS: "Off" },
    ];
    for (const vars of shops) {
      const res = check(vars);
      expect(res.code).toBe(0);
      expect(res.out).toContain(`⚠⚠⚠ ${MFA} is empty`);
    }
    const off = check({ ADMIN_ACCESS: "off" });
    expect(off.code).toBe(1);
    expect(off.out).toContain(`✖ ADMIN_ACCESS=off needs ${MFA}`);
  });

  it("says nothing about a key that is set, and never shows a value", () => {
    const value = randomUUID();
    for (const access of ["on", "off"]) {
      const res = check({ [MFA]: value, ADMIN_ACCESS: access });
      expect(res).toMatchObject({ code: 0, out: expect.stringMatching(/^✔ .*\n$/) });
      expect(res.out).not.toContain(value);
    }
  });

  it("refuses a file a deploy would refuse, without showing the value", () => {
    expect(check({}, 0o644)).toMatchObject({ code: 1, out: expect.stringContaining("mode 600") });
    const value = `${randomUUID()} x`;
    const res = check({ [MFA]: value });
    expect(res).toMatchObject({ code: 1, out: expect.stringContaining("use KEY=value") });
    expect(res.out).not.toContain(value.slice(0, 36));
  });
});
