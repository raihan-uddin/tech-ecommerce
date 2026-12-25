import { DOOR_RELAY, SECURITY_ATTRIBUTE_VALUES } from "@technova/clients/builder-security";
import { describe, expect, it } from "vitest";
import { AttributeFixError, loadAttributeFixes } from "../src/attribute-fixes.ts";
import { parseCsv } from "../src/csv.ts";
import {
  BOOLEAN_FIX_ATTRS,
  mergeCatalogue,
  NUMBER_ATTRS,
  parseAttributes,
  TEXT_ATTR_FORMATS,
  type MergeInputs,
} from "../src/merge.ts";
import { brands, categories, policy, snap } from "./fixtures.ts";

const load = (csv: string, ids = [1, 2]) =>
  loadAttributeFixes(parseCsv(`erp_id,attribute,value,source\n${csv}`), NUMBER_ATTRS, new Set(ids));
/** As the CLI loads them: text and yes/no attributes too. */
const loadAll = (csv: string) =>
  loadAttributeFixes(
    parseCsv(`erp_id,attribute,value,source\n${csv}`),
    NUMBER_ATTRS,
    new Set([1, 2]),
    TEXT_ATTR_FORMATS,
    BOOLEAN_FIX_ATTRS,
  );

const run = (over: Partial<MergeInputs> = {}) =>
  mergeCatalogue({
    products: [snap({ code: "SW-8P", model_name: "8 PORT POE SWITCH", erp_category: "NVR" })],
    research: [],
    attributes: [],
    brands,
    categories,
    photos: [],
    policy,
    ...over,
  });

describe("loadAttributeFixes", () => {
  it("collects several attributes per ERP id; an empty value removes", () => {
    const fixes = load("1,poe_ports,8,ERP name\n1,poe_budget_w,,per-port limit\n2,poe_ports,4,x");
    expect(fixes.get(1)).toEqual({ poe_ports: 8, poe_budget_w: null });
    expect(fixes.get(2)).toEqual({ poe_ports: 4 });
  });

  it("a text attribute takes a value in its filter format", () => {
    const fixes = loadAttributeFixes(
      parseCsv(
        "erp_id,attribute,value,source\n1,lens,2.8 mm,maker page\n1,ip_rating,IP67,maker page\n2,signal,hd_analog,category\n2,indoor_outdoor,outdoor,IP67\n2,storage_tb,0.128,product name\n3,hdd_surveillance,true,maker page",
      ),
      NUMBER_ATTRS,
      new Set([1, 2, 3]),
      TEXT_ATTR_FORMATS,
      BOOLEAN_FIX_ATTRS,
    );
    expect(fixes.get(1)).toEqual({ lens: "2.8 mm", ip_rating: "IP67" });
    expect(fixes.get(2)).toEqual({
      signal: "hd_analog",
      indoor_outdoor: "outdoor",
      storage_tb: 0.128,
    });
    expect(fixes.get(3)).toEqual({ hdd_surveillance: true });
  });

  it("takes every door access value of the Security builder, and no other (issue 606)", () => {
    for (const [key, values] of Object.entries(SECURITY_ATTRIBUTE_VALUES)) {
      for (const v of values)
        expect(loadAll(`1,${key},${v},datasheet`).get(1)).toEqual({ [key]: v });
      expect(() => loadAll(`1,${key},other,datasheet`)).toThrow(/is not a valid/);
    }
    expect(loadAll("1,terminal_functions,access/attendance,datasheet").get(1)).toEqual({
      terminal_functions: "access/attendance",
    });
    expect(loadAll(`1,${DOOR_RELAY},true,datasheet`).get(1)).toEqual({ [DOOR_RELAY]: true });
  });

  it.each(["1,hdd_surveillance,yes,x", "1,hdd_surveillance,True,x", "1,hdd_surveillance,1,x"])(
    "rejects a yes/no value that is not true or false: %s",
    (csv) => {
      expect(() =>
        loadAttributeFixes(
          parseCsv(`erp_id,attribute,value,source\n${csv}`),
          NUMBER_ATTRS,
          new Set([1]),
          TEXT_ATTR_FORMATS,
          BOOLEAN_FIX_ATTRS,
        ),
      ).toThrow(/is not true or false/);
    },
  );

  it.each([
    "1,lens,4.0 mm,x",
    "1,lens,4mm,x",
    "1,ip_rating,ip67,x",
    "1,ip_rating,Weatherproof,x",
    "1,signal,analog,x",
    "1,signal,IP,x",
    "1,indoor_outdoor,weatherproof,x",
    "1,indoor_outdoor,Outdoor,x",
  ])("rejects a text value outside the filter format: %s", (csv) => {
    expect(() =>
      loadAttributeFixes(
        parseCsv(`erp_id,attribute,value,source\n${csv}`),
        NUMBER_ATTRS,
        new Set([1]),
        TEXT_ATTR_FORMATS,
      ),
    ).toThrow(/is not a valid/);
  });

  it.each([
    ["9,poe_ports,8,stale", /not in the ERP extract/],
    ["1,lens,4 mm,not a number attribute", /not a number attribute/],
    ["1,sell_price,10,no prices", /not a number attribute/],
    ["1,poe_ports,eight,bad", /not a number/],
    ["1,poe_ports,8,", /source is required/],
    ["1,poe_ports,8,a\n1,poe_ports,4,b", /given twice/],
    ["1,storage_tb,1 TB,wrong unit", /"1 TB" is not a number/],
    ["1,poe_budget_w,60W,wrong unit", /"60W" is not a number/],
    ["1,channels,4ch,wrong unit", /"4ch" is not a number/],
    ["1,resolution_mp,2MP,wrong unit", /"2MP" is not a number/],
  ])("rejects %s", (csv, message) => {
    expect(() => load(csv)).toThrow(AttributeFixError);
    expect(() => load(csv)).toThrow(message);
  });

  it("rejects unknown builder attribute formats with readable reasons (#548)", () => {
    const cases: Array<[string, RegExp]> = [
      ["1,signal,wifi,maker page", /"wifi" is not a valid signal/],
      ["1,indoor_outdoor,semi-outdoor,maker page", /"semi-outdoor" is not a valid indoor_outdoor/],
      ["1,ip_rating,IP67K,maker page", /"IP67K" is not a valid ip_rating/],
      ["1,lens,2.8cm,maker page", /"2\.8cm" is not a valid lens/],
    ];
    for (const [csv, reason] of cases) {
      expect(() =>
        loadAttributeFixes(
          parseCsv(`erp_id,attribute,value,source\n${csv}`),
          NUMBER_ATTRS,
          new Set([1]),
          TEXT_ATTR_FORMATS,
        ),
      ).toThrow(reason);
    }
  });
});

describe("parseAttributes invalid builder values (#548)", () => {
  it("flags wrong units and unknown formats instead of silently storing them", () => {
    const { values, flags } = parseAttributes({
      signal: "wifi",
      channels: "4ch",
      storage_tb: "1 TB",
      poe_budget_w: "60W",
      audio: "maybe",
      power: "24v",
    });
    expect(values).toEqual({});
    expect(flags).toEqual(
      expect.arrayContaining([
        "attribute_unparsed:signal",
        "attribute_unparsed:channels",
        "attribute_unparsed:storage_tb",
        "attribute_unparsed:poe_budget_w",
        "attribute_unparsed:audio",
        "attribute_unparsed:power",
      ]),
    );
  });
});

describe("switch uplinks (issue 1518)", () => {
  it("a fix sets uplink ports and a known uplink speed", () => {
    const fixes = load("1,uplink_ports,2,maker page\n1,uplink_speed_mbps,1000,maker page");
    expect(fixes.get(1)).toEqual({ uplink_ports: 2, uplink_speed_mbps: 1000 });
  });

  it.each(["1,uplink_speed_mbps,1200,x", "1,uplink_speed_mbps,1G,x", "1,uplink_ports,1.5,x"])(
    "refuses %s",
    (row) => {
      expect(() => load(row)).toThrow(AttributeFixError);
    },
  );

  it("the sheet: a speed outside 100/1000/2500/10000 is flagged, not stored", () => {
    const { values, flags } = parseAttributes({ uplink_ports: "2", uplink_speed_mbps: "1200" });
    expect(values).toEqual({ uplink_ports: 2 });
    expect(flags).toContain("attribute_unparsed:uplink_speed_mbps");
  });
});

describe("attribute rules in the merge", () => {
  const sheet = [{ id: "1", resolution_mp: "49", poe_budget_w: "30", channels: "8" }];

  it("a fix sets a missing value, replaces a wrong one and removes one", () => {
    const [m] = run({
      attributes: sheet,
      attributeFixes: load("1,poe_ports,8,ERP name\n1,poe_budget_w,120,research\n1,channels,,x"),
    });
    expect(m!.attributes).toEqual({ resolution_mp: 49, poe_ports: 8, poe_budget_w: 120 });
    expect(m!.flags).toEqual(
      expect.arrayContaining([
        "attribute_fixed:poe_ports",
        "attribute_fixed:poe_budget_w",
        "attribute_fixed:channels",
      ]),
    );
  });

  it("a fix applies to a product that has no sheet row", () => {
    const [m] = run({ attributeFixes: load("1,poe_ports,8,ERP name") });
    expect(m!.attributes).toEqual({ poe_ports: 8 });
  });

  it("drops attributes that are not for the category, on the category and below it", () => {
    for (const handle of ["nvr", "recorder"]) {
      const [m] = run({
        attributes: sheet,
        policy: { ...policy, attributesNotFor: { [handle]: ["resolution_mp", "lens"] } },
      });
      expect(m!.category.path).toBe("recorder/nvr");
      expect(m!.attributes).toEqual({ poe_budget_w: 30, channels: 8 });
      expect(m!.flags).toContain("attribute_not_for_category:resolution_mp");
      expect(m!.flags).not.toContain("attribute_not_for_category:lens");
    }
  });

  it("sets what the category implies (on the category and below); a fix still wins (#1350)", () => {
    const byCategory = { nvr: { connection: "wifi" } };
    const [m] = run({ attributes: sheet, policy: { ...policy, attributesByCategory: byCategory } });
    expect(m!.attributes.connection).toBe("wifi");
    expect(m!.flags).toContain("attribute_from_category:connection");
    const [fixed] = run({
      attributes: sheet,
      attributeFixes: loadAll("1,connection,4g,maker page"),
      policy: { ...policy, attributesByCategory: byCategory },
    });
    expect(fixed!.attributes.connection).toBe("4g");
    const [other] = run({
      attributes: sheet,
      policy: { ...policy, attributesByCategory: { "cctv-camera": { connection: "wifi" } } },
    });
    expect(other!.attributes.connection).toBeUndefined();
  });

  it("a fix may set the connection only to poe, wifi or 4g", () => {
    expect(() => loadAll("1,connection,lte,x")).toThrow();
    // Power: one or more known inputs joined by "/".
    expect(loadAll("1,power,solar/battery,maker page").get(1)).toEqual({ power: "solar/battery" });
    expect(loadAll("1,power,12v,maker page").get(1)).toEqual({ power: "12v" });
    for (const bad of ["Solar", "solar/", "wind", "solar battery"])
      expect(() => loadAll(`1,power,${bad},x`)).toThrow();
    expect(loadAll("1,connection,wifi,x").get(1)).toEqual({ connection: "wifi" });
  });

  it("keeps the attribute in other categories", () => {
    const [m] = run({
      attributes: sheet,
      policy: { ...policy, attributesNotFor: { "cctv-camera": ["resolution_mp"] } },
    });
    expect(m!.attributes.resolution_mp).toBe(49);
  });
});
