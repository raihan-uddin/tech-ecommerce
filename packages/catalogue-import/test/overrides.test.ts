import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/csv.ts";
import { mergeCatalogue, type MergeInputs } from "../src/merge.ts";
import { layerOverrides, loadOverrides, OverrideError } from "../src/overrides.ts";
import { brands, categories, policy, research, snap } from "./fixtures.ts";

const load = (csv: string, ids = [1, 2]) =>
  loadOverrides(parseCsv(`erp_id,field,value,reason\n${csv}`), categories, new Set(ids));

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

describe("loadOverrides", () => {
  it("collects several fields per ERP id", () => {
    const o = load("1,category,nvr,wrong ERP bucket\n1,discontinued,yes,end of life");
    expect(o.get(1)).toEqual({ category: "nvr", discontinued: true });
  });

  it.each([
    ["9,exclude,yes,stale", /not in the ERP extract/],
    ["1,price,10,no prices", /unknown field/],
    ["1,category,recorder,top level", /not a leaf/],
    ["1,category,nope,unknown", /not a leaf/],
    ["1,exclude,no,bad value", /takes "yes"/],
    ["1,model_number,,empty", /empty/],
    ["1,name,,empty", /name is empty/],
    [`1,name,${"x".repeat(121)},too long`, /longer than 120/],
    ["1,exclude,yes,", /reason is required/],
    ["1,exclude,yes,a\n1,exclude,yes,b", /given twice/],
  ])("rejects %s", (csv, message) => {
    expect(() => load(csv)).toThrow(OverrideError);
    expect(() => load(csv)).toThrow(message);
  });
});

describe("a client selling another client's catalogue (issue 113)", () => {
  const products = [
    snap({ id: 1 }),
    snap({ id: 2, code: "DH-X2", erp_category: "NVR" }),
    snap({ id: 3, code: "DH-X3", erp_category: "NVR" }),
  ];
  const shared = load("1,exclude,yes,service line\n2,category,nvr,wrong bucket", [1, 2, 3]);

  it("names the file in the error", () => {
    const rows = parseCsv("erp_id,field,value,reason\n9,exclude,yes,stale");
    expect(() =>
      loadOverrides(rows, categories, new Set([1]), "clients/demo/import/overrides.csv"),
    ).toThrow(/clients\/demo\/import\/overrides\.csv line 2/);
  });

  it("the client's own file wins field by field; the shared fields are kept", () => {
    const own = load(
      "2,category,ip-camera,sold as a camera here\n2,discontinued,yes,end of life",
      [2],
    );
    expect(layerOverrides([shared, own])).toEqual(
      new Map([
        [1, { exclude: true }],
        [2, { category: "ip-camera", discontinued: true }],
      ]),
    );
    expect(shared.get(2)).toEqual({ category: "nvr" });
  });

  it("with no file of its own the client gets the same catalogue", () => {
    expect(run({ products, overrides: layerOverrides([shared]) })).toEqual(
      run({ products, overrides: shared }),
    );
  });

  it("its own excludes are the only difference in the product set", () => {
    const own = load("3,exclude,yes,not sold by this client", [3]);
    const theirs = run({ products, overrides: shared });
    const ours = run({ products, overrides: layerOverrides([shared, own]) });
    const onSale = (merged: typeof ours) =>
      merged.filter((m) => m.status !== "excluded").map((m) => m.erp_id);
    expect(onSale(theirs)).toEqual([2, 3]);
    expect(onSale(ours)).toEqual([2]);
    // Everything else about the shared products is untouched.
    expect(ours.filter((m) => m.erp_id !== 3)).toEqual(theirs.filter((m) => m.erp_id !== 3));
  });
});

describe("overrides in the merge", () => {
  it("exclude keeps a product off the store; discontinued only flags it", () => {
    const [excluded, discontinued] = run({
      products: [snap({ id: 1 }), snap({ id: 2, code: "DH-X2", erp_category: "NVR" })],
      overrides: load("1,exclude,yes,placeholder\n2,discontinued,yes,end of life"),
    });
    expect(excluded).toMatchObject({ status: "excluded", published: false });
    expect(excluded!.flags).toContain("override_exclude");
    expect(discontinued).toMatchObject({ status: "published", published: true });
    expect(discontinued!.metadata.manufacturer_discontinued).toBe(true);
  });

  it("call_for_price sells a priced item as call for price (issue 840)", () => {
    const [m] = run({
      products: [snap({ id: 2, code: "DH-X2", erp_category: "NVR" })],
      overrides: load("2,call_for_price,yes,per-metre price on a whole item"),
    });
    expect(m).toMatchObject({ status: "call_for_price", published: true, call_for_price: true });
    expect(m!.flags).toContain("override_call_for_price");
    expect(() => load("1,call_for_price,no,bad")).toThrow(/takes "yes"/);
  });

  it("no_photo ignores a local file and the research image, so a re-import cannot bring it back", () => {
    const [m] = run({
      products: [snap({ id: 2, code: "DH-X2", erp_category: "NVR" })],
      photos: [{ dir: "p", files: ["2.png"] }],
      overrides: load("2,no_photo,yes,photo shows a model the shop has not confirmed"),
    });
    expect(m!.photo).toMatchObject({ local: null, manufacturer_url: null });
    expect(m!.metadata.needs_photo).toBe(true);
    expect(m!.flags).toContain("override_no_photo");
    expect(() => load("2,no_photo,no,bad")).toThrow(/takes "yes"/);
  });

  it("name replaces the ERP name (issue 840)", () => {
    const [m] = run({
      products: [snap({ id: 2, code: "DH-X2", erp_category: "NVR" })],
      overrides: load('2,name,"BRB 23/76 2-Core Flexible Power Cable",ERP name is a code'),
    });
    expect(m!.name).toBe("BRB 23/76 2-Core Flexible Power Cable");
    // A brand + model handle does not change with the name.
    expect(m!.handle).toBe("dahua-dh-x2");
    expect(m!.flags).toContain("override_name");
  });

  it("the category override wins over trusted research and ERP rules", () => {
    const [m] = run({
      research: [research({ category: "IP Camera" })],
      overrides: load("1,category,nvr,it is an NVR"),
    });
    expect(m!.category).toMatchObject({ handle: "nvr", path: "recorder/nvr", source: "override" });
    expect(m!.conflicts.filter((c) => c.field === "category")).toEqual([]);
  });

  it("the model override sets model number, name and handle; the SKU keeps the ERP code", () => {
    const [m] = run({
      products: [snap({ code: "DS-2CE16DOT-ITF", model_name: "HIKVISION DS-2CE16DOT-ITF CAMERA" })],
      overrides: load("1,model_number,DS-2CE16D0T-ITF,O for zero"),
    });
    expect(m).toMatchObject({
      sku: "DS-2CE16DOT-ITF",
      model_number: "DS-2CE16D0T-ITF",
      mpn: "DS-2CE16D0T-ITF",
      name: "Hikvision DS-2CE16D0T-ITF Camera",
      handle: "hikvision-ds-2ce16d0t-itf",
    });
    expect(m!.code_typo).toEqual({ erp: "DS-2CE16DOT-ITF", suggested: "DS-2CE16D0T-ITF" });
  });

  it("the model override beats research; a disagreement stays a conflict, an agreement clears it", () => {
    const [m] = run({
      products: [snap({ code: "DS-2CE76DOT-ITMF" })],
      research: [research({ model_number: "DS-2CE76D0T-EXIPF", confidence: "low" })],
      overrides: load("1,model_number,DS-2CE76D0T-ITMF,owner"),
    });
    expect(m!.model_number).toBe("DS-2CE76D0T-ITMF");
    expect(m!.conflicts.map((c) => c.field)).toEqual(["model_number"]);
    const [resolved] = run({
      products: [snap({ code: "DS-2CE76DOT" })],
      research: [research({ model_number: "DS-2CE76D0T-EXLPF" })],
      overrides: load("1,model_number,DS-2CE76D0T-EXLPF,owner"),
    });
    expect(resolved!.model_number).toBe("DS-2CE76D0T-EXLPF");
    expect(resolved!.conflicts.filter((c) => c.field === "model_number")).toEqual([]);
  });

  it("no overrides changes nothing", () => {
    expect(run({ overrides: new Map() })).toEqual(run());
  });
});
