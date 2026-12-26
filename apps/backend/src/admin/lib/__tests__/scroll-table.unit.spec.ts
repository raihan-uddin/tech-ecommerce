import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// A table that is not in a scroll box makes the whole page scroll sideways on a phone. The admin
// e2e check sees only tables that have rows in its database, so the source is checked here.
it("every table on our admin screens is a ScrollTable", () => {
  const admin = path.join(__dirname, "../..");
  const bare = readdirSync(admin, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx") && !f.endsWith("scroll-table.tsx"))
    .filter((f) => /<Table[\s>]/.test(readFileSync(path.join(admin, f), "utf8")));
  expect(bare).toEqual([]);
});
