import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * restore.sh fills a new database beside the live one and then changes their names (#1723). `docker`
 * and `age` on the PATH stand in for the server: the names of the databases are lines in a file.
 */
const infra = resolve(__dirname, "../../../infra");

type Case = {
  /** Part of the docker or age call that fails. */
  fails?: string;
  /** Part of the docker call that is interrupted: it does nothing and still answers 0. */
  cut?: string;
  apps?: string;
  free?: number;
  tables?: number;
  /** The table of migrations in the backup, and whether the live database has its own one. */
  migrations?: string;
  live?: boolean;
  /** What an earlier restore left. */
  left?: string;
  audit?: string;
  answer?: string;
  db?: string;
};

const DOCKER = `#!/usr/bin/env bash
all="$*"
echo "\${all//$'\\n'/ }" >> "$ROOT/calls"
[ -z "$FAILS" ] || [[ $all != *"$FAILS"* ]] || exit 1
[ -z "$CUT" ] || [[ $all != *"$CUT"* ]] || exit 0
names="$ROOT/names"
case "$all" in
  ps*project=shop*service=postgres*) echo "\${PG_ID:-pg}" ;;
  ps*) printf '%b' "$APPS" ;;
  *"cat > /tmp/restore.dump"*) cat > /dev/null ;;
  *"select oid from pg_database"*) n=\${all##*datname = \\'}; sed -n "s/^\${n%\\'} //p" "$names" ;;
  *pg_size_pretty*) echo "$LEFT" ;;
  *pg_database_size*) echo 100 ;;
  *"df -Pm"*) printf 'head\\nfs 1 1 %s 1 /\\n' "$FREE" ;;
  *" awk "*) echo public.a; echo "public.$MIGRATIONS" ;;
  *"to_regclass"*"is null"*"then"*) echo "$AUDIT" ;;
  *"to_regclass"*"is null"*) [ -n "$LIVE" ] && echo f || echo t ;;
  *"create database "*) n=\${all#*create database \\"}; echo "\${n%%\\"*} 222" >> "$names" ;;
  *"drop database "*) n=\${all#*exists \\"}; sed -i "/^\${n%%\\"*} /d" "$names" ;;
  *"--exit-on-error"*) echo complete ;;
  *"from pg_tables"*) echo "$TABLES" ;;
  *"rename to"*) sed -i -E "s/^$DB /old /; s/^[a-z]+_restore_[^ ]+ /$DB /" "$names" ;;
  *" -f -"*) cat > /dev/null ;;
esac
`;

function restore({ fails = "", cut = "", apps = "", free = 9000, ...rest }: Case = {}) {
  const { tables = 2, audit = "ok", answer = "shop", db = "medusa", live = true, left = "" } = rest;
  const { migrations = db === "medusa" ? "mikro_orm_migrations" : "payload_migrations" } = rest;
  const dir = mkdtempSync(join(tmpdir(), "restore-"));
  writeFileSync(
    join(dir, ".env"),
    "COMPOSE_PROJECT_NAME=shop\nDATABASE_URL=postgres://medusa:x@postgres:5432/medusa\n",
    { mode: 0o600 },
  );
  for (const [file, text] of [
    ["calls", ""],
    ["names", `${db} 111\n`],
    ["backup.age", "x"],
    ["current-release", "v1\n"],
    ["docker", DOCKER],
    ["age", `#!/usr/bin/env bash\n[ "$FAILS" != age ] || exit 1\necho dump\n`],
  ] as const)
    writeFileSync(join(dir, file), text);
  chmodSync(join(dir, "docker"), 0o755);
  chmodSync(join(dir, "age"), 0o755);
  const env = {
    PATH: `${dir}:${process.env.PATH}`,
    ...{ ROOT: dir, FAILS: fails, CUT: cut, APPS: apps, DB: db, AUDIT: audit },
    ...{ FREE: `${free}`, TABLES: `${tables}`, LEFT: left },
    ...{ MIGRATIONS: migrations, LIVE: live ? "yes" : "" },
  };
  const res = spawnSync(
    "bash",
    [join(infra, "scripts/restore.sh"), dir, db, join(dir, "backup.age"), "key"],
    {
      encoding: "utf8",
      input: `${answer}\n`,
      env: env as never,
    },
  );
  const read = (file: string) => readFileSync(join(dir, file), "utf8");
  return {
    code: res.status,
    out: res.stdout + res.stderr,
    calls: read("calls").trim().split("\n"),
    names: read("names").trim().split("\n"),
    /** Runs a printed command days later, when Postgres has a new container; its docker call. */
    later: (command: string) => {
      spawnSync("bash", ["-c", command], { env: { ...env, PG_ID: "new-container" } as never });
      return read("calls").trim().split("\n").at(-1);
    },
  };
}

const UNTOUCHED = "✖ NOT restored: 'medusa' was not touched and has the data from before";

describe("restore.sh", () => {
  it("fills a new database, checks it, and only then changes the names", () => {
    const { code, out, calls, names } = restore();
    expect(out).toContain("✔ restored medusa from");
    expect(code).toBe(0);
    expect(names).toEqual(["old 111", "medusa 222"]);
    const at = (part: string) => calls.findIndex((call) => call.includes(part));
    const order = ["create database", "--exit-on-error", "from pg_tables", "-f -", "rename to"];
    expect(order.map(at)).toEqual(order.map(at).sort((a, b) => a - b));
    expect(at("create database")).toBeGreaterThan(0);
    // Both renames in one call, so in one transaction; nothing is ever removed from the live one.
    expect(calls.filter((call) => call.includes("rename to"))).toHaveLength(1);
    expect(calls.join("\n")).not.toMatch(/--clean|drop database/);
  });

  it("says how to put the old data back and how to delete it", () => {
    const { out, later } = restore();
    const back = /puts it back: (docker exec .*)$/m.exec(out)![1]!;
    const remove = /customers who are erased later.*?: (docker exec .*)$/m.exec(out)![1]!;
    // Both still work after a release has given Postgres a new container.
    expect(later(back)).toMatch(
      /^exec new-container psql -U postgres -c ALTER DATABASE "medusa" RENAME TO "medusa_restore_\w+"; ALTER DATABASE "medusa_before_\w+" RENAME TO "medusa"; ALTER DATABASE "medusa" ALLOW_CONNECTIONS true$/,
    );
    expect(later(remove)).toMatch(
      /^exec new-container psql -U postgres -c DROP DATABASE "medusa_before_\w+"$/,
    );
  });

  it("names what an earlier restore left, and deletes nothing", () => {
    const { code, out, calls } = restore({ left: "payload_before_x|12 MB" });
    expect(code).toBe(0);
    expect(out).toMatch(
      /earlier restore: 'payload_before_x' \(12 MB\).*'DROP DATABASE "payload_be/,
    );
    expect(calls.join("\n")).not.toMatch(/drop database/i);
  });

  it("takes any backup of the right application when the live database is empty", () => {
    expect(restore({ migrations: "b", live: false }).code).toBe(0);
    expect(restore({ db: "payload" }).code).toBe(0);
  });

  it.each<[string, Case, string]>([
    ["a wrong key or a damaged file", { fails: "age" }, "could not be decrypted"],
    ["a file that is no backup", { fails: "pg_restore -l" }, "not a backup"],
    ["a backup of the CMS", { migrations: "payload_migrations" }, "other database (payload)"],
    ["a backup of something else", { migrations: "b" }, "has no table 'mikro_orm_migrations'"],
    ["a full disk", { fails: "cat > /tmp/restore.dump" }, "could not be written"],
    ["too little disk", { free: 1200 }, "1200 MB, 1224 MB needed"],
    ["a restore that fails", { fails: "--exit-on-error" }, "could not be restored completely"],
    ["an interrupted restore", { cut: "--exit-on-error" }, "could not be restored completely"],
    ["missing tables", { tables: 1 }, "has 1 tables, the backup has 2"],
    ["names that cannot be changed", { fails: "rename to" }, "the names could not be changed"],
    ["an interrupted change of names", { cut: "rename to" }, "the names could not be changed"],
  ])(
    "leaves the live database alone for %s",
    (_name, input, message) => {
      const { code, out, names } = restore(input);
      expect(code).toBe(1);
      expect(out).toContain(message);
      expect(out).toContain(UNTOUCHED);
      expect(out).toMatch(/Next: delete the key and the backup file[^\n]*deploy\.sh \S+ v1/);
      expect(out).not.toContain("✔ restored");
      expect(names).toEqual(["medusa 111"]); // the unfinished copy is gone, too
    },
    20_000,
  );

  it("does not take the shop's data for the CMS either", () => {
    const { code, out, names } = restore({ db: "payload", migrations: "mikro_orm_migrations" });
    expect(code).toBe(1);
    expect(out).toContain("this is a backup of the other database (medusa), not of 'payload'");
    expect(names).toEqual(["payload 111"]);
  });

  it("does not start while the shop's apps run, or without the project's name", () => {
    const running = restore({ apps: "storefront\\nmedusa-worker\\nmedusa-server\\n" });
    expect(running.out).toContain("still running: medusa-server medusa-worker. Stop the apps");
    expect(restore({ db: "payload", apps: "storefront-cms\\n" }).out).toContain("storefront-cms.");
    const no = restore({ answer: "yes" });
    expect(no.out).toContain("Cancelled.");
    for (const { code, calls } of [running, no]) {
      expect(code).toBe(1);
      expect(calls.join("\n")).not.toMatch(/create database|restore\.dump/);
    }
  });

  it("asks the database at the end whether the audit log is protected", () => {
    expect(restore().out).toContain("✔ the audit log is protected");
    expect(restore({ audit: "open" }).out).toContain("⚠⚠⚠ the audit log is NOT protected");
    expect(restore({ cut: "--exit-on-error" }).out).toContain("✔ the audit log is protected");
  });
});

describe("backup.sh", () => {
  it("ends when it is interrupted, before it uploads anything", () => {
    const backup = readFileSync(join(infra, "scripts/backup.sh"), "utf8");
    expect(backup.indexOf("trap 'exit 130' INT TERM HUP")).toBeGreaterThan(0);
    expect(backup.indexOf("trap 'exit 130'")).toBeLessThan(backup.indexOf("docker exec -i"));
  });
});
