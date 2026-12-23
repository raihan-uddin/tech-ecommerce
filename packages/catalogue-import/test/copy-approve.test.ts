// #76, #77: the approve step takes staff-approved drafts into copy.csv and page-content.json.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateContent } from "@technova/clients/content";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { approveCopy } from "../src/copy-approve.ts";
import { loadOwnCopy } from "../src/copy.ts";
import { parseCsv } from "../src/csv.ts";

const fixture = fileURLToPath(new URL("./fixtures/copy-approve/", import.meta.url));

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "copy-approve-"));
  cpSync(fixture, root, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const file = (name: string) => join(root, "clients/north/import", name);
const text = (name: string) => readFileSync(file(name), "utf8");
const run = (opts: { dryRun?: boolean; replace?: boolean; pageContentOnly?: boolean } = {}) =>
  approveCopy({ client: "north", clientsDir: join(root, "clients"), ...opts });
/** Change one thing in a fixture file, failing when the text to change is not there. */
const edit = (name: string, from: string, to: string) => {
  expect(text(name)).toContain(from);
  writeFileSync(file(name), text(name).replace(from, to));
};
const pageProducts = () =>
  (JSON.parse(text("page-content.json")) as { products: Record<string, unknown>[] }).products;

describe("copy-approve", () => {
  it("writes the approved rows, and only those, in the importers' formats", async () => {
    const { lines, ok } = await run();

    expect(text("copy.csv")).toBe(
      [
        "erp_id,name,short_description,key_specs,features,approved",
        '7,,"A 2MP camera for coaxial recorders, with a fixed 2.8 mm lens.",Resolution: 2 MP; Power: 12 V DC,Smart IR; Switchable output,2026-12-26',
        '11,,"A 16-port PoE switch for IP cameras, with two uplink ports.",PoE ports: 16; Uplink ports: 2,Extend mode to 250 m,2026-12-27',
        "",
      ].join("\n"),
    );
    expect(pageProducts()).toEqual([
      {
        external_id: "7",
        content: {
          best_for: ["Shops", "Small offices"],
          summary_bn: "কোএক্সিয়াল রেকর্ডারের জন্য 2MP ক্যামেরা।",
        },
      },
      {
        external_id: "11",
        content: {
          best_for: ["IP camera systems", "Offices"],
          cons: ["No web management"],
          in_box: ["Switch", "Power cord, 1.5 m", "Rack ears"],
          summary_bn: "IP ক্যামেরার জন্য 16 পোর্টের PoE সুইচ।",
        },
      },
    ]);

    // Both files pass the checks of the importers that read them.
    const copy = loadOwnCopy(parseCsv(text("copy.csv")), new Set([7, 11]));
    expect(copy.get(7)?.key_specs).toEqual({ Resolution: "2 MP", Power: "12 V DC" });
    for (const p of pageProducts())
      expect(validateContent("product_content", p.content)).toMatchObject({ ok: true });

    expect(ok).toBe(false); // two rows were refused
    expect(lines.join("\n")).toContain("added     ERP 7 (approved 2026-12-26 by MR)");
    expect(lines.join("\n")).toContain("added     ERP 11 (approved 2026-12-27 by owner)");
    expect(lines.join("\n")).toContain(
      "summary: 2 added, 0 replaced, 0 unchanged, 0 held (need --replace), 2 refused, 1 still draft",
    );
  });

  it("changes nothing on a second run", async () => {
    await run();
    const before = [text("copy.csv"), text("page-content.json")];
    const { lines } = await run();
    expect([text("copy.csv"), text("page-content.json")]).toEqual(before);
    expect(lines.join("\n")).toContain("summary: 0 added, 0 replaced, 2 unchanged");
    expect(lines).toContain("nothing to write");
  });

  it("keeps a product already approved with other text unless --replace", async () => {
    await run();
    // The owner gave the product a store name, then the draft text was corrected.
    edit("copy.csv", "7,,", "7,Acme X-7 Camera,");
    edit("copy-drafts.csv", "fixed 2.8 mm lens", "fixed 3.6 mm lens");
    edit("copy-drafts.csv", "Shops; Small offices", "Shops");
    const before = [text("copy.csv"), text("page-content.json")];

    const held = await run();
    expect(held.ok).toBe(false);
    expect(held.lines.join("\n")).toMatch(/held +ERP 7\n +already approved with other text/);
    expect([text("copy.csv"), text("page-content.json")]).toEqual(before);

    const replaced = await run({ replace: true });
    expect(replaced.lines.join("\n")).toContain("replaced  ERP 7");
    expect(text("copy.csv")).toContain("7,Acme X-7 Camera,");
    expect(text("copy.csv")).toContain("fixed 3.6 mm lens");
    expect(text("copy.csv")).not.toContain("fixed 2.8 mm lens");
    expect(pageProducts()[0]).toMatchObject({ external_id: "7", content: { best_for: ["Shops"] } });
  });

  it("keeps a row of copy.csv that came from elsewhere, and other text in page-content.json", async () => {
    writeFileSync(
      file("copy.csv"),
      "erp_id,name,short_description,key_specs,features,approved\n7,,An older approved text.,,,2026-12-01\n",
    );
    writeFileSync(
      file("page-content.json"),
      JSON.stringify({
        products: [{ external_id: "11", content: { pros: ["Quiet"] }, seo: { seo_title: "T" } }],
        categories: [{ handle: "nvr", content: { description: "Recorders." } }],
      }),
    );
    const { lines } = await run();
    expect(lines.join("\n")).toMatch(/held +ERP 7/);
    expect(text("copy.csv")).toContain("7,,An older approved text.,,,2026-12-01");
    const page = JSON.parse(text("page-content.json")) as Record<string, unknown[]>;
    expect(page.categories).toEqual([{ handle: "nvr", content: { description: "Recorders." } }]);
    expect(page.products).toHaveLength(1);
    expect(page.products![0]).toMatchObject({
      external_id: "11",
      seo: { seo_title: "T" },
      content: { pros: ["Quiet"], cons: ["No web management"] },
    });
  });

  it("refuses a row that fails the draft checks", async () => {
    const { lines } = await run();
    expect(lines.join("\n")).toMatch(/refused +ERP 9\n +features has a price, warranty/);
    expect(text("copy.csv")).not.toMatch(/^9,/m);
    expect(pageProducts().map((p) => p.external_id)).not.toContain("9");
  });

  it.each([
    ["no approver", ",approved,2026-12-26,MR\n8,", ",approved,2026-12-26,\n8,", "approved_by"],
    ["a personal name", "2026-12-26,MR\n8,", "2026-12-26,Rahim Uddin\n8,", "never a name"],
    ["no date", ",approved,2026-12-26,MR\n8,", ",approved,,MR\n8,", "approval date"],
    ["another status", ",approved,2026-12-26,MR\n8,", ",yes,2026-12-26,MR\n8,", "status must be"],
  ])("refuses an approval with %s", async (_what, from, to, reason) => {
    edit("copy-drafts.csv", from, to);
    const { lines } = await run();
    expect(lines.join("\n")).toMatch(new RegExp(`refused +ERP 7\\n.*${reason}`));
    expect(text("copy.csv")).not.toMatch(/^7,/m);
  });

  it("refuses a description that repeats another shop's text for the same product", async () => {
    const { lines } = await run();
    expect(lines.join("\n")).toMatch(
      /refused +ERP 10\n +short_description repeats another shop's text for this product \(1 shared sentence/,
    );
    expect(text("copy.csv")).not.toMatch(/^10,/m);
    expect(pageProducts().map((p) => p.external_id)).not.toContain("10");
  });

  it("--dry-run prints what would change and writes nothing", async () => {
    const { lines } = await run({ dryRun: true });
    expect(existsSync(file("copy.csv"))).toBe(false);
    expect(existsSync(file("page-content.json"))).toBe(false);
    const out = lines.join("\n");
    expect(out).toContain(
      'copy.csv short_description: "A 2MP camera for coaxial recorders, with a fixed 2.8 mm lens."',
    );
    expect(out).toContain('page-content.json best_for: "Shops; Small offices"');
    expect(out).toContain("[dry-run] would write clients/north/import/copy.csv (2 products)");
    expect(out).toContain(
      "[dry-run] would write clients/north/import/page-content.json (2 products)",
    );
  });

  describe("a shop without ownCopy", () => {
    beforeEach(() => edit("import.json", '"ownCopy": true', '"ownCopy": false'));

    it("stops before writing: the import refuses a copy.csv without ownCopy", async () => {
      await expect(run()).rejects.toThrow(/no "ownCopy": true/);
      expect(existsSync(file("copy.csv"))).toBe(false);
      expect(existsSync(file("page-content.json"))).toBe(false);
      expect((await run({ dryRun: true })).lines[0]).toMatch(/^note: .*no "ownCopy": true/);
    });

    it("--page-content-only writes page-content.json alone", async () => {
      const { lines } = await run({ pageContentOnly: true });
      expect(existsSync(file("copy.csv"))).toBe(false);
      expect(pageProducts().map((p) => p.external_id)).toEqual(["7", "11"]);
      expect(lines.join("\n")).not.toContain("copy.csv");
    });
  });
});
