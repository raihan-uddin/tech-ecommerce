import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** restore.sh replaces a shop's database: it must know that it can, before it touches it (#1723). */
const infra = resolve(__dirname, "../../../infra");

type Case = {
  from?: string;
  here?: string;
  foreign?: string;
  /** Part of the docker or age call that fails. */
  fails?: string;
};

function restore({ from = "17", here = "17", foreign = "", fails = "nothing-fails" }: Case = {}) {
  const dir = mkdtempSync(join(tmpdir(), "restore-"));
  writeFileSync(
    join(dir, ".env"),
    "COMPOSE_PROJECT_NAME=shop\nDATABASE_URL=postgres://medusa:x@postgres:5432/medusa\n",
    { mode: 0o600 },
  );
  writeFileSync(join(dir, "calls"), "");
  // `docker` and `age` on the PATH answer for the server and note every call.
  writeFileSync(
    join(dir, "docker"),
    `#!/usr/bin/env bash
echo "docker $*" >> "${dir}/calls"
case "$*" in *"${fails}"*) exit 1 ;; esac
case "$*" in
  "ps "*) echo pg ;;
  *"cat > /tmp/restore.dump"*) cat > /dev/null ;;
  "exec pg pg_restore -l "*)
    echo ";     Dumped from database version: ${from}.12"
    echo "2; 3079 16500 EXTENSION - pg_trgm "
    echo "3; 3079 16581 EXTENSION - unaccent " ;;
  *server_version_num*) echo "${here}" ;;
  *pg_has_role*) echo "${foreign}" ;;
  *"psql"*"-f -"*) cat > /dev/null ;;
esac
`,
  );
  writeFileSync(
    join(dir, "age"),
    `#!/usr/bin/env bash\ncase "age" in "${fails}") exit 1 ;; esac\necho dump\n`,
  );
  chmodSync(join(dir, "docker"), 0o755);
  chmodSync(join(dir, "age"), 0o755);
  const res = spawnSync(
    "bash",
    [join(infra, "scripts/restore.sh"), dir, "medusa", "backup.age", "key"],
    {
      encoding: "utf8",
      input: "shop\n",
      env: { PATH: `${dir}:${process.env.PATH}` } as never,
    },
  );
  const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
  // The calls that change the database: the audit log's owner, and the restore itself.
  const changes = calls.filter((call) => / -f -$|--clean/.test(call));
  return { code: res.status, err: res.stderr, calls, changes };
}

describe("restore.sh", () => {
  it("restores a backup of the same or an older Postgres, all of it or nothing", () => {
    for (const here of ["17", "18"]) {
      const res = restore({ here });
      expect(res.err).toBe("");
      expect(res.code).toBe(0);
      const load = res.changes.find((call) => call.includes("--clean"));
      expect(load).toContain("--single-transaction");
    }
  });

  it("asks who owns the extensions of the backup", () => {
    const owner = restore().calls.join("\n");
    expect(owner).toContain("string_to_array('pg_trgm,unaccent', ',')");
  });

  it.each<[string, Case, string]>([
    ["a wrong key or a damaged file", { fails: "age" }, "could not be decrypted"],
    ["a backup that ends too early", { fails: "pg_restore -f /dev/null" }, "read to its end"],
    ["a backup of a newer Postgres", { from: "18" }, "from Postgres 18"],
    ["an extension of another role", { foreign: "unaccent" }, "replace them: unaccent"],
    ["no answer about the versions", { fails: "server_version_num" }, ""],
    ["no answer about the owners", { fails: "pg_has_role" }, "who owns the extensions"],
  ])("changes nothing for %s", (_name, input, message) => {
    const res = restore(input);
    expect(res.code).not.toBe(0);
    expect(res.err).toContain(message);
    expect(res.changes).toEqual([]);
  });

  it("protects the audit log again when the restore itself fails", () => {
    const res = restore({ fails: "--clean" });
    expect(res.code).toBe(1);
    expect(res.err).toContain("the restore failed and was undone");
    expect(res.changes).toHaveLength(3); // released, the restore, protected again
    expect(res.changes[2]).toMatch(/ -f -$/);
  });
});
