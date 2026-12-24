import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Medusa records a module migration as done by its class name, in one mikro_orm_migrations
// table shared by all modules. Two migrations with the same name mean the second one never
// runs: its table or column is simply never created (found in CI on 14 Dec: product-check and
// not-found-log both had Migration20261214130000; again on 24 Dec: expected-restock and
// staff-rbac both had Migration20261224090000, so sessions_revoked_at was never added).
// Every name must be unique across all modules, within one, and across open branches: two pull
// requests can each be green with the same name and clash only once both are merged.
const modules = path.resolve(__dirname, "../../modules");

type Found = { module: string; file: string; cls?: string };

const migrations: Found[] = readdirSync(modules, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => {
    const dir = path.join(modules, d.name, "migrations");
    if (!existsSync(dir)) return [];
    // Every .ts file here is run as a migration, whatever it is called.
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
    return files.map((f) => {
      const cls = /export class (Migration\d+)/.exec(readFileSync(path.join(dir, f), "utf8"))?.[1];
      return { module: d.name, file: f, cls };
    });
  });

// Every class name used more than once, with where: in two modules or twice in one.
function clashes(found: Found[]): string[] {
  const seen = new Map<string, string>();
  const out: string[] = [];
  for (const m of found) {
    const here = `${m.module}/${m.file}`;
    const other = seen.get(m.cls!);
    if (other) out.push(`${m.cls}: ${other} and ${here}`);
    else seen.set(m.cls!, here);
  }
  return out;
}

type Branch = { ref: string; found: Pick<Found, "module" | "file">[] };

// Names that are new here (not on main in the same module) and that another branch gives to another module. The same
// name in the same module is the same file (a stacked branch), or a conflict git itself reports.
function branchClashes(
  here: Pick<Found, "module" | "file">[],
  main: Branch["found"],
  others: Branch[],
): string[] {
  const onMain = new Set(main.map((m) => `${m.module}/${m.file}`));
  return here
    .filter((m) => !onMain.has(`${m.module}/${m.file}`))
    .flatMap((m) =>
      others.flatMap(({ ref, found }) =>
        found
          .filter((o) => o.file === m.file && o.module !== m.module)
          .map((o) => `${m.file}: ${m.module} here and ${o.module} on ${ref}`),
      ),
    );
}

const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: modules, encoding: "utf8", maxBuffer: 1 << 26 })
    .split("\n")
    .filter(Boolean);

// The branches of `origin` this clone knows; CI fetches them before the tests (ci.yml).
function originBranches(): Branch[] {
  return git("for-each-ref", "--format=%(refname)", "refs/remotes/origin").map((ref) => ({
    ref: ref.replace("refs/remotes/", ""),
    found: git("ls-tree", "-r", "--name-only", ref, "--", ".").flatMap((f) => {
      const [, module, file] = /^([^/]+)\/migrations\/([^/]+\.ts)$/.exec(f) ?? [];
      return module && file ? [{ module, file }] : [];
    }),
  }));
}

describe("module migrations", () => {
  it("there are migrations to check", () => {
    expect(migrations.length).toBeGreaterThan(20);
  });

  it("each class is named after its file", () => {
    for (const m of migrations) expect(`${m.cls}.ts`).toBe(m.file);
  });

  it("no two migrations share a name", () => {
    expect(clashes(migrations)).toEqual([]);
  });

  it("no other branch uses a name that is new here for another module", () => {
    const branches = originBranches();
    const main = branches.find((b) => b.ref === "origin/main");
    if (!main) {
      // In CI a missing list of branches is a failure, not a pass without comparing.
      if (process.env.CI) throw new Error("The branches of origin were not fetched (ci.yml).");
      process.stderr.write("migration names: origin/main is not fetched, no branch compared\n");
      return;
    }
    expect(branchClashes(migrations, main.found, branches)).toEqual([]);
  }, 60_000);

  it("the check catches a new name that another branch gives to another module", () => {
    const here = [
      { module: "a", file: "Migration1.ts" }, // on main already
      { module: "b", file: "Migration2.ts" },
      { module: "b", file: "Migration3.ts" },
    ];
    const others = [
      { ref: "origin/feat/x", found: [{ module: "c", file: "Migration2.ts" }] },
      { ref: "origin/feat/old", found: [{ module: "z", file: "Migration1.ts" }] },
      { ref: "origin/feat/stacked", found: [{ module: "b", file: "Migration3.ts" }] },
    ];
    expect(branchClashes(here, [{ module: "a", file: "Migration1.ts" }], others)).toEqual([
      "Migration2.ts: b here and c on origin/feat/x",
    ]);
    // A name main already has in another module is a clash too.
    const main = { ref: "origin/main", found: [{ module: "z", file: "Migration2.ts" }] };
    expect(branchClashes(here, main.found, [main])).toEqual([
      "Migration2.ts: b here and z on origin/main",
    ]);
  });

  it("the check catches a name used in two modules and twice in one module", () => {
    expect(
      clashes([
        { module: "a", file: "Migration1.ts", cls: "Migration1" },
        { module: "b", file: "Migration1.ts", cls: "Migration1" },
        { module: "b", file: "Migration2.ts", cls: "Migration2" },
        { module: "b", file: "Migration2_copy.ts", cls: "Migration2" },
        { module: "c", file: "Migration3.ts", cls: "Migration3" },
      ]),
    ).toEqual([
      "Migration1: a/Migration1.ts and b/Migration1.ts",
      "Migration2: b/Migration2.ts and b/Migration2_copy.ts",
    ]);
  });
});
