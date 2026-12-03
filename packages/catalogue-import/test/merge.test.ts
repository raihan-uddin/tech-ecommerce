import { describe, expect, it } from "vitest";
import { buildSnapshot } from "../src/extract.ts";
import { mergeCatalogue, parseAttributes, sameModel, type MergeInputs } from "../src/merge.ts";
import { renderReport } from "../src/report.ts";
import { brands, categories, erpRow, placeholder, research, snap } from "./fixtures.ts";

const run = (over: Partial<MergeInputs> = {}) =>
  mergeCatalogue({
    products: [snap()],
    research: [],
    attributes: [],
    brands,
    categories,
    photos: [],
    ...over,
  });

describe("merge precedence (#62)", () => {
  it("ERP wins for prices, code and cost; trusted research wins for name, brand, model, category, copy", () => {
    const [m] = run({
      products: [snap({ sell_price: "1200.00", code: "HFW1230S" })],
      research: [research({ erp_sell_price: "1000.00" })],
    });
    expect(m).toMatchObject({
      sku: "HFW1230S",
      prices: { cash: 1200, card: null, cost: 800 },
      name: "Dahua DH-IPC-HFW1230S 2MP IR Bullet Network Camera",
      brand: { name: "Dahua", source: "research" },
      model_number: "DH-IPC-HFW1230S",
      mpn: "DH-IPC-HFW1230S",
      category: { handle: "ip-camera", source: "research" },
      content: { short_description: "A 2MP bullet camera for small sites." },
      handle: "dahua-dh-ipc-hfw1230s",
      status: "ready",
      conflicts: [],
    });
    expect(m!.flags).toContain("price_changed_since_research");
    expect(m!.stock.trusted).toBe(false);
  });

  it("low confidence keeps the ERP name, brand and category, and makes a draft", () => {
    const [m] = run({
      research: [research({ confidence: "low", name: "Guess", brand: "Uniview", category: "NVR" })],
    });
    expect(m).toMatchObject({
      name: "DAHUA DH-IPC-HFW1230S 2MP BULLET",
      brand: { name: "Dahua", source: "erp_alias" },
      category: { handle: "cctv-camera", source: "erp_map" },
      status: "draft",
      needs_check: true,
    });
    expect(m!.flags).toEqual(
      expect.arrayContaining(["research_low_confidence", "photo_unverified"]),
    );
    expect(m!.conflicts).toContainEqual({ field: "brand", erp: "Dahua", research: "Uniview" });
  });

  it("unresearched rows are drafts with ERP data only", () => {
    const [m] = run({
      products: [
        snap({ model_name: "CAMERA STAND", code: "PH-0001", erp_category: "CCTV ACCESSORIES" }),
      ],
    });
    expect(m).toMatchObject({
      name: "CAMERA STAND",
      brand: null,
      brand_status: "unknown",
      model_number: null,
      sku: "PH-0001",
      handle: "camera-stand",
      content: null,
      status: "draft",
    });
    expect(m!.flags).toEqual(
      expect.arrayContaining([
        "not_researched",
        "brand_unknown",
        "missing_model_number",
        "missing_photo",
      ]),
    );
  });

  it("generic research brand means no brand, not an unknown one", () => {
    const [m] = run({
      products: [
        snap({ model_name: "BNC CONNECTOR", code: "PH-0002", erp_category: "CCTV ACCESSORIES" }),
      ],
      research: [
        research({
          brand: "Generic",
          model_number: "",
          name: "BNC Connector",
          category: "CCTV Accessories",
        }),
      ],
    });
    expect(m).toMatchObject({
      brand: null,
      brand_status: "generic",
      status: "ready",
      handle: "bnc-connector",
    });
  });

  it("discontinued products are never ready", () => {
    const [m] = run({ research: [research({ discontinued: true })] });
    expect(m!.status).toBe("discontinued");
  });

  it("flags model conflicts but tolerates punctuation and prefixes", () => {
    expect(sameModel("LC3100B", "CAB-LC3100B-IN")).toBe(true);
    expect(sameModel("DS-2CE16DOT-EXLPF", "DS-2CE16D0T-EXLPF")).toBe(false);
    const [m] = run({
      products: [snap({ code: "DS-2CE16DOT-EXLPF", model_name: "HIKVISION DS-2CE16DOT-EXLPF" })],
      research: [
        research({
          brand: "Hikvision",
          model_number: "DS-2CE16D0T-EXLPF",
          category: "HD Analog Camera",
        }),
      ],
    });
    expect(m!.conflicts).toContainEqual({
      field: "model_number",
      erp: "DS-2CE16DOT-EXLPF",
      research: "DS-2CE16D0T-EXLPF",
    });
    expect(m!.model_number).toBe("DS-2CE16D0T-EXLPF");
  });

  it("finds own photos by ERP id before the manufacturer image", () => {
    const [m] = run({
      research: [research()],
      photos: [{ dir: "photos", files: ["10.png", "1.jpg"] }],
    });
    expect(m!.photo).toEqual({
      local: "photos/1.jpg",
      manufacturer_url: "https://example.com/cam.png",
      erp_image: null,
    });
  });

  it("marks same-model duplicates and keeps handles unique", () => {
    const out = run({
      products: [snap({ id: 1 }), snap({ id: 2 })],
    });
    expect(out.map((m) => m.handle)).toEqual(["dahua-dh-ipc-hfw1230s", "dahua-dh-ipc-hfw1230s-2"]);
    expect(out.every((m) => m.flags.includes("possible_duplicate"))).toBe(true);
  });
});

describe("parseAttributes", () => {
  it("types values and flags what it cannot parse", () => {
    const { values, flags } = parseAttributes({
      "signal (HD analog / IP)": "HD analog",
      resolution_mp: "4K",
      channels: "8",
      audio: "yes",
      lens: "2.8 mm",
      power: "PoE/12V",
      needs_check: "yes",
    });
    expect(values).toEqual({ signal: "hd_analog", channels: 8, audio: true, lens: "2.8 mm" });
    expect(flags).toEqual([
      "attribute_unparsed:resolution_mp",
      "attribute_unparsed:power",
      "attributes_need_check",
    ]);
  });
});

describe("report", () => {
  it("holds counts only: no prices or costs, and is stable across runs", () => {
    const now = new Date("2026-12-03T00:00:00Z");
    const s = buildSnapshot(
      [erpRow({ sell_price: "98765.00", purchase_price: "87654.00", stock: "4321" })],
      {
        database: "erp",
        placeholder,
        rawRows: null,
        now,
      },
    );
    const merged = mergeCatalogue({
      products: s.products,
      research: [research()],
      attributes: [],
      brands,
      categories,
      photos: [],
    });
    const md = renderReport(s, merged, categories);
    for (const secret of ["98765", "87654", "4321", "2026-12-03"]) expect(md).not.toContain(secret);
    expect(md).toContain("| Active ERP products (excluding service items) | 1 |");
    expect(renderReport(s, merged, categories)).toBe(md);
  });
});
