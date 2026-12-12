import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ClientConfigError, listClients } from "../src/index.ts";
import { resolveImport } from "../src/import-config.ts";

/** A temp clients/ folder with one import.json per client. */
function tempImports(files: Record<string, unknown>): string {
  const dir = join(mkdtempSync(join(tmpdir(), "import-")), "clients");
  mkdirSync(dir);
  for (const [id, body] of Object.entries(files)) {
    mkdirSync(join(dir, id, "import"), { recursive: true });
    writeFileSync(join(dir, id, "import", "import.json"), JSON.stringify(body));
  }
  return dir;
}

const owner = { erpDatabase: "shop_erp", outDir: "data/owner/.out", report: "owner/REPORT.md" };
const seller = { catalogueFrom: "owner", outDir: "data/seller/.out", report: "seller/REPORT.md" };

describe("resolveImport", () => {
  it("a client with its own catalogue reads its own folder", () => {
    const dir = tempImports({ owner });
    expect(resolveImport("owner", dir)).toEqual({
      root: dirname(dir),
      dir: join(dir, "owner", "import"),
      ownDir: join(dir, "owner", "import"),
      config: owner,
    });
  });

  it("catalogueFrom reads the other client's folder; the client's own keys win", () => {
    const dir = tempImports({ owner, seller: { ...seller, copyApproved: false } });
    expect(resolveImport("seller", dir)).toEqual({
      root: dirname(dir),
      dir: join(dir, "owner", "import"),
      ownDir: join(dir, "seller", "import"),
      config: {
        erpDatabase: "shop_erp",
        outDir: "data/seller/.out",
        report: "seller/REPORT.md",
        copyApproved: false,
      },
    });
  });

  it.each([
    ["no import.json", {}, "seller", /import\.json not found/],
    ["an unknown client", { seller }, "seller", /owner.*not found/],
    ["itself", { seller: { ...seller, catalogueFrom: "seller" } }, "seller", /another client/],
    ["a path", { seller: { ...seller, catalogueFrom: "../x" } }, "seller", /another client/],
    [
      "no outDir of its own",
      { owner, seller: { ...seller, outDir: undefined } },
      "seller",
      /"outDir" is required/,
    ],
    [
      "no report of its own",
      { owner, seller: { ...seller, report: undefined } },
      "seller",
      /"report" is required/,
    ],
    [
      "a chain",
      { owner, seller, third: { ...seller, catalogueFrom: "seller" } },
      "third",
      /takes its catalogue from another client/,
    ],
  ])("stops on %s", (_name, files, id, message) => {
    const dir = tempImports(files);
    expect(() => resolveImport(id, dir)).toThrow(ClientConfigError);
    expect(() => resolveImport(id, dir)).toThrow(message);
  });
});

describe("repo clients", () => {
  const ids = listClients();

  it("every client has an import config with a catalogue behind it", () => {
    for (const id of ids) {
      const { dir, config } = resolveImport(id);
      expect(existsSync(join(dir, "categories.csv")), id).toBe(true);
      expect(config.erpDatabase, id).toBeTruthy();
    }
  });

  it("no two clients write to the same output folder or report", () => {
    const configs = ids.map((id) => resolveImport(id).config);
    expect(new Set(configs.map((c) => c.outDir)).size).toBe(ids.length);
    expect(new Set(configs.map((c) => c.report)).size).toBe(ids.length);
  });

  it("a shared catalogue is shared whole: only the output paths differ", () => {
    for (const id of ids) {
      const { dir, ownDir, config } = resolveImport(id);
      if (dir === ownDir) continue;
      const shared = resolveImport(basename(dirname(dir))).config;
      const differs = Object.keys({ ...shared, ...config }).filter(
        (k) => JSON.stringify(shared[k]) !== JSON.stringify(config[k]),
      );
      // `skuPrefix`: the shop's own prefix for the catalogue's placeholder SKUs; `ownCopy`: the
      // shop's own approved product text, noindex without it (owner, 12 Dec).
      expect(differs.sort(), id).toEqual(["outDir", "ownCopy", "report", "skuPrefix"]);
      // The catalogue files live once, in the shared folder.
      for (const file of ["categories.csv", "category-map.csv", "brands.csv"]) {
        expect(existsSync(join(ownDir, file)), `${id}/${file}`).toBe(false);
      }
    }
  });
});
