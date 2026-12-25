// #7: no client name appears in code outside clients/. Names come from clients/*/client.json,
// so this file itself stays client-neutral.
import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultClientsDir, listClients, loadClient } from "../src/index.ts";

const root = join(defaultClientsDir, "..");
const scanned = ["apps", "packages", "e2e"];
// Build and test output, none of it in git (.gitignore): reading it only costs time.
const skipDirs = new Set([
  "node_modules",
  "dist",
  ".next",
  ".medusa",
  ".turbo",
  "coverage",
  "playwright-report",
  "test-results",
  "static",
  "uploads",
]);
// Raw Figma variable export: mode names carry client names (owned by the design-system engineer).
// apps/storefront/public/brand: ignored build copy of clients/<id>/brand (scripts/copy-brand.ts).
const skipPaths = new Set(["packages/tokens/figma", "apps/storefront/public/brand"]);
const codeExt = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".css",
  ".scss",
  ".html",
]);

function* codeFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const output = skipDirs.has(entry.name) || entry.name.startsWith(".next-old-");
      if (!output && !skipPaths.has(relative(root, path))) yield* codeFiles(path);
    } else if (codeExt.has(extname(entry.name))) {
      yield path;
    }
  }
}

describe("client neutrality", () => {
  it("app and package code never names a client", () => {
    const names = listClients().flatMap((id) => {
      const c = loadClient(id);
      return [id, c.displayName, c.legalName];
    });
    const pattern = new RegExp(
      names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
      "i",
    );
    const hits: string[] = [];
    for (const dir of scanned) {
      for (const file of codeFiles(join(root, dir))) {
        if (pattern.test(readFileSync(file, "utf8"))) hits.push(relative(root, file));
      }
    }
    expect(hits, "move client-specific values into clients/<id>/").toEqual([]);
    // Some 2,500 files are read: on a busy machine that took longer than Vitest's 5 s (issue 2084).
  }, 30_000);
});
