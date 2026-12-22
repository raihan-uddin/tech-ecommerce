import type { AttributeDef } from "../../modules/attribute/typed-value";
import { parseCsv } from "../redirects-import";
import { cellValue, mergeValues, readHeader, readRows, sameValues } from "../spec-import";

const ATTRS = new Map<string, AttributeDef>([
  ["resolution_mp", { key: "resolution_mp", type: "number" }],
  ["audio", { key: "audio", type: "boolean" }],
  ["lens", { key: "lens", type: "text" }],
  ["form", { key: "form", type: "enum", options: [{ value: "bullet" }, { value: "dome" }] }],
  ["power", { key: "power", type: "enum_multi", options: [{ value: "PoE" }, { value: "12V" }] }],
]);

const csv = (text: string) => parseCsv(text);

describe("spec import: header (issue 1080)", () => {
  it("handle or sku first, then known attribute keys", () => {
    expect(readHeader(csv("handle,resolution_mp,audio")[0], ATTRS)).toEqual({
      by: "handle",
      keys: ["resolution_mp", "audio"],
    });
    expect(readHeader(csv("SKU, lens")[0], ATTRS)).toEqual({ by: "sku", keys: ["lens"] });
  });

  it("refuses the file for a wrong first column, unknown, blank or repeated keys", () => {
    expect(() => readHeader(csv("id,lens")[0], ATTRS)).toThrow(/handle.*sku/);
    expect(() => readHeader(csv("handle")[0], ATTRS)).toThrow(/at least one attribute/);
    expect(() => readHeader(csv("handle,lens,zoom,fps")[0], ATTRS)).toThrow(
      /Unknown attribute: zoom, fps/,
    );
    expect(() => readHeader(csv("handle,lens,,audio")[0], ATTRS)).toThrow(/Column 3/);
    expect(() => readHeader(csv("handle,lens,lens")[0], ATTRS)).toThrow(/appears twice/);
    expect(() => readHeader(undefined, ATTRS)).toThrow(/empty/);
  });
});

describe("spec import: cells", () => {
  it("empty leaves the value, - clears it", () => {
    expect(cellValue(ATTRS.get("lens")!, "  ")).toBeUndefined();
    expect(cellValue(ATTRS.get("lens")!, " - ")).toBeNull();
  });

  it("lists split on |, booleans read yes/no, numbers drop thousands commas", () => {
    expect(cellValue(ATTRS.get("power")!, "PoE | 12V")).toEqual(["PoE", "12V"]);
    expect(cellValue(ATTRS.get("audio")!, "Yes")).toBe(true);
    expect(cellValue(ATTRS.get("audio")!, "0")).toBe(false);
    expect(cellValue(ATTRS.get("audio")!, "maybe")).toBe("maybe");
    expect(cellValue(ATTRS.get("resolution_mp")!, "1,200")).toBe("1200");
  });
});

describe("spec import: rows", () => {
  const read = (text: string) => {
    const rows = csv(text);
    const { keys } = readHeader(rows[0], ATTRS);
    return readRows(rows.slice(1), keys, ATTRS);
  };

  it("a good row keeps only the cells that say something", () => {
    expect(read("handle,resolution_mp,audio,form\ncam-a,4,yes,\n").rows).toEqual([
      { line: 2, ref: "cam-a", values: { resolution_mp: "4", audio: true } },
    ]);
  });

  it("switch uplinks (issue 1518): a value outside the builder rule refuses the row", () => {
    const UP = new Map<string, AttributeDef>([
      ["uplink_ports", { key: "uplink_ports", type: "number" }],
      ["uplink_speed_mbps", { key: "uplink_speed_mbps", type: "number" }],
    ]);
    const rows = csv(
      "sku,uplink_ports,uplink_speed_mbps\nsw-a,2,1000\nsw-b,2,1200\nsw-c,1.5,100\n",
    );
    const { keys } = readHeader(rows[0], UP);
    const out = readRows(rows.slice(1), keys, UP);
    expect(out.rows).toEqual([
      { line: 2, ref: "sw-a", values: { uplink_ports: "2", uplink_speed_mbps: "1000" } },
    ]);
    expect(out.errors).toEqual([
      {
        line: 3,
        ref: "sw-b",
        error: "uplink_speed_mbps must be 100, 1000, 2500 or 10000; got 1200",
      },
      { line: 4, ref: "sw-c", error: "uplink_ports must be a whole number from 0 to 8; got 1.5" },
    ]);
  });

  it("a wrong value refuses the row with its line and the reason; other rows go on", () => {
    const { rows, errors } = read(
      "handle,form,power,resolution_mp\ncam-a,turret,,\ncam-b,dome,PoE|12V,\ncam-c,,,4MP\n,dome,,\n",
    );
    expect(rows).toEqual([
      { line: 3, ref: "cam-b", values: { form: "dome", power: ["PoE", "12V"] } },
    ]);
    expect(errors.map((e) => [e.line, e.ref])).toEqual([
      [2, "cam-a"],
      [4, "cam-c"],
      [5, ""],
    ]);
    expect(errors[0]!.error).toMatch(/turret.*bullet, dome/);
    expect(errors[1]!.error).toMatch(/must be a number/);
    expect(errors[2]!.error).toMatch(/first cell is empty/);
  });

  it("more cells than columns is an error; a row of empty cells changes nothing", () => {
    const { rows, errors } = read("handle,lens\ncam-a,2.8 mm,extra\ncam-b,\n");
    expect(errors).toEqual([{ line: 2, ref: "cam-a", error: "More cells than columns" }]);
    expect(rows).toEqual([]);
  });

  it("a clear is never checked against the type", () => {
    expect(read("handle,form\ncam-a,-\n").rows).toEqual([
      { line: 2, ref: "cam-a", values: { form: null } },
    ]);
  });
});

describe("spec import: merging with the current values", () => {
  it("keeps values the file does not mention, replaces the rest, drops clears", () => {
    expect(
      mergeValues({ lens: "2.8 mm", audio: true, form: "dome" }, { form: "bullet", audio: null }),
    ).toEqual({ lens: "2.8 mm", form: "bullet" });
  });

  it("the same values in another form count as unchanged", () => {
    expect(
      sameValues(
        { resolution_mp: "4", power: ["12V", "PoE"] },
        { power: ["PoE", "12V"], resolution_mp: 4 },
        ATTRS,
      ),
    ).toBe(true);
    expect(sameValues({ resolution_mp: "5" }, { resolution_mp: 4 }, ATTRS)).toBe(false);
  });
});
