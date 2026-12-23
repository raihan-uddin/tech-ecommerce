import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildSnapshot } from "../src/extract.ts";
import {
  mergeCatalogue,
  parseAttributes,
  sameModel,
  warrantyMonths,
  type MergeInputs,
} from "../src/merge.ts";
import { renderReport } from "../src/report.ts";
import { brands, categories, erpRow, placeholder, policy, research, snap } from "./fixtures.ts";

const clientsDir = fileURLToPath(new URL("../../../clients", import.meta.url));

const run = (over: Partial<MergeInputs> = {}) =>
  mergeCatalogue({
    products: [snap()],
    research: [],
    attributes: [],
    brands,
    categories,
    photos: [],
    policy,
    ...over,
  });

describe("owner decisions (3 Dec)", () => {
  const unpriced = { sell_price: "0.00" };

  it("no cash price + otherwise ready → call for price, published", () => {
    const [m] = run({ products: [snap(unpriced)], research: [research()] });
    expect(m).toMatchObject({ status: "call_for_price", call_for_price: true, published: true });
    expect(m!.prices.cash).toBeNull();
  });

  it("no cash price and not sellable otherwise → draft", () => {
    const [m] = run({
      products: [snap({ ...unpriced, model_name: "BULB", code: "PH-1", erp_category: "CCTV" })],
    });
    expect(m).toMatchObject({ status: "draft", call_for_price: false, published: false });
  });

  it("decimal cable prices round up and sell per metre; other decimals are flagged", () => {
    const [cable, connector] = run({
      products: [
        snap({ id: 1, model_name: "CAT 6 CABLE", sell_price: "23.30" }),
        snap({ id: 2, model_name: "RJ45 CONNECTOR", sell_price: "4.50" }),
      ],
    });
    expect(cable!.prices).toMatchObject({ cash: 24, cash_erp: 23.3 });
    expect(cable!.metadata).toEqual({ unit: "m", sell_by_length: true });
    expect(connector!.prices.cash).toBe(5);
    expect(connector!.metadata).toEqual({});
    expect(connector!.flags).toContain("decimal_price_not_metre");
  });

  // Issue 840: the ERP holds some per-metre rates without decimals. Each client's own rule
  // (import.json `metreWholeAmount`) is checked against made-up amounts.
  describe.each(
    readdirSync(clientsDir)
      .map((id) => join(clientsDir, id, "import/import.json"))
      .filter((file) => existsSync(file))
      .map((file) => JSON.parse(readFileSync(file, "utf8")).metreWholeAmount)
      .filter(Boolean) as { namePattern: string; below: number }[],
  )("whole-taka per-metre rule %#", ({ namePattern, below }) => {
    const metreWhole = { name: new RegExp(namePattern, "i"), below };
    const metre = (model_name: string, amount: number) =>
      run({
        products: [snap({ model_name, sell_price: `${amount}.00` })],
        policy: { ...policy, metreWhole },
      })[0]!.metadata;

    it.each([
      "UTP CAT 6 CABLE GREY",
      "NETWORKING CABLE CAT-6 OUT DOOR",
      "CAT6 305M UTP CABLE",
      "CAT 5 CABLE",
      "6 CORE FIBER CABLE",
    ])("%s under the limit sells per metre", (name) => {
      expect(metre(name, below - 1)).toEqual({ unit: "m", sell_by_length: true });
    });

    it.each([
      "1M UTP CAT 6 PATCH CABLE",
      "1METER CAT-6 PATCH CORD",
      "CAT-6 CONNECTOR",
      "CAT6A RJ45 SHIELDED CONNECTOR",
      "SATA CABLE",
      "HDMI CABLE 1.5M",
      "DVR POWER CABLE",
      "VIDEO BALLOON",
    ])("%s stays per piece", (name) => {
      expect(metre(name, 1)).toEqual({});
    });

    it("a box at a whole price stays per piece", () => {
      expect(metre("UTP CAT 6 CABLE GREY", below)).toEqual({});
      expect(metre("CAT 6 CABLE", 7100)).toEqual({});
      expect(metre("FIBER MEDIA CONVERTER", 1850)).toEqual({});
    });
  });

  it("without the whole-taka rule only decimal prices sell per metre", () => {
    const [m] = run({ products: [snap({ model_name: "UTP CAT 6 CABLE", sell_price: "8.00" })] });
    expect(m!.metadata).toEqual({});
  });

  it("excluded ERP categories are never published", () => {
    const [m] = run({
      products: [snap({ erp_category: "PROJECTOR RENT" })],
      research: [research()],
    });
    expect(m).toMatchObject({ status: "excluded", published: false });
  });

  it("launch gate: unresearched but branded, priced and categorised → published, noindex, needs photo", () => {
    const [m] = run({ products: [snap({ erp_category: "NVR" })] });
    expect(m).toMatchObject({
      status: "published",
      published: true,
      indexed: false,
      metadata: { needs_photo: true, seo_noindex: true },
      draft_reasons: [],
    });
  });

  it("launch gate: photo + checked copy → indexed, no noindex", () => {
    const [m] = run({ research: [research()], photos: [{ dir: "p", files: ["1.jpg"] }] });
    expect(m).toMatchObject({ status: "published", indexed: true, metadata: {} });
  });

  it("a manufacturer image from low-confidence research is not a photo", () => {
    const [m] = run({
      products: [snap({ erp_category: "NVR" })],
      research: [research({ confidence: "low" })],
    });
    expect(m!.photo.manufacturer_url).toBe("https://example.com/cam.png");
    expect(m!.metadata).toMatchObject({ needs_photo: true, seo_noindex: true });
    expect(m!.flags).toContain("photo_unverified");
  });

  it("launch gate: photo but low-confidence copy → published, noindex", () => {
    const [m] = run({
      products: [snap({ erp_category: "NVR" })],
      research: [research({ confidence: "low" })],
      photos: [{ dir: "p", files: ["1.jpg"] }],
    });
    expect(m).toMatchObject({
      status: "published",
      indexed: false,
      metadata: { seo_noindex: true },
    });
    expect(m!.metadata.needs_photo).toBeUndefined();
  });

  it("copyApproved: low-confidence copy with a photo is indexed; no photo or no copy is not", () => {
    const approved = { ...policy, copyApproved: true };
    const base = { products: [snap({ erp_category: "NVR" })], policy: approved };
    const photos = [{ dir: "p", files: ["1.jpg"] }];
    const [withPhoto] = run({ ...base, research: [research({ confidence: "low" })], photos });
    expect(withPhoto).toMatchObject({ status: "published", indexed: true });
    expect(withPhoto!.metadata.seo_noindex).toBeUndefined();

    const [noPhoto] = run({ ...base, research: [research({ confidence: "low" })] });
    expect(noPhoto!.metadata).toMatchObject({ needs_photo: true, seo_noindex: true });

    const [noCopy] = run({ ...base, photos });
    expect(noCopy).toMatchObject({ indexed: false, metadata: { seo_noindex: true } });
  });

  it("launch gate: no brand and no model, or no leaf category → draft with reasons", () => {
    const [m] = run({
      products: [snap({ model_name: "BULB", code: "PH-1", erp_category: "CCTV" })],
    });
    expect(m!.draft_reasons).toEqual(["category_not_leaf", "no_brand_or_model"]);
  });

  it("launch gate flag: publishRequiresPhoto keeps photo-less products as drafts", () => {
    const [m] = run({
      products: [snap({ erp_category: "NVR" })],
      policy: { ...policy, publishRequiresPhoto: true },
    });
    expect(m).toMatchObject({ status: "draft", draft_reasons: ["missing_photo"] });
  });

  it("lists O-for-zero code typos with a suggestion, without changing the SKU", () => {
    const [m] = run({ products: [snap({ code: "DS-2CE16DOT-EXLPF" })] });
    expect(m!.code_typo).toEqual({ erp: "DS-2CE16DOT-EXLPF", suggested: "DS-2CE16D0T-EXLPF" });
    expect(m!.sku).toBe("DS-2CE16DOT-EXLPF");
  });

  it("never leaves an empty SKU or name", () => {
    const [m] = run({ products: [snap({ code: "", model_name: "  " })] });
    expect(m!.sku).toBe("PH-1");
    expect(m!.flags).toContain("missing_name");
    const [named] = run({ products: [snap({ model_name: "  " })], research: [research()] });
    expect(named!.flags).not.toContain("missing_name");
  });

  it("does not use suspect codes as handle suffixes", () => {
    const out = run({
      products: [
        snap({ id: 1, model_name: "NVR", code: "PH-1", erp_category: "NVR" }),
        snap({ id: 2, model_name: "NVR", code: "4G SOLAR PAN", erp_category: "NVR" }),
      ],
    });
    expect(out.map((m) => m.handle)).toEqual(["nvr-2", "nvr-3"]);
  });
});

describe("merge precedence (#62)", () => {
  it("ERP wins for prices, code and cost; trusted research wins for name, brand, model, category, copy", () => {
    const [m] = run({
      products: [snap({ sell_price: "1200.00", code: "HFW1230S" })],
      research: [research()],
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
      status: "published",
      conflicts: [],
    });
    expect(m!.stock?.trusted).toBe(false);
  });

  it("low confidence keeps the ERP name, brand and category, and makes a draft", () => {
    const [m] = run({
      research: [research({ confidence: "low", name: "Guess", brand: "Uniview", category: "NVR" })],
    });
    expect(m).toMatchObject({
      // The ERP name in the shop's pattern (issue 765); the raw one stays in erp_name.
      name: "Dahua DH-IPC-HFW1230S 2MP Bullet",
      erp_name: "DAHUA DH-IPC-HFW1230S 2MP BULLET",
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
      name: "Camera Stand",
      erp_name: "CAMERA STAND",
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
      status: "published",
      handle: "bnc-connector",
    });
  });

  it("drops key_specs from low-confidence (inferred) research; trusted specs stay", () => {
    const [low] = run({ research: [research({ confidence: "low" })] });
    expect(low!.content!.key_specs).toEqual({});
    expect(low!.flags).toContain("low_confidence_specs_dropped");
    const [high] = run({ research: [research()] });
    expect(high!.content!.key_specs).toEqual({ Resolution: "2MP" });
  });

  it("an unparseable manufacturer image URL is flagged and not a photo; the merge goes on", () => {
    const [m] = run({
      research: [research({ image_url: "not a url" })],
      policy: { ...policy, blockedImageHosts: new Set(["example.com"]) },
    });
    expect(m!.flags).toEqual(
      expect.arrayContaining(["manufacturer_image_url_invalid", "missing_photo"]),
    );
    expect(m).toMatchObject({ status: "published", indexed: false });
  });

  it.each(["javascript:alert(1)", "data:image/png;base64,AAAA", "ftp://example.org/a.png"])(
    "a non-web image URL (%s) is invalid and not a photo",
    (url) => {
      const [m] = run({ research: [research({ image_url: url })] });
      expect(m!.flags).toEqual(
        expect.arrayContaining(["manufacturer_image_url_invalid", "missing_photo"]),
      );
      expect(m!.indexed).toBe(false);
    },
  );

  it("a trusted manufacturer image on a never-fetched host is not a photo (owner, 3 Dec)", () => {
    const blocked = { ...policy, blockedImageHosts: new Set(["example.com"]) };
    const [m] = run({ research: [research()], policy: blocked });
    expect(m!.indexed).toBe(false);
    expect(m!.metadata).toMatchObject({ needs_photo: true, seo_noindex: true });
    expect(m!.flags).toEqual(
      expect.arrayContaining(["manufacturer_image_host_blocked", "missing_photo"]),
    );
    // On a host we may fetch from it is a source to download, still not a photo (issue 75).
    const [ok] = run({ research: [research()] });
    expect(ok!.flags).toContain("photo_source_known");
    expect(ok!.flags).not.toContain("missing_photo");
  });

  it("discontinued by the maker stays published, flagged for the post-count rule", () => {
    const [m] = run({ research: [research({ discontinued: true })] });
    expect(m).toMatchObject({ status: "published", published: true });
    expect(m!.metadata.manufacturer_discontinued).toBe(true);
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

describe("warranty (lead, 3 Dec)", () => {
  it("accepts the usual month periods and 365/730 days; anything else is unclear", () => {
    expect(warrantyMonths(null)).toEqual({ months: null, unclear: false });
    for (const m of [6, 12, 18, 24, 36, 48, 60])
      expect(warrantyMonths(m)).toEqual({ months: m, unclear: false });
    expect(warrantyMonths(365)).toEqual({ months: 12, unclear: false });
    expect(warrantyMonths(730)).toEqual({ months: 24, unclear: false });
    // Day-style values must never go live as months.
    for (const odd of [7, 15, 30, 0, -1, 1, 3, 90, 400, 1095, 1.5])
      expect(warrantyMonths(odd)).toEqual({ months: null, unclear: true });
  });

  it("the merged product carries months and flags unclear values", () => {
    const [days, odd] = run({
      products: [snap({ id: 1, warranty: "365" }), snap({ id: 2, code: "DH-X2", warranty: "90" })],
    });
    expect(days!.warranty).toBe(12);
    expect(odd!.warranty).toBeNull();
    expect(odd!.flags).toContain("warranty_unclear");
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
    expect(values).toEqual({
      signal: "hd_analog",
      channels: 8,
      audio: true,
      lens: "2.8 mm",
      power: "12v/poe",
    });
    const lenses: [string, string][] = [
      ["4.0 mm", "4 mm"],
      ["2.8-12.0 mm", "2.8-12 mm"],
      ["10.05 mm", "10.05 mm"],
    ];
    for (const [raw, lens] of lenses) {
      expect(parseAttributes({ lens: raw }).values.lens).toBe(lens);
    }
    expect(flags).toEqual(["attribute_unparsed:resolution_mp", "attributes_need_check"]);
  });

  it("power: several inputs become one value, whatever the order, case or separator", () => {
    const power = (raw: string) => parseAttributes({ power: raw });
    for (const raw of [
      "PoE/12V",
      "12V/PoE",
      "poe + 12v",
      "12V, PoE",
      " PoE / 12V DC ",
      "PoE/12V/poe",
    ])
      expect(power(raw)).toEqual({ values: { power: "12v/poe" }, flags: [] });
    expect(power("PoE").values).toEqual({ power: "poe" });
    expect(power("Battery/Solar").values).toEqual({ power: "solar/battery" });
    expect(power("USB 5V").values).toEqual({ power: "usb_5v" });
  });

  it("power: an unknown input is named, and the whole value stays empty", () => {
    expect(parseAttributes({ power: "PoE/24V" })).toEqual({
      values: {},
      flags: ["attribute_unparsed:power", "power_unknown:24v"],
    });
  });
});

describe("a photo is a file we hold, not a link (issue 75)", () => {
  const known = { products: [snap({ erp_category: "NVR" })], research: [research()] };

  it("a checked manufacturer image that was never downloaded: needs photo, noindex, source known", () => {
    const [m] = run(known);
    expect(m).toMatchObject({
      published: true,
      indexed: false,
      metadata: { needs_photo: true, seo_noindex: true },
    });
    expect(m!.flags).toContain("photo_source_known");
    expect(m!.flags).not.toContain("missing_photo");
  });

  it("once the file is there it is a photo, and the source flag goes", () => {
    const [m] = run({ ...known, photos: [{ dir: "p", files: ["1.jpg"] }] });
    expect(m).toMatchObject({ indexed: true, metadata: {} });
    expect(m!.flags).not.toContain("photo_source_known");
  });

  it("no source at all, or only an unchecked one, is not a known source", () => {
    const [none] = run({ products: known.products });
    const [low] = run({ ...known, research: [research({ confidence: "low" })] });
    expect(none!.flags).toContain("missing_photo");
    expect(low!.flags).toContain("photo_unverified");
    for (const m of [none!, low!]) expect(m.flags).not.toContain("photo_source_known");
  });

  it("publishRequiresPhoto: a link alone does not publish", () => {
    const [m] = run({ ...known, policy: { ...policy, publishRequiresPhoto: true } });
    expect(m).toMatchObject({ status: "draft", draft_reasons: ["missing_photo"] });
  });

  it("the report counts the known sources apart and names unknown power inputs", () => {
    const s = buildSnapshot([erpRow(), erpRow({ id: 2, code: "DH-X2", erp_category: "NVR" })], {
      database: "erp",
      placeholder,
      rawRows: null,
      now: new Date("2026-12-03T00:00:00Z"),
    });
    const merged = mergeCatalogue({
      products: s.products,
      research: [research()],
      attributes: [{ id: "2", power: "PoE/24V" }],
      brands,
      categories,
      photos: [],
      policy,
    });
    const md = renderReport(s, merged, categories, []);
    expect(md).toContain("| Noindex: no photo | 2 |");
    expect(md).toContain("| … a checked manufacturer image is known, not downloaded yet | 1 |");
    expect(md).toContain("`24v` (ERP ids 2)");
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
      policy,
    });
    const folders = [{ dir: "data/x/web", found: false, files: 0 }];
    const md = renderReport(s, merged, categories, folders);
    expect(md).toContain("`data/x/web` (not found)");
    expect(md).toContain("**Published at launch: 1**");
    for (const secret of ["98765", "87654", "4321", "2026-12-03"]) expect(md).not.toContain(secret);
    expect(md).toContain("| Active ERP products (excluding service items) | 1 |");
    expect(renderReport(s, merged, categories, folders)).toBe(md);
  });
});

describe("ERP names in the shop's pattern (issue 765)", () => {
  const typed = { ...policy, nameTypes: { "cctv-camera": "Camera" } };

  it("a bare model code gets the brand first and its category's type", () => {
    const [m] = run({
      products: [snap({ model_name: "DH-HAC-HDW1200RP", code: "DH-HAC-HDW1200RP" })],
      policy: typed,
    });
    expect(m).toMatchObject({
      name: "Dahua DH-HAC-HDW1200RP Camera",
      erp_name: "DH-HAC-HDW1200RP",
    });
  });

  it("a name that already says what it is gets no type; research names are not touched", () => {
    const [plain] = run({ policy: typed });
    expect(plain!.name).toBe("Dahua DH-IPC-HFW1230S 2MP Bullet");
    const [researched] = run({ research: [research()], policy: typed });
    expect(researched!.name).toBe(research().name);
  });
});
