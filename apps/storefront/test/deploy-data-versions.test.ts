import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// deploy.sh stops before it changes anything when the release's Postgres or Meilisearch cannot
// open the files on the server (check_data_versions, data_version_problem in lib.sh).

const infra = new URL("../../../infra/", import.meta.url).pathname;
const deploy = readFileSync(join(infra, "scripts/deploy.sh"), "utf8");
const compose = readFileSync(join(infra, "compose.prod.yaml"), "utf8");
const dir = mkdtempSync(join(tmpdir(), "deploy-data-"));
afterAll(() => rmSync(dir, { recursive: true }));

const pgNow = /image: postgres:(\d+)/.exec(compose)![1]!;
const meiliNow = /image: getmeili\/meilisearch:v([\d.]+)/.exec(compose)![1]!;

/** Runs check_data_versions with the real compose file; `files`: what the volumes hold. */
function check(files: { pg?: string; meili?: string }, unreadable = false, dockerDown = "") {
  mkdirSync(join(dir, "infra"), { recursive: true });
  writeFileSync(join(dir, "infra/compose.prod.yaml"), compose);
  // A `docker` on the PATH answers for the server; it notes every call.
  writeFileSync(join(dir, "calls"), "");
  writeFileSync(
    join(dir, "docker"),
    `#!/usr/bin/env bash
echo "$*" >> "${dir}/calls"
case "$*" in
  "volume ls"*${dockerDown || "nothing"}*) exit 1 ;;
  "volume ls"*postgres-data*) ${files.pg === undefined ? ":" : "echo shop_postgres-data"} ;;
  "volume ls"*meili-data*) ${files.meili === undefined ? ":" : "echo shop_meili-data"} ;;
  run*shop_postgres-data:/files:ro*PG_VERSION) ${unreadable ? "exit 1" : `printf '%s' "${files.pg}"`} ;;
  run*shop_meili-data:/files:ro*data.ms/VERSION) printf '%s' "${files.meili}" ;;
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
      `set -euo pipefail\n. "$1/scripts/lib.sh"\nrelease_dir() { echo "${dir}"; }\n${fn}\ncheck_data_versions v2; echo GO`,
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

describe("check_data_versions (deploy.sh)", () => {
  it("goes ahead when the files fit the release", () => {
    expect(check({ pg: `${pgNow}\n`, meili: meiliNow })).toMatchObject({
      code: 0,
      out: "GO",
      err: "",
    });
  });

  it("goes ahead on a first install: no volume (none is made), or an empty one", () => {
    const none = check({});
    expect(none).toMatchObject({ code: 0, out: "GO", err: "" });
    expect(none.calls.every((call) => call.startsWith("volume ls"))).toBe(true);
    expect(check({ pg: "", meili: "" })).toMatchObject({ code: 0, out: "GO", err: "" });
  });

  it("stops for another major version of Postgres, older or newer, and says what to do", () => {
    for (const other of [Number(pgNow) - 1, Number(pgNow) + 1]) {
      const res = check({ pg: `${other}\n`, meili: meiliNow });
      expect(res).toMatchObject({ code: 1, out: "" });
      expect(res.err).toContain(`files are from Postgres ${other}`);
      expect(res.err).toContain(`brings Postgres ${pgNow}`);
      expect(res.err).toContain("Nothing was changed");
    }
  });

  it("stops for any other version of Meilisearch, a patch release too", () => {
    const [major, minor, patch] = meiliNow.split(".").map(Number);
    for (const other of [`${major}.${minor! - 1}.0`, `${major}.${minor}.${patch! + 1}`]) {
      const res = check({ pg: pgNow, meili: other });
      expect(res).toMatchObject({ code: 1, out: "" });
      expect(res.err).toContain(`files are from Meilisearch ${other}`);
    }
  });

  it("stops when the files cannot be read", () => {
    const res = check({ pg: pgNow, meili: meiliNow }, true);
    expect(res).toMatchObject({ code: 1, out: "" });
    expect(res.err).toContain("could not read");
  });

  it("stops when Docker does not list the volumes: that is not a first install", () => {
    for (const volume of ["postgres-data", "meili-data"]) {
      const res = check({}, false, volume);
      expect(res).toMatchObject({ code: 1, out: "" });
      expect(res.err).toContain("could not read");
    }
  });

  it("only reads: every container it starts has no network and a read-only volume", () => {
    const runs = check({ pg: pgNow, meili: meiliNow }).calls.filter((call) =>
      call.startsWith("run"),
    );
    expect(runs).toHaveLength(2);
    for (const run of runs) expect(run).toMatch(/^run --rm --network none -v \S+:\/files:ro /);
  });

  it("comes before anything changes", () => {
    const main = deploy.slice(deploy.indexOf('\nfetch_release "$VERSION"'));
    expect(main.indexOf('\ncheck_data_versions "$VERSION"')).toBeGreaterThan(0);
    expect(main.indexOf('\ncheck_data_versions "$VERSION"')).toBeLessThan(
      main.indexOf('compose "$VERSION" pull'),
    );
  });
});
