import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseCheckCsv } from "../product-check-import";
import {
  CHECK_REASONS,
  FlagBody,
  findDuplicateGroups,
  normaliseModel,
  normaliseTitle,
  twinsOf,
  type DuplicateProduct,
} from "../product-checks";

const p = (over: Partial<DuplicateProduct> & { id: string }): DuplicateProduct => ({
  title: `Product ${over.id}`,
  handle: over.id,
  metadata: null,
  variants: [],
  ...over,
});

describe("duplicate detection", () => {
  it("normalises model codes and titles", () => {
    expect(normaliseModel(" ds-1LN6UU/CCA ")).toBe("DS1LN6UUCCA");
    expect(normaliseModel(null)).toBe("");
    expect(normaliseTitle("The Hikvision DS-1LN6UU/CCA Cat6, with Price")).toBe(
      normaliseTitle("hikvision ds 1ln6uu cca cat6"),
    );
  });

  it("groups the same cable listed twice by title (handles -cca and -cca-2)", () => {
    const title = "Hikvision DS-1LN6UU/CCA Cat6 UTP Cable 305m";
    const groups = findDuplicateGroups([
      p({ id: "a", title, handle: "hikvision-ds-1ln6uu-cca" }),
      p({ id: "b", title, handle: "hikvision-ds-1ln6uu-cca-2" }),
      p({ id: "c", title: "Hikvision DS-2CE16 Dome Camera", handle: "dome" }),
    ]);
    expect(groups).toEqual([["a", "b"]]);
    expect(twinsOf(groups).get("b")).toEqual(["a"]);
    expect(twinsOf(groups).has("c")).toBe(false);
  });

  it("groups by an equal model code from metadata or a variant SKU, in any spelling", () => {
    const groups = findDuplicateGroups([
      p({ id: "a", title: "Bullet camera", metadata: { model_number: "DS-2CD1043" } }),
      p({ id: "b", title: "Outdoor eye", metadata: { mpn: "ds 2cd1043" } }),
      p({ id: "c", title: "Another name", variants: [{ sku: "DS2CD1043" }] }),
      p({ id: "d", title: "Unrelated", variants: [{ sku: "XYZ-1" }] }),
    ]);
    expect(groups).toEqual([["a", "b", "c"]]);
  });

  it("does not group short codes, one-word titles or different products", () => {
    expect(
      findDuplicateGroups([
        p({ id: "a", title: "Cable", variants: [{ sku: "A1" }] }),
        p({ id: "b", title: "Cable", variants: [{ sku: "A1" }] }),
        p({ id: "c", title: "Cat6 cable 1 m" }),
        p({ id: "d", title: "Cat6 cable 3 m" }),
      ]),
    ).toEqual([]);
  });

  it("chains links: model match plus title match is one group", () => {
    const groups = findDuplicateGroups([
      p({ id: "a", title: "Alpha unit one", metadata: { mpn: "MODEL-9" } }),
      p({ id: "b", title: "Beta something", metadata: { mpn: "MODEL9" } }),
      p({ id: "c", title: "Beta something" }),
    ]);
    expect(groups).toEqual([["a", "b", "c"]]);
  });
});

describe("flag body", () => {
  it("accepts known reasons, dedupes, and limits the note to 500 characters", () => {
    expect(FlagBody.parse({ reasons: ["duplicate", "duplicate", "other"], note: " hi " })).toEqual({
      reasons: ["duplicate", "other"],
      note: "hi",
    });
    expect(FlagBody.safeParse({ reasons: [] }).success).toBe(false);
    expect(FlagBody.safeParse({ reasons: ["nope"] }).success).toBe(false);
    expect(FlagBody.safeParse({ reasons: ["other"], note: "x".repeat(501) }).success).toBe(false);
    expect(FlagBody.safeParse({ reasons: ["other"], note: "x".repeat(500) }).success).toBe(true);
    expect(FlagBody.safeParse({ reasons: ["other"], draft: "yes" }).success).toBe(false);
    expect(FlagBody.safeParse({ reasons: ["other"], status: "checked" }).success).toBe(false);
  });
});

describe("flag CSV", () => {
  it("reads rows, quoted notes with commas, and reports bad lines", () => {
    const csv = [
      "handle,reasons,note,draft",
      'a,unit_unclear|no_price,"Priced 7,100: metres?",yes',
      "b,duplicate,,no",
      "c,bogus,,no",
      "a,other,,",
      "d,other,,maybe",
    ].join("\n");
    const { rows, errors } = parseCheckCsv(csv);
    expect(rows).toEqual([
      {
        line: 2,
        handle: "a",
        reasons: ["unit_unclear", "no_price"],
        note: "Priced 7,100: metres?",
        draft: true,
      },
      { line: 3, handle: "b", reasons: ["duplicate"], note: undefined, draft: false },
    ]);
    expect(errors).toHaveLength(3);
    expect(errors[0]).toContain("unknown reason bogus");
    expect(errors[1]).toContain("appears twice");
    expect(errors[2]).toContain("not yes or no");
    expect(parseCheckCsv("x,y\n1,2").errors).toHaveLength(1);
  });

  // Every client's flag file (clients/<id>/import/product-checks.csv). Shared code never names a
  // client (packages/clients no-client-names test), so the files are found, not listed.
  const clientsDir = path.resolve(__dirname, "../../../../../clients");
  const checkFiles = readdirSync(clientsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(clientsDir, d.name, "import", "product-checks.csv"))
    .filter((f) => existsSync(f));

  it("there is at least one client flag file", () => {
    expect(checkFiles.length).toBeGreaterThan(0);
  });

  it.each(checkFiles)(
    "%s is valid: known reasons; a row left published is a duplicate or a builder data gap",
    (file) => {
      const { rows, errors } = parseCheckCsv(readFileSync(file, "utf8"));
      expect(errors).toEqual([]);
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) expect(r.reasons.every((x) => CHECK_REASONS.includes(x))).toBe(true);
      // An unclear product is hidden while staff check it. Two kinds of row stay on sale: a possible
      // duplicate, and a missing package-builder attribute (reason `other`, note "builder: ...").
      // Anything else left published fails.
      const bad = rows
        .filter((x) => !x.draft)
        .filter((r) => {
          const duplicate = r.reasons.length === 1 && r.reasons[0] === "duplicate";
          const builderGap =
            r.reasons.length === 1 &&
            r.reasons[0] === "other" &&
            (r.note ?? "").startsWith("builder:");
          return !duplicate && !builderGap;
        })
        .map((r) => `${r.handle}: ${r.reasons.join("|")}`);
      expect(bad).toEqual([]);
    },
  );
});
