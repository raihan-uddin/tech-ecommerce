import { readdirSync } from "node:fs";
import { join } from "node:path";

// Medusa records the migrations it has run by class name, in one table for all modules. Two
// modules with a migration of the same name: the second one is taken as done and never runs
// (staff-rbac's `sessions_revoked_at` after PR 1608 and PR 1610 both added a
// Migration20261224090000).
describe("module migrations", () => {
  it("no two modules share a migration name", () => {
    const modules = join(__dirname, "..");
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const dir of readdirSync(modules, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      let files: string[];
      try {
        files = readdirSync(join(modules, dir.name, "migrations"));
      } catch {
        continue; // a module without migrations
      }
      for (const file of files) {
        const name = /^(Migration\d+)\.ts$/.exec(file)?.[1];
        if (!name) continue;
        const other = seen.get(name);
        if (other) clashes.push(`${name}: ${other} and ${dir.name}`);
        seen.set(name, dir.name);
      }
    }
    expect(seen.size).toBeGreaterThan(20);
    expect(clashes).toEqual([]);
  });
});
