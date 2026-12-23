import { describe, expect, it } from "vitest";
import { buildSnapshot } from "../src/extract.ts";
import { sameModelPairs, statedDifferences } from "../src/duplicates.ts";
import { mergeCatalogue, type MergedProduct } from "../src/merge.ts";
import { renderReport } from "../src/report.ts";
import { brands, categories, erpRow, placeholder, policy } from "./fixtures.ts";

// Made-up products: only the fields the check reads.
const p = (erp_id: number, model_number: string | null, erp_name: string, over = {}) =>
  ({
    erp_id,
    model_number,
    erp_name,
    handle: `h-${erp_id}`,
    published: true,
    brand: { name: "Acme", handle: "acme", source: "research" },
    ...over,
  }) as MergedProduct;

describe("published products with the same model number (issue 73)", () => {
  it("pairs them whatever the case, spaces or hyphens", () => {
    const pairs = sameModelPairs([
      p(3, "ab 12-0x", "ACME AB 12-0X CAMERA"),
      p(1, "AB-120X", "ACME AB-120X"),
      p(2, "AB-120Y", "ACME AB-120Y"),
    ]);
    expect(pairs.map((x) => [x.model, x.a.erp_id, x.b.erp_id, x.differs])).toEqual([
      ["AB120X", 1, 3, []],
    ]);
  });

  it("three products with one model number are three pairs", () => {
    const pairs = sameModelPairs([1, 2, 3].map((id) => p(id, "AB-120X", "ACME AB-120X")));
    expect(pairs.map((x) => [x.a.erp_id, x.b.erp_id])).toEqual([
      [1, 2],
      [1, 3],
      [2, 3],
    ]);
  });

  it("leaves out drafts, products without a model number and very short codes", () => {
    expect(
      sameModelPairs([
        p(1, "AB-120X", "A"),
        p(2, "AB-120X", "A", { published: false }),
        p(3, null, "B"),
        p(4, null, "B"),
        p(5, "K1", "C"),
        p(6, "K-1", "C"),
      ]),
    ).toEqual([]);
  });

  it.each([
    ["capacity", "ACME DISK X9 1TB", "ACME DISK X9 2 TB"],
    ["length", "ACME LEAD X9 3M", "ACME LEAD X9 5 METER"],
    ["colour", "ACME BOX X9 BLACK", "ACME BOX X9 WHITE"],
    ["lines or ports", "ACME PABX X9 8 LINE", "ACME PABX X9 16 LINES"],
    ["lines or ports", "ACME SWITCH X9 8 PORT", "ACME SWITCH X9 16PORTS"],
    ["lens", "ACME CAM X9 2.8MM", "ACME CAM X9 3.6MM"],
  ])("a different %s in both names is a variant", (what, a, b) => {
    const [pair] = sameModelPairs([p(1, "X9-100", a), p(2, "X9-100", b)]);
    expect(pair!.differs).toHaveLength(1);
    expect(pair!.differs[0]).toContain(what);
  });

  it("the same value written two ways, or stated on one side only, is not a difference", () => {
    expect(statedDifferences(p(1, "X9", "DISK 2TB 5 METRE"), p(2, "X9", "DISK 2.0 TB 5M"))).toEqual(
      [],
    );
    expect(statedDifferences(p(1, "X9", "DISK 2TB BLACK"), p(2, "X9", "DISK"))).toEqual([]);
  });

  it("a number inside the model number is not a stated value", () => {
    expect(
      statedDifferences(p(1, "NK2 8CH", "ACME NK2 8CH KIT"), p(2, "NK2-8CH", "ACME NK2-8CH 4CH")),
    ).toEqual([]);
  });

  it("two brands using one code are not one product", () => {
    const other = { brand: { name: "Bolt", handle: "bolt", source: "research" } };
    const [pair] = sameModelPairs([
      p(1, "RJ-450", "ACME RJ-450"),
      p(2, "RJ-450", "BOLT RJ-450", other),
    ]);
    expect(pair!.differs).toEqual(["brand: Acme vs Bolt"]);
  });

  it("the report warns with both products, publishes both, and only counts variants", () => {
    const rows = [
      erpRow({
        erp_category: "NVR",
        id: 1,
        model_name: "DAHUA DH-AB120X CAMERA",
        code: "DH-AB120X",
      }),
      erpRow({
        erp_category: "NVR",
        id: 2,
        model_name: "DAHUA DH AB120X CAMERA",
        code: "DH AB120X",
      }),
      erpRow({
        erp_category: "NVR",
        id: 3,
        model_name: "DAHUA DH-PX900 PABX 8 LINE",
        code: "DH-PX900",
      }),
      erpRow({
        erp_category: "NVR",
        id: 4,
        model_name: "DAHUA DH-PX900 PABX 16 LINE",
        code: "DH-PX900",
      }),
    ];
    const s = buildSnapshot(rows, {
      database: "erp",
      placeholder,
      rawRows: null,
      now: new Date("2026-12-03T00:00:00Z"),
    });
    const merged = mergeCatalogue({
      products: s.products,
      research: [],
      attributes: [],
      brands,
      categories,
      photos: [],
      policy,
      overrides: new Map([[2, { model_number: "DH-AB120X" }]]),
    });
    expect(merged.map((m) => m.published)).toEqual([true, true, true, true]);
    const md = renderReport(s, merged, categories, []);
    const [one, two] = merged;
    expect(md).toContain(
      `| DHAB120X | 1 | ${one!.handle} | ${one!.erp_name} | 2 | ${two!.handle} | ${two!.erp_name} |`,
    );
    expect(md).not.toContain("| DHPX900 |");
    expect(md).toContain("1 pairs. A warning only");
    expect(md).toContain("1 more pairs are variants");
  });
});
