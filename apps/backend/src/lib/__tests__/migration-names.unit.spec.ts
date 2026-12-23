import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Medusa records a module migration as done by its class name, in one mikro_orm_migrations
// table shared by all modules. Two migrations with the same name mean the second one never
// runs: its table or column is simply never created (found in CI on 14 Dec: product-check and
// not-found-log both had Migration20261214130000; again on 24 Dec: expected-restock and
// staff-rbac both had Migration20261224090000, so sessions_revoked_at was never added).
// Every name must be unique across all modules, and within one.
const modules = path.resolve(__dirname, "../../modules");

type Found = { module: string; file: string; cls?: string };

const migrations: Found[] = readdirSync(modules, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => {
    const dir = path.join(modules, d.name, "migrations");
    if (!existsSync(dir)) return [];
    const files = readdirSync(dir).filter((f) => /^Migration.*\.ts$/.test(f));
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
