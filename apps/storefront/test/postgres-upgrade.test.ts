import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// upgrade-postgres.sh: what it refuses, and that it changes nothing until the person has confirmed.
// `docker` is a stand-in that answers from files and notes every call. The move itself, the ways it
// can fail and the way back were run on real databases (docs/runbooks/postgres-upgrade.md).
const infra = join(import.meta.dirname, "../../../infra");
const script = join(infra, "scripts/upgrade-postgres.sh");
const text = readFileSync(script, "utf8");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pg-upgrade-"));
  writeFileSync(
    join(dir, ".env"),
    "COMPOSE_PROJECT_NAME=shop\nDOMAIN=shop.test\nPOSTGRES_PASSWORD=x\nMEDUSA_PUBLISHABLE_KEY=pk_test\n",
    { mode: 0o600 },
  );
  writeFileSync(join(dir, "current-release"), "v1\n");
  release("v1", "17", "postgres-data:/var/lib/postgresql/data");
  release("v2", "18", "postgres-data-18:/var/lib/postgresql");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function release(version: string, major: string, volume: string) {
  const at = join(dir, "releases", version, "infra");
  mkdirSync(join(at, "postgres"), { recursive: true });
  writeFileSync(join(at, "postgres/shop-visibility.sql"), "select 1");
  writeFileSync(
    join(at, "compose.prod.yaml"),
    `services:\n  postgres:\n    image: postgres:${major}.1-alpine\n    volumes:\n      - ${volume}\n`,
  );
}

const ADMIN_OFF = `ADMIN_ACCESS=off\nAUTH_MFA_ENCRYPTION_KEY=${"k".repeat(64)}\n`;

type Shop = {
  /** Volume name without the project → [Postgres major, state]. */
  volumes?: Record<string, [string, string?]>;
  /** The volume the running Postgres uses. */
  mounted?: string;
  freeKb?: number;
  services?: string;
  tables?: string;
  /** A database that a restore left. */
  left?: string;
  /** What shop-visibility.sql finds. */
  hidden?: string;
  /** More lines for .env. */
  env?: string;
  /** Staff accounts without two-factor. */
  noMfa?: string;
  compose?: string;
};

function run(argument: string, answer: string, shop: Shop = {}) {
  const {
    volumes = { "postgres-data": ["17"] },
    mounted = "postgres-data",
    freeKb = 50_000_000,
    services = "postgres running healthy",
    tables = "0",
    left = "",
    hidden = "",
    env = "",
    noMfa = "0",
    compose = "5.0.2",
  } = shop;
  appendFileSync(join(dir, ".env"), env);
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const files = Object.entries(volumes).flatMap(([name, [major, state]]) => [
    `"shop_${name} ${name === "postgres-data" ? "" : `${name.split("-").pop()}/docker/`}PG_VERSION") echo ${major} ;;`,
    ...(state ? [`"shop_${name} upgrade-state") echo ${state} ;;`] : []),
  ]);
  writeFileSync(
    join(bin, "docker"),
    `#!/usr/bin/env bash
all="$*"
echo "$all" >> "${dir}/calls"
case "$all" in
  "volume ls"*) printf '%s\\n' ${Object.keys(volumes)
    .map((v) => `shop_${v}`)
    .join(" ")} | grep -E "\${all##*name=}" || true ;;
  "run --rm --network none -v "*:/files:ro*)
    volume=\${6%%:*}
    case "$volume \${13}" in
      ${files.join("\n      ")}
      *) ;;
    esac ;;
  "compose version"*) echo ${compose} ;;
  "version --format"*) echo 29.0.0 ;;
  "ps -qf"*) echo pg ;;
  inspect*Health*) echo healthy ;;
  inspect*Mounts*) echo "shop_${mounted} " ;;
  compose*" ps "*) echo "${services}" ;;
  compose*" config "*) ;;
  exec*df*) printf 'Filesystem 1024-blocks Used Available\\nx 1 1 ${freeKb}\\n' ;;
  exec*pg_file_settings*) ;;
  exec*search_path=pg_catalog*public.auth_mfa_factor*) echo "${noMfa}" ;;
  exec*search_path=pg_catalog*" payload "*public.users*) echo 0 ;;
  exec*"from pg_class"*) echo ${tables} ;;
  exec*pg_tablespace*) echo 2 ;;
  exec*datallowconn*) echo "${left}" ;;
  "exec -i "*search_path=pg_catalog*default_transaction_read_only=on*key=pk_test*) cat > /dev/null; echo "${hidden}" ;;
  exec*"select datname"*) printf 'medusa\\npayload\\n' ;;
  exec*pg_database_size*) echo 100000 ;;
  exec*"count(*) from public"*) echo 7 ;;
  *) echo "unexpected: $all" >&2; exit 9 ;;
esac
`,
  );
  chmodSync(join(bin, "docker"), 0o755);
  writeFileSync(join(dir, "calls"), "");
  const res = spawnSync("bash", [script, dir, argument], {
    encoding: "utf8",
    input: `${answer}\n`,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
  return { code: res.status, out: res.stdout, err: res.stderr, calls };
}

/** The calls that change something on a server. */
const changes = (calls: string[]) =>
  calls.filter((call) =>
    /^(volume (create|rm)|rm |stop |run (?!--rm --network none -v \S+:\/files:ro )|compose .*(up|stop|pull|exec|run) )/.test(
      call,
    ),
  );

describe("upgrade-postgres.sh", () => {
  it("asks for the name with the admin without Cloudflare Access when all staff have two-factor", () => {
    const res = run("v2", "", { env: ADMIN_OFF });
    expect(res.err).toContain("Cancelled. Nothing was changed.");
  });

  it("changes nothing until the project name is typed", () => {
    for (const answer of ["", "yes", "other-shop"]) {
      const res = run("v2", answer);
      expect(res.err).toContain("Cancelled. Nothing was changed.");
      expect(res.code).toBe(1);
      expect(res.out).toContain("Postgres 17 to 18 on shop: v1 to v2");
      expect(changes(res.calls)).toEqual([]);
    }
  });

  it.each<[string, string, Shop, string]>([
    ["the release has the same Postgres", "v1", {}, "nothing to move. Use deploy.sh"],
    [
      "old data of a restore is still there",
      "v2",
      { left: "medusa_before_x" },
      "restore is still here: medusa_before_x",
    ],
    ["the disk is too small", "v2", { freeKb: 1_100_000 }, "not enough free disk space"],
    [
      "a container is not running",
      "v2",
      { services: "medusa-worker exited " },
      "not everything runs: medusa-worker exited",
    ],
    [
      "customers would no longer see a product",
      "v2",
      { hidden: "product|cam-1" },
      "in no sales channel of the shop, so customers would not see them: cam-1",
    ],
    [
      "the admin is without Cloudflare Access and staff have no two-factor",
      "v2",
      { env: ADMIN_OFF, noMfa: "2" },
      "2 staff account(s) have no two-factor",
    ],
    [
      "the admin is without Cloudflare Access and the CMS has no account",
      "v2",
      { env: `${ADMIN_OFF}COMPOSE_PROFILES=storefront,cms\n` },
      "the CMS has no account",
    ],
    ["Docker is too old for the release", "v2", { compose: "2.40.3" }, "needed is 5.0.2 or newer"],
    ["there are tables it does not carry over", "v2", { tables: "3" }, "holds tables"],
    [
      "the running Postgres uses another volume",
      "v2",
      { mounted: "something" },
      "does not use shop_postgres-data",
    ],
    [
      "the new volume was the shop's before",
      "v2",
      { volumes: { "postgres-data": ["17"], "postgres-data-18": ["18", "left"] } },
      "holds data the shop once used",
    ],
    [
      "nothing says which volume is the shop's",
      "v2",
      { volumes: { "postgres-data": ["17"], "postgres-data-18": ["18"] } },
      "cannot tell which Postgres volume",
    ],
  ])("stops when %s", (_, version, shop, message) => {
    const res = run(version, "shop", shop);
    expect(res.err).toContain(message);
    expect(res.code).toBe(1);
    expect(changes(res.calls)).toEqual([]);
  });

  it("says before going back how many orders are lost, and asks", () => {
    writeFileSync(join(dir, "postgres-upgrade"), "v1 v2 2026-12-24T10:00:00Z\n");
    writeFileSync(join(dir, "current-release"), "v2\n");
    const res = run("--back", "no", {
      volumes: { "postgres-data": ["17"], "postgres-data-18": ["18", "live"] },
      mounted: "postgres-data-18",
    });
    expect(res.out).toContain("LOST for the shop: everything since then. 7 orders");
    expect(res.err).toContain("Cancelled. Nothing was changed.");
    expect(changes(res.calls)).toEqual([]);
    // Without a recorded upgrade there is nothing to go back to.
    rmSync(join(dir, "postgres-upgrade"));
    const none = run("--back", "shop").err;
    expect(none).toMatch(/^✖ no upgrade is recorded/);
  });

  it("--back knows the upgrade after a power cut right behind the mark", () => {
    // Only the line written before the mark is there; current-release still has the old name.
    const shop: Shop = {
      volumes: { "postgres-data": ["17"], "postgres-data-18": ["18", "live"] },
      mounted: "postgres-data-18",
    };
    writeFileSync(join(dir, "postgres-upgrade.next"), "v1 v2 2026-12-24T10:00:00Z\n");
    const res = run("--back", "no", shop);
    expect(res.out).toContain(
      "starts v1 again with the data from before the upgrade (2026-12-24T10",
    );
    expect(res.err).toContain("Cancelled. Nothing was changed.");
    // Stopped half-way (the stand-in fails at closing the shop): v2 opens again, which has the
    // shop's data, although current-release says v1. Never v1 on the old database. Twice the same.
    for (let i = 0; i < 2; i++) {
      const stopped = run("--back", "shop", shop);
      expect(stopped.code).toBe(1);
      expect(stopped.out).toContain("going back from v2 (Postgres 18) to v1");
      expect(stopped.out).toContain("opening v2 again");
      const ups = stopped.calls.filter((call) => /^compose .* up /.test(call));
      expect(ups).toHaveLength(1);
      expect(ups[0]).toContain("/releases/v2/infra/compose.prod.yaml");
    }
    // A later release with the same Postgres stays the one that is opened again.
    writeFileSync(join(dir, "current-release"), "v3\n");
    release("v3", "18", "postgres-data-18:/var/lib/postgresql");
    expect(run("--back", "shop", shop).out).toContain("opening v3 again");
    writeFileSync(join(dir, "current-release"), "v1\n");
    // One of an upgrade that never opened, to another Postgres, does not count.
    writeFileSync(join(dir, "postgres-upgrade.next"), "v2 v1 2026-12-26T10:00:00Z\n");
    writeFileSync(join(dir, "postgres-upgrade"), "v1 v2 2026-12-25T10:00:00Z\n");
    expect(run("--back", "no", shop).out).toContain("before the upgrade (2026-12-25T10");
  });

  it("forces the mark and the record to the disk, the record before the mark", () => {
    const record = text.indexOf('on_disk "$RECORD.next"\n');
    expect(record).toBeGreaterThan(0);
    expect(text.slice(record)).toMatch(/^on_disk "\$RECORD\.next"\nset_state "\$TO_VOLUME" live\n/);
    expect(text).toMatch(/sync \/files\/upgrade-state\.new && mv [^&]+ && sync \/files'/);
    writeFileSync(join(dir, "postgres-upgrade.next"), "v1 v2 2026-12-24T10:00:00Z\n");
    const out = stopIn("opening");
    expect(out).toMatch(/ON DISK \S+\/postgres-upgrade \S+\/current-release \S+\/previous-release/);
    expect(existsSync(join(dir, "postgres-upgrade.next"))).toBe(false);
  });

  it("deletes only a volume the shop does not use, by its full name", () => {
    const shop: Shop = {
      volumes: { "postgres-data": ["17"], "postgres-data-18": ["18", "live"] },
      mounted: "postgres-data-18",
    };
    writeFileSync(join(dir, "current-release"), "v2\n");
    for (const answer of ["", "yes", "postgres-data", "shop_postgres-data-18"]) {
      const res = run("--remove-unused", answer, shop);
      expect(res.err).toContain("Cancelled. Nothing was changed.");
      expect(changes(res.calls)).toEqual([]);
    }
  });

  it("goes back by itself on every way out, and never deletes the old data", () => {
    const upgrade = text.slice(text.indexOf("# --- The upgrade ---"));
    expect(upgrade.indexOf("trap on_exit EXIT")).toBeLessThan(upgrade.indexOf("pull --quiet"));
    expect(upgrade).toContain("trap 'exit 130' INT TERM HUP");
    // The only volume it removes is an unfinished copy; the old one is not even stopped before the
    // comparison has passed.
    expect(new Set(upgrade.match(/volume rm "[^"]+"/g))).toEqual(
      new Set(['volume rm "${P}_$TO_VOLUME"']),
    );
    expect(upgrade.indexOf("is not the same on both sides")).toBeLessThan(
      upgrade.indexOf('stop_postgres "$OLD"'),
    );
  });

  /**
   * Runs the script's own way out, as if it stopped in this phase; its calls to Compose and log.
   * `opening`: runs the opening itself instead, which may then stop.
   */
  function stopIn(
    phase: "closed" | "opened" | "opening",
    {
      composeFails = false,
      alive = [] as string[],
      stuck = false,
      copied = true,
      /** The mark of the new volume, and which marks cannot be written. */
      mark = "ready",
      unwritable = "",
      unreadable = false,
    } = {},
  ) {
    const opening = text.slice(
      text.indexOf('set_state "$TO_VOLUME" live\n'),
      text.indexOf("closed_for="),
    );
    writeFileSync(join(dir, "mark"), copied ? mark : "copying");
    const from = text.indexOf("PHASE=open\n");
    const block = text.slice(from, text.indexOf("trap on_exit EXIT", from));
    const remove = text.slice(text.indexOf("writers() {"), text.indexOf("stop_postgres() {"));
    // One line per container; one-off containers of a migration have the label `oneoff`.
    writeFileSync(join(dir, "alive"), alive.map((name) => `${name}\n`).join(""));
    const stubs = `set -euo pipefail
      ENV_DIR=${dir} RECORD=${dir}/postgres-upgrade SCRIPTS=/s P=shop NEW=new closed_at=0
      CURRENT=v1 VERSION=v2 FROM_MAJOR=17 TO_MAJOR=18 FROM_VOLUME=postgres-data TO_VOLUME=postgres-data-18
      export WRITERS_WAIT=0
      docker() {
        local all="$*"
        case "$*" in
          "ps -aq"*oneoff=True*) grep oneoff ${dir}/alive || true ;;
          "ps -aq"*) grep "^\${all##*service=}$" ${dir}/alive || true ;;
          "rm -f "*) ;;
          *) echo "DOCKER $*" >> ${dir}/docker ;;
        esac
      }
      xargs() { # docker rm -f, with the ids on stdin; a second migration starts just after the first
        cat > /dev/null
        ${stuck ? "return 1" : `if grep -q late ${dir}/alive; then echo oneoff-2 > ${dir}/alive; else : > ${dir}/alive; fi`}
      }
      keep_output() { :; }; clear_half_made() { :; }; timeout() { :; }
      LOG=/dev/null; on_disk() { echo "ON DISK $*"; }
      sql() { echo "ASKED" ; return 1; } # the database does not answer
      log() { echo "LOG $*"; }
      set_state() {
        case " ${unwritable} " in *" $2 "*) echo "STATE FAILS $2"; return 1 ;; esac
        echo "STATE $*"; echo "$2" > ${dir}/mark
      }
      read_volume() { ${unreadable ? "return 1" : `cat ${dir}/mark`}; }; IMAGE=pg
      shop_restarts() { echo "RESTARTS always"; }
      compose() { echo "COMPOSE $* alive=$(wc -l < ${dir}/alive)"; ${composeFails ? "return 1" : ":"}; }
      ${remove}
      ${block}
      copied=${copied}
      ${phase === "opening" ? `PHASE=closed; trap on_exit EXIT; ${opening}\nexit 1` : `PHASE=${phase}; (exit 130) || on_exit`}`;
    const res = spawnSync("bash", ["-c", stubs, "upgrade"], { encoding: "utf8" });
    expect(res.stderr).toBe("");
    expect(res.status).toBe(1);
    return res.stdout;
  }

  it("never goes back by itself once the shop was opened, whatever the database answers", () => {
    const out = stopIn("opened");
    expect(out).toContain("COMPOSE v2 up -d");
    expect(out).toContain("RESTARTS always");
    expect(out).toMatch(/it stays on v2 with Postgres 18[^]*--back/);
    expect(out).not.toMatch(/COMPOSE v1|ASKED|STATE \S+ (left|copying)/);
    expect(readFileSync(join(dir, "current-release"), "utf8")).toBe("v2\n");
    expect(readFileSync(join(dir, "previous-release"), "utf8")).toBe("v1\n");
    expect(readFileSync(join(dir, "postgres-upgrade"), "utf8")).toMatch(/^v1 v2 20\S+Z\n$/);
    const broken = stopIn("opened", { composeFails: true });
    expect(broken).toContain("Next: /s/deploy.sh");
    expect(broken).not.toContain("COMPOSE v1");
  });

  it("goes back by itself while the shop is closed", () => {
    const out = stopIn("closed");
    expect(out).toContain("COMPOSE v1 up -d");
    expect(out).toContain("STATE postgres-data-18 copying");
    expect(out).toMatch(/COMPOSE v1[^]*RESTARTS always/);
    expect(out).not.toContain("COMPOSE v2");
    expect(readFileSync(join(dir, "current-release"), "utf8")).toBe("v1\n");
  });

  it("opens only after the new volume is marked, and goes back when the mark cannot be written", () => {
    expect(stopIn("opening")).toMatch(/^STATE postgres-data-18 live\n[^]*COMPOSE v2 up -d/);
    const out = stopIn("opening", { unwritable: "live" });
    expect(out).toContain("STATE FAILS live");
    expect(out).not.toContain("COMPOSE v2");
    expect(out).toContain("COMPOSE v1 up -d");
  });

  it("starts neither version while the copy may count as the shop's data", () => {
    // Marked, then stopped before the opening, and the mark cannot be taken back.
    const live = stopIn("closed", { mark: "live", unwritable: "copying" });
    expect(live).not.toContain("COMPOSE");
    expect(live).toMatch(/THE SHOP STAYS CLOSED[^]*nothing was opened yet[^]*deploy\.sh \S+ v2/);
    expect(readFileSync(join(dir, "current-release"), "utf8")).toBe("v2\n");
    writeFileSync(join(dir, "current-release"), "v1\n");
    const unknown = stopIn("closed", { unreadable: true });
    expect(unknown).not.toContain("COMPOSE");
    expect(unknown).toMatch(/THE SHOP STAYS CLOSED[^]*cannot be read[^]*deploy\.sh \S+ v1/);
    // Only the other mark failed: the copy was never the shop's.
    expect(stopIn("closed", { unwritable: "copying" })).toContain("COMPOSE v1 up -d");
  });

  it("keeps the closed programs down when the server restarts, and puts that back", () => {
    const from = text.indexOf("restart_policy() {");
    const functions = text.slice(from, text.indexOf("# Both versions of Postgres have", from));
    const res = spawnSync(
      "bash",
      [
        "-c",
        `set -euo pipefail; P=shop; log() { echo "LOG $*"; }
        docker() { local all="$*"; echo "docker $all" >> ${dir}/order
          case "$*" in *service=storefront-cms*) ;; "ps -q"*) echo "id-\${all##*service=}" ;; esac; }
        xargs() { echo "$* $(cat)" >> ${dir}/order; }
        compose() { echo "compose $*" >> ${dir}/order; }
        ${functions}
        close_shop v1; echo OPEN >> ${dir}/order; shop_restarts`,
      ],
      { encoding: "utf8" },
    );
    expect([res.status, res.stderr, res.stdout]).toEqual([0, "", ""]);
    const order = readFileSync(join(dir, "order"), "utf8").replace(/^docker ps.*\n/gm, "");
    const programs = ["medusa-server", "medusa-worker", "storefront", "cloudflared"];
    const update = (policy: string) =>
      programs.map((p) => `docker update --restart ${policy} id-${p}`);
    expect(order.trim().split("\n")).toEqual([
      ...update("unless-stopped"),
      "compose v1 up -d --no-deps --wait caddy",
      expect.stringMatching(/^compose v1 .* stop -t 60 /),
      "OPEN",
      ...update("always"),
    ]);
    // After every start of a version: opened, both ways back by itself, --back and its own way out.
    expect(text.match(/^ *shop_restarts$/gm)).toHaveLength(5);
  });

  it("--back: the old version starts only after the newer volume is marked as left", () => {
    expect(text).toContain('STAGE=marking\n  set_state "$FROM_VOLUME" left\n  STAGE=after\n');
    expect(text).toMatch(/"\$STAGE" = marking \]; then\n {6}log "✖ THE SHOP STAYS CLOSED/);
  });

  it("writes the reason of a stop into deploy.log too", () => {
    run("v2", "no");
    expect(readFileSync(join(dir, "deploy.log"), "utf8")).toMatch(/Z ✖ Cancelled\. Nothing/);
  });

  it("starts the old Postgres only when no migration or app of the new release is left", () => {
    // A lost connection: the migration goes on in its container, and one more is just starting.
    const alive = ["oneoff-1-late", "medusa-server", "storefront-cms"];
    expect(stopIn("closed", { alive })).toContain(
      "COMPOSE v1 up -d --wait --wait-timeout 300 --remove-orphans alive=0",
    );
    // One that cannot be removed: closed is better than two versions in one database.
    const out = stopIn("closed", { alive, stuck: true });
    expect(out).not.toContain("COMPOSE");
    expect(out).toMatch(
      /THE SHOP STAYS CLOSED[^]*medusa-server oneoff-1-late storefront-cms[^]*deploy\.sh \S+ v1/,
    );
    // The same before a person goes back.
    const back = text.slice(
      text.indexOf('if [ "$VERSION" = --back ]'),
      text.indexOf("# --- The upgrade ---"),
    );
    expect(back.indexOf('remove_writers "$BACK_TO" ||')).toBeGreaterThan(0);
    expect(back.indexOf('remove_writers "$BACK_TO" ||')).toBeLessThan(
      back.indexOf('compose "$BACK_TO" up'),
    );
  });

  it("deletes an unfinished copy before the old version starts, never a finished one", () => {
    stopIn("closed", { copied: false });
    expect(readFileSync(join(dir, "docker"), "utf8")).toContain("volume rm shop_postgres-data-18");
    rmSync(join(dir, "docker"));
    expect(stopIn("closed")).toContain("STATE postgres-data-18 copying");
    expect(existsSync(join(dir, "docker"))).toBe(false);
  });

  it("counts as opened before anything starts that takes jobs or orders", () => {
    // Until then the worker, the tunnel and the CMS's jobs are off.
    const deploy = readFileSync(join(infra, "scripts/deploy.sh"), "utf8");
    expect(deploy).toContain("not_yet=(--scale cloudflared=0 --scale medusa-worker=0)");
    // The old tunnel is gone before the new Caddy, which has no maintenance page, starts.
    const noTunnel = deploy.indexOf('compose "$VERSION" rm -sf cloudflared');
    expect(noTunnel).toBeGreaterThan(deploy.indexOf("not_yet=(--scale"));
    expect(noTunnel).toBeLessThan(deploy.indexOf('"${not_yet[@]}"'));
    expect(deploy.indexOf("export PAYLOAD_JOBS=off")).toBeLessThan(
      deploy.indexOf('\ncms_for_shop "$VERSION"'),
    );
    expect(readFileSync(join(infra, "compose.prod.yaml"), "utf8")).toContain(
      "PAYLOAD_JOBS: ${PAYLOAD_JOBS:-on}",
    );
  });

  it("ends with ✔ only when the opened shop, its database and its worker answer", () => {
    const opening = text.slice(text.indexOf("\nPHASE=opened\n"));
    const good = opening.indexOf("\nPHASE=done\n");
    for (const check of [
      "medusa-worker does not keep running",
      "its database or Redis does not answer",
      "the shop is open but does not answer from outside",
    ]) {
      expect(opening.indexOf(check)).toBeGreaterThan(0);
      expect(opening.indexOf(check)).toBeLessThan(good);
    }
  });

  it("looks for a connection to the old database again right before it is stopped", () => {
    expect(text).toContain('nobody_connected\nstop_postgres "$OLD"\n');
  });

  it("does not leave deploy.sh running on its own, and shares its lock", () => {
    expect(text).toContain('DEPLOY_SESSION=1 DEPLOY_CLOSED=yes "$SCRIPTS/deploy.sh"');
    expect(text).toContain('exec 9> "$ENV_DIR/deploy.lock"');
    // That session is the login of whoever runs the upgrade: never name it as the one to stop.
    const deploy = readFileSync(join(infra, "scripts/deploy.sh"), "utf8");
    expect(deploy).toContain('[ "$CLOSED" = yes ] || log "  closing this window');
  });

  it("pulls the images while the shop is open, and not again when it is closed", () => {
    const deploy = readFileSync(join(infra, "scripts/deploy.sh"), "utf8");
    expect(text.indexOf('compose "$VERSION" pull')).toBeGreaterThan(0);
    expect(text.indexOf('compose "$VERSION" pull')).toBeLessThan(text.lastIndexOf("close_shop"));
    expect(deploy).toContain('[ "$CLOSED" = yes ] || compose "$VERSION" pull --quiet');
  });

  it("clears half-made containers before every start of the old version", () => {
    const starts = text.match(/^.*\n.*compose "\$(CURRENT|BACK_TO)" up -d/gm)!;
    expect(starts).toHaveLength(3);
    for (const start of starts) expect(start).toContain("clear_half_made\n");
  });

  it("keeps and compares who owns an extension, or restore.sh could not replace it", () => {
    const fingerprint = readFileSync(join(infra, "postgres/fingerprint.sql"), "utf8");
    expect(text).toContain("SET ROLE %I; CREATE EXTENSION %I WITH SCHEMA %I; RESET ROLE;");
    expect(fingerprint).toContain("pg_get_userbyid(e.extowner)");
  });
});
