import { describe, expect, it } from "vitest";
import { copyFromReview, CopyError, layerCopyRows, loadOwnCopy, toCopyCsv } from "../src/copy.ts";
import { parseCsv } from "../src/csv.ts";
import { mergeCatalogue, type MergeInputs } from "../src/merge.ts";
import { brands, categories, policy, research, snap } from "./fixtures.ts";

const HEADER = "erp_id,name,short_description,key_specs,features,approved";
const load = (csv: string, ids = [1, 2]) =>
  loadOwnCopy(parseCsv(`${HEADER}\n${csv}`), new Set(ids));

const run = (over: Partial<MergeInputs> = {}) =>
  mergeCatalogue({
    products: [snap({ erp_category: "NVR" })],
    research: [],
    attributes: [],
    brands,
    categories,
    photos: [{ dir: "p", files: ["1.jpg"] }],
    policy,
    ...over,
  });

describe("loadOwnCopy", () => {
  it("reads name, text, key specs and features", () => {
    const copy = load(
      '1,Own Camera 2MP,"Our words, with a comma.","Lens: 2.8 mm; IR range: 30 m","Night vision; Outdoor",2026-12-12',
    );
    expect(copy.get(1)).toEqual({
      name: "Own Camera 2MP",
      short_description: "Our words, with a comma.",
      key_specs: { Lens: "2.8 mm", "IR range": "30 m" },
      features: ["Night vision", "Outdoor"],
    });
  });

  it("an empty name keeps the catalogue's name; empty specs and features are allowed", () => {
    expect(load("2,,Text.,,,2026-12-12").get(2)).toEqual({
      short_description: "Text.",
      key_specs: {},
      features: [],
    });
  });

  it.each([
    ["9,,Text.,,,2026-12-12", /not in the ERP extract/],
    ["1,,Text.,,,2026-12-12\n1,,Again.,,,2026-12-12", /given twice/],
    ["1,,,,,2026-12-12", /short_description is empty/],
    ["1,,Text.,,,", /approval date/],
    ["1,,Text.,,,12/12/2026", /approval date/],
    ["1,,Text.,Lens,,2026-12-12", /not "Label: value"/],
    ["1,,Text.,Lens: 2 mm; Lens: 4 mm,,2026-12-12", /given twice/],
    [`1,${"x".repeat(121)},Text.,,,2026-12-12`, /longer than 120/],
  ])("rejects %s", (csv, message) => {
    expect(() => load(csv)).toThrow(CopyError);
    expect(() => load(csv)).toThrow(message);
  });

  it("rejects a file without the required columns", () => {
    expect(() => loadOwnCopy(parseCsv("erp_id,short_description\n1,Text."), new Set([1]))).toThrow(
      /missing column\(s\) name, key_specs, features, approved/,
    );
  });
});

describe("merge with ownCopy (owner, 12 Dec 2026)", () => {
  const own = { ...policy, ownCopy: true, copyApproved: true };
  const copy = load('1,Own NVR 8CH,Our own text.,"Channels: 8","Remote view",2026-12-12');

  it("a product with approved copy gets its name and text and is indexed", () => {
    const [m] = run({ policy: own, research: [research()], ownCopy: copy });
    expect(m).toMatchObject({
      name: "Own NVR 8CH",
      own_copy: true,
      indexed: true,
      content: {
        short_description: "Our own text.",
        key_specs: { Channels: "8" },
        features: ["Remote view"],
      },
      seo: { title: "Own NVR 8CH", description: "Our own text." },
    });
    expect(m!.metadata.seo_noindex).toBeUndefined();
    expect(m!.flags).toContain("own_copy");
  });

  it("without approved copy: published but noindex, even with trusted research and copyApproved", () => {
    const [m] = run({ policy: own, research: [research()] });
    expect(m).toMatchObject({ published: true, indexed: false, metadata: { seo_noindex: true } });
    expect(m).not.toHaveProperty("own_copy");
    expect(m!.content!.short_description).toBe(research().short_description);
  });

  it("approved copy without a photo is still noindex", () => {
    const [m] = run({
      policy: own,
      research: [research({ image_url: null })],
      ownCopy: copy,
      photos: [],
    });
    expect(m!.metadata).toMatchObject({ needs_photo: true, seo_noindex: true });
  });

  it("the shared catalogue's rule is unchanged without ownCopy", () => {
    const [m] = run({ research: [research()] });
    expect(m).toMatchObject({ indexed: true });
    expect(m).not.toHaveProperty("own_copy");
  });
});

describe("copyFromReview", () => {
  const sheet =
    parseCsv(`rank,sku,product name,sold,short description,key specs,features,research source,OK? (yes / fix),corrections
1,TME-0080,Box Adapter,3000,"Power adapter, boxed.",Output: 12V,Boxed; Steel,,yes,
2,TME-0081,Balun,10,Text.,,,,fix,wrong colour
3,DH-IPC-1,Camera,5,Cam text.,,,,YES,
4,TME-0999,Gone,1,Text.,,,,yes,
5,TME-0082,Not yet,1,Text.,,,,,`);
  const bySku = new Map([
    ["ARX-0080", 80],
    ["ARX-0081", 81],
    ["DH-IPC-1", 7],
  ]);
  const map = (sku: string) => sku.replace(/^TME-/, "ARX-");

  it("takes yes rows, lists fix rows and unknown SKUs, skips unmarked rows", () => {
    const { rows, fix, unknown } = copyFromReview(sheet, bySku, map, "2026-12-12");
    expect(rows.map((r) => r.erp_id)).toEqual(["80", "7"]);
    expect(rows[0]).toEqual({
      erp_id: "80",
      name: "Box Adapter",
      short_description: "Power adapter, boxed.",
      key_specs: "Output: 12V",
      features: "Boxed; Steel",
      approved: "2026-12-12",
    });
    expect(fix).toEqual(["TME-0081"]);
    expect(unknown).toEqual(["TME-0999"]);
  });

  it("writes a file the import reads back the same; a newer approval wins", () => {
    const first = copyFromReview(sheet, bySku, map, "2026-12-12").rows;
    const newer = {
      ...first[0]!,
      short_description: 'Fixed "quoted" text.',
      approved: "2026-12-13",
    };
    const csv = toCopyCsv(layerCopyRows(first, [newer]));
    const back = loadOwnCopy(parseCsv(csv), new Set([7, 80]));
    expect(back.get(80)).toMatchObject({
      short_description: 'Fixed "quoted" text.',
      key_specs: { Output: "12V" },
    });
    expect([...back.keys()]).toEqual([7, 80]);
  });
});

describe("loadOwnCopy internal wording (#112)", () => {
  it("refuses our working notes in shopper text", () => {
    expect(() =>
      load(
        '1,,"A 4TB drive, line not stated in the ERP record.","Capacity: 4 TB",Surveillance,2026-12-12',
      ),
    ).toThrow(/internal wording/);
    expect(() =>
      load('1,,"Fine text.","Length: 5 m (per ERP name)",Surveillance,2026-12-12'),
    ).toThrow(/key_specs has internal wording/);
  });

  it("allows customer-facing 'confirm' wording", () => {
    expect(() =>
      load(
        '1,,"Ask our team to confirm the lens before ordering.","Lens: 2.8 mm",Outdoor,2026-12-12',
      ),
    ).not.toThrow();
  });
});
