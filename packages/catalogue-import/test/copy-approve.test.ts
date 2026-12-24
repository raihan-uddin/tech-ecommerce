// #76, #77: the approve step takes staff-approved drafts into copy.csv and page-content.json.
import { spawnSync } from "node:child_process";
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
    expect(lines.join("\n")).toContain("added     ERP 7 (approved 2026-12-26 by manager)");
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

  it("--replace writes an emptied list as [], which the importer takes as clear", async () => {
    await run();
    edit("copy-drafts.csv", ",No web management,", ",,");
    expect((await run()).lines.join("\n")).toMatch(/held +ERP 11/);

    const { lines } = await run({ replace: true });
    expect(lines.join("\n")).toMatch(
      /replaced +ERP 11.*\n +page-content.json cons \(emptied: cleared/,
    );
    const content = pageProducts()[1]!.content as Record<string, unknown>;
    expect(content.cons).toEqual([]);
    expect(validateContent("product_content", content)).toMatchObject({ ok: true });
    // A list that was never written stays out, so staff text in the admin is not cleared.
    expect(pageProducts()[0]!.content).not.toHaveProperty("cons");

    const before = text("page-content.json");
    expect((await run()).lines).toContain("nothing to write");
    expect(text("page-content.json")).toBe(before);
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
    ["no approver", ",approved,2026-12-26,manager\n8,", ",approved,2026-12-26,\n8,", "approved_by"],
    ["a personal name", "2026-12-26,manager\n8,", "2026-12-26,Rahim Uddin\n8,", "never a name"],
    ["no date", ",approved,2026-12-26,manager\n8,", ",approved,,manager\n8,", "approval date"],
    [
      "another status",
      ",approved,2026-12-26,manager\n8,",
      ",yes,2026-12-26,manager\n8,",
      "status must be",
    ],
  ])("refuses an approval with %s", async (_what, from, to, reason) => {
    edit("copy-drafts.csv", from, to);
    const { lines } = await run();
    expect(lines.join("\n")).toMatch(new RegExp(`refused +ERP 7\\n.*${reason}`));
    expect(text("copy.csv")).not.toMatch(/^7,/m);
  });

  it("refuses every row of an ERP id given twice", async () => {
    edit("copy-drafts.csv", "\n8,Acme,X-8,", "\n7,Acme,X-8,");
    edit("copy-drafts.csv", ",draft,,\n", ",approved,2026-12-26,owner\n");
    const out = (await run()).lines.join("\n");
    expect(
      out.match(/refused +ERP 7\n +ERP id 7 is given more than once in the drafts/g),
    ).toHaveLength(2);
    expect(text("copy.csv")).not.toMatch(/^7,/m);
    expect(pageProducts().map((p) => p.external_id)).toEqual(["11"]);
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

  // Each test starts the command two or three times, one after the other: about 0.4 s a start, and
  // several times that on a busy machine. The default 5 s was too little there.
  describe("the command", { timeout: 30_000 }, () => {
    const cli = fileURLToPath(new URL("../src/copy-approve-cli.ts", import.meta.url));
    const command = (...args: string[]) =>
      spawnSync(
        process.execPath,
        [cli, "--client", "north", "--clients-dir", join(root, "clients"), ...args],
        { encoding: "utf8" },
      );

    it("exits 1 when a row was refused or held, after writing the others", () => {
      const refused = command();
      expect(refused.status).toBe(1);
      expect(refused.stdout).toContain(
        "2 added, 0 replaced, 0 unchanged, 0 held (need --replace), 2 refused",
      );
      expect(text("copy.csv")).toMatch(/^7,/m);

      edit("copy-drafts.csv", "fixed 2.8 mm lens", "fixed 3.6 mm lens");
      const held = command();
      expect(held.status).toBe(1);
      expect(held.stdout).toMatch(/held +ERP 7/);
    });

    it("exits 0 when every approved row went through, and 1 on an error", () => {
      // The two failing rows are corrected.
      edit("copy-drafts.csv", "2 year warranty", "Metal body");
      edit("copy-drafts.csv", "It has a built-in microphone and PoE.", "Sound is recorded too.");
      const ok = command();
      expect(ok.stdout).toContain(
        "4 added, 0 replaced, 0 unchanged, 0 held (need --replace), 0 refused",
      );
      expect(ok.status).toBe(0);
      expect(command().status).toBe(0);

      const unknown = spawnSync(
        process.execPath,
        [cli, "--client", "nowhere", "--clients-dir", join(root, "clients")],
        { encoding: "utf8" },
      );
      expect(unknown.status).toBe(1);
      expect(unknown.stderr).toContain("not found");
    });
  });
});
