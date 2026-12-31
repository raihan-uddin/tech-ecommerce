import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// deploy.sh stops before it changes anything when the release's Postgres or Meilisearch cannot
// open the files on the server (check_data_versions; live_postgres and data_version_problem in
// lib.sh). Moving the files: upgrade-postgres.sh, docs/runbooks/postgres-upgrade.md.

const infra = new URL("../../../infra/", import.meta.url).pathname;
const deploy = readFileSync(join(infra, "scripts/deploy.sh"), "utf8");
const compose = readFileSync(join(infra, "compose.prod.yaml"), "utf8");
const dir = mkdtempSync(join(tmpdir(), "deploy-data-"));
afterAll(() => rmSync(dir, { recursive: true }));

const pgNow = /image: postgres:(\d+)/.exec(compose)![1]!;
const meiliNow = /image: getmeili\/meilisearch:v([\d.]+)/.exec(compose)![1]!;

/** A volume of the server: Postgres's version file, and what upgrade-postgres.sh noted in it. */
type Volume = { version: string; state?: string };
type Files = {
  /** postgres-data, the volume of Postgres 17 and older; "" = there, but empty. */
  old?: Volume;
  /** postgres-data-18 and later, by major version. */
  newer?: Record<number, Volume>;
  meili?: string;
  /** A folder of volumes to copy in as they are. */
  strange?: string;
};

/** Runs check_data_versions for a release with Postgres `release`. */
function check(
  files: Files,
  { release = pgNow, closed = "no", unreadable = false, dockerDown = false } = {},
) {
  mkdirSync(join(dir, "infra"), { recursive: true });
  writeFileSync(
    join(dir, "infra/compose.prod.yaml"),
    compose.replace(/image: postgres:\d+/, `image: postgres:${release}`),
  );
  // The volumes as folders, and a `docker` on the PATH that answers from them and notes every call.
  rmSync(join(dir, "volumes"), { recursive: true, force: true });
  const put = (volume: string, file: string, text: string | undefined) => {
    mkdirSync(join(dir, "volumes", volume, file, ".."), { recursive: true });
    if (text) writeFileSync(join(dir, "volumes", volume, file), text);
  };
  mkdirSync(join(dir, "volumes"));
  if (files.old) put("shop_postgres-data", "PG_VERSION", files.old.version);
  for (const [major, { version, state }] of Object.entries(files.newer ?? {})) {
    put(`shop_postgres-data-${major}`, `${major}/docker/PG_VERSION`, version);
    put(`shop_postgres-data-${major}`, "upgrade-state", state && `${state}\n`);
  }
  if (files.meili !== undefined) put("shop_meili-data", "data.ms/VERSION", files.meili);
  if (files.strange) cpSync(files.strange, join(dir, "volumes"), { recursive: true });
  writeFileSync(join(dir, "calls"), "");
  writeFileSync(
    join(dir, "docker"),
    `#!/usr/bin/env bash
echo "$*" >> "${dir}/calls"
case "$1 $2" in
  "volume ls")
    ${dockerDown ? "exit 1" : ""}
    ls "${dir}/volumes" | grep -E "\${5#name=}" || true ;;
  "run --rm")
    ${unreadable ? "exit 1" : ""}
    # The script's own shell line, on the folder that stands in for the volume.
    volume="${dir}/volumes/\${6%%:*}"
    shift 10
    line=\${1//\\/files/$volume}; shift
    sh -c "$line" "$@" ;;
  *) exit 9 ;;
esac
`,
  );
  chmodSync(join(dir, "docker"), 0o755);
  const fn = /^check_data_versions\(\) \{[\s\S]*?^\}$/m.exec(deploy)![0];
  const res = spawnSync(
    "bash",
    [
      "-c",
      `set -euo pipefail\n. "$1/scripts/lib.sh"\nrelease_dir() { echo "${dir}"; }
      CLOSED=${closed} SCRIPTS=/clone/infra/scripts ENV_DIR=/srv/shop\n${fn}\ncheck_data_versions v2; echo GO`,
      "t",
      infra,
    ],
    {
      encoding: "utf8",
      env: { PATH: `${dir}:${process.env.PATH}`, COMPOSE_PROJECT_NAME: "shop" } as never,
    },
  );
  const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
  return { code: res.status, out: res.stdout.trim(), err: res.stderr.trim(), calls };
}

const GO = { code: 0, out: "GO", err: "" };
const pg17 = { version: "17\n" };
const pg18 = (state?: string) => ({ 18: { version: "18\n", state } });
/** The one sentence it stops with. */
const stop = (...args: Parameters<typeof check>) => {
  const res = check(...args);
  expect(res).toMatchObject({ code: 1, out: "" });
  expect(res.err).toMatch(/^✖ [^\n]+$/);
  return res.err;
};

describe("check_data_versions (deploy.sh)", () => {
  it("goes ahead when the files fit the release", () => {
    // Installed new with 18, moved to 18 by the script, and a shop still on 17.
    expect(check({ newer: pg18(), meili: meiliNow }, { release: "18" })).toMatchObject(GO);
    expect(check({ old: pg17, newer: pg18("live") }, { release: "18" })).toMatchObject(GO);
    expect(check({ old: pg17, meili: meiliNow }, { release: "17" })).toMatchObject(GO);
  });

  it("goes ahead on a first install: no volume (none is made), or empty ones", () => {
    const none = check({});
    expect(none).toMatchObject(GO);
    expect(none.calls.every((call) => call.startsWith("volume ls"))).toBe(true);
    expect(
      check({ old: { version: "" }, newer: { 18: { version: "" } }, meili: "" }),
    ).toMatchObject(GO);
  });

  it("stops while the data is still in an older Postgres, and names the command that moves it", () => {
    for (const newer of [undefined, pg18("copying"), pg18("ready"), pg18("left")]) {
      const err = stop({ old: pg17, newer }, { release: "18" });
      expect(err).toContain("files are from Postgres 17, but this release brings Postgres 18");
      expect(err).toContain("Nothing was changed");
      expect(err).toContain("/clone/infra/scripts/upgrade-postgres.sh /srv/shop v2");
    }
    expect(stop({ old: pg17, newer: pg18("live") }, { release: "19" })).toContain(
      "files are from Postgres 18, but this release brings Postgres 19",
    );
  });

  it("stops an older release that would start with the data from before the upgrade", () => {
    const err = stop({ old: pg17, newer: pg18("live") }, { release: "17" });
    expect(err).toContain("without the orders since then");
    expect(err).toContain("Going back");
    // Not after a failed upgrade, or after going back: the old files are the shop's again.
    for (const state of ["copying", "ready", "left"]) {
      expect(check({ old: pg17, newer: pg18(state) }, { release: "17" })).toMatchObject(GO);
    }
  });

  it("takes a compared copy that is not in use yet only from upgrade-postgres.sh", () => {
    const closed = { release: "18", closed: "yes" };
    expect(check({ old: pg17, newer: pg18("ready") }, closed)).toMatchObject(GO);
    stop({ old: pg17, newer: pg18("copying") }, closed);
  });

  it("stops when two volumes hold a database and nothing says which one is the shop's", () => {
    for (const release of ["17", "18"]) {
      expect(stop({ old: pg17, newer: pg18() }, { release })).toContain("nothing says which one");
    }
  });

  it("stops for any other version of Meilisearch, a patch release too", () => {
    const [major, minor, patch] = meiliNow.split(".").map(Number);
    for (const other of [`${major}.${minor! - 1}.0`, `${major}.${minor}.${patch! + 1}`]) {
      expect(stop({ meili: other })).toContain(`files are from Meilisearch ${other}`);
    }
  });

  it("stops when the files cannot be read, or Docker does not list the volumes", () => {
    expect(stop({ old: pg17 }, { release: "18", dockerDown: true })).toContain("could not read");
    expect(stop({ old: pg17 }, { unreadable: true })).toContain("could not read");
  });

  it("stops when a volume holds files but no version file", () => {
    for (const [volume, file, service] of [
      ["shop_postgres-data", "base/1", "Postgres"],
      ["shop_postgres-data-18", "18/docker/base/1", "Postgres"],
      ["shop_meili-data", "data.ms/x", "Meilisearch"],
    ] as const) {
      const strange = mkdtempSync(join(dir, "strange-"));
      mkdirSync(join(strange, volume, file, ".."), { recursive: true });
      writeFileSync(join(strange, volume, file), "x");
      expect(stop({ strange })).toContain(`volume of ${service} holds files`);
    }
  });

  it("only reads: every container it starts has no network and a read-only volume", () => {
    const { calls } = check({ old: pg17, newer: pg18("live"), meili: meiliNow });
    const runs = calls.filter((call) => call.startsWith("run"));
    expect(runs.length).toBeGreaterThan(2);
    for (const run of runs) expect(run).toMatch(/^run --rm --network none -v \S+:\/files:ro /);
  });

  it("comes before anything changes", () => {
    const main = deploy.slice(deploy.indexOf('\nfetch_release "$VERSION"'));
    const at = main.indexOf('\ncheck_data_versions "$VERSION"');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(main.indexOf('compose "$VERSION" pull'));
  });

  it("keeps the data of each Postgres version in a volume of its own, locally too", () => {
    const local = readFileSync(join(infra, "../compose.yaml"), "utf8");
    for (const file of [compose, local]) {
      const major = /image: postgres:(\d+)/.exec(file)![1];
      expect(file).toContain(`- postgres-data-${major}:/var/lib/postgresql\n`);
    }
  });
});
