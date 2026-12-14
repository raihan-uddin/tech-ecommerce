import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Medusa records a module migration as done by its class name. Two modules with the same
// migration name mean the second one never runs: on an installation where the first already
// ran, its table is simply never created (found in CI on 14 Dec: product-check and
// not-found-log both had Migration20261214130000). Every name must be unique across modules.
const modules = path.resolve(__dirname, "../../modules");

const migrations = readdirSync(modules, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => {
    const dir = path.join(modules, d.name, "migrations");
    if (!existsSync(dir)) return [];
    const files = readdirSync(dir).filter((f) => /^Migration\d+\.ts$/.test(f));
    return files.map((f) => {
      const cls = /export class (Migration\d+)/.exec(readFileSync(path.join(dir, f), "utf8"))?.[1];
      return { module: d.name, file: f, cls };
    });
  });

describe("module migrations", () => {
  it("there are migrations to check", () => {
    expect(migrations.length).toBeGreaterThan(10);
  });

  it("each class is named after its file", () => {
    for (const m of migrations) expect(`${m.cls}.ts`).toBe(m.file);
  });

  it("no two modules share a migration name", () => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const m of migrations) {
      const other = seen.get(m.cls!);
      if (other) clashes.push(`${m.cls}: ${other} and ${m.module}`);
      else seen.set(m.cls!, m.module);
    }
    expect(clashes).toEqual([]);
  });
});
