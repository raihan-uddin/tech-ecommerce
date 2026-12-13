import {
  MAX_IMPORT_ROWS,
  parseCsv,
  planRedirectImport,
  toImportRows,
  type ExistingRule,
} from "../redirects-import";

const locales = ["en", "bn"];
const rows = (csv: string) => toImportRows(parseCsv(csv));
const plan = (csv: string, existing: ExistingRule[] = [], room = 1000) =>
  planRedirectImport(existing, rows(csv), locales, room);
const rule = (
  id: string,
  from_path: string,
  to_path: string | null,
  type = "301",
): ExistingRule => ({
  id,
  from_path,
  to_path,
  type,
});

describe("parseCsv", () => {
  it("reads commas, quotes, CRLF, a BOM and skips blank lines, with line numbers", () => {
    const out = parseCsv('﻿from,to,type\r\n/a,/b\r\n\r\n"/c,d","/e ""x""",410\n/f,/g');
    expect(out).toEqual([
      { line: 1, cells: ["from", "to", "type"] },
      { line: 2, cells: ["/a", "/b"] },
      { line: 4, cells: ["/c,d", '/e "x"', "410"] },
      { line: 5, cells: ["/f", "/g"] },
    ]);
  });

  it("counts a line break inside quotes", () => {
    const out = parseCsv('/a,"x\ny"\n/b,/c');
    expect(out.map((r) => r.line)).toEqual([1, 3]);
  });

  it("returns nothing for empty text", () => {
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("\n\n  \n")).toEqual([]);
  });
});

describe("toImportRows", () => {
  it("drops a header row, trims, and defaults the type to 301", () => {
    expect(rows("from_path,to_path,type\n /a , /b \n/c,,410")).toEqual([
      { line: 2, from: "/a", to: "/b", type: "301" },
      { line: 3, from: "/c", to: "", type: "410" },
    ]);
    expect(rows("/a,/b")).toHaveLength(1);
  });
});

describe("planRedirectImport", () => {
  it("accepts valid 301 and 410 rows in file order", () => {
    const p = plan("/old-a,/new-a\n/old-b/,/new-b,301\n/gone-c,,410");
    expect(p.errors).toEqual([]);
    expect(p.create).toEqual([
      { line: 1, from_path: "/old-a", to_path: "/new-a", type: "301" },
      { line: 2, from_path: "/old-b", to_path: "/new-b", type: "301" },
      { line: 3, from_path: "/gone-c", to_path: null, type: "410" },
    ]);
  });

  it("reports each refused row with its line and keeps the others", () => {
    const p = plan(
      [
        "/ok,/target",
        "/ok,/other", // duplicate in the file
        "/same,/same",
        "/,/x", // home page
        "/api/x,/y", // system path
        "/x?id=1,/y",
        "https://evil.example.test/x,/y",
        "/x,https://evil.example.test",
        "/bn/x,/y",
        "/x,/bn/y",
        "/en/x,/y",
        "/old.html,/y",
        "/z,/y,302",
        "/g,/h,410", // a 410 with a target
        "/nothing,",
        "/also-ok,/fine",
      ].join("\n"),
      [rule("r1", "/saved", "/dest")],
    );
    expect(p.create.map((c) => c.from_path)).toEqual(["/ok", "/also-ok"]);
    expect(p.errors.map((e) => e.line)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(new Set(p.errors.map((e) => e.message)).size).toBeGreaterThan(8);
  });

  it("refuses a path that already has a rule, 301 or 410", () => {
    const p = plan("/a,/b\n/c,/d", [rule("r1", "/a", "/x"), rule("r2", "/c", null, "410")]);
    expect(p.create).toEqual([]);
    expect(p.errors).toHaveLength(2);
    expect(p.errors[0]!.message).toMatch(/already has/);
  });

  it("refuses a loop, also one made by two rows of the file", () => {
    const p = plan("/a,/b\n/b,/a\n/c,/d", [rule("r1", "/d", "/c")]);
    expect(p.create.map((c) => c.from_path)).toEqual(["/a"]);
    expect(p.errors.map((e) => [e.line, /loop/.test(e.message)])).toEqual([
      [2, true],
      [3, true],
    ]);
  });

  it("keeps one hop: a new row leads to the final target, and rules that led here follow", () => {
    // /b → /c is saved. Row 1: /a → /b is stored as /a → /c. Row 2: /x → /a is stored as /x → /c.
    const p = plan("/a,/b\n/x,/a", [rule("r1", "/b", "/c")]);
    expect(p.create).toEqual([
      { line: 1, from_path: "/a", to_path: "/c", type: "301" },
      { line: 2, from_path: "/x", to_path: "/c", type: "301" },
    ]);
    expect(p.update).toEqual([]);
  });

  it("updates a saved rule that led to a path the file now redirects", () => {
    // /old → /mid is saved; the file says /mid → /final: /old must now go straight to /final.
    const p = plan("/mid,/final", [rule("r1", "/old", "/mid")]);
    expect(p.create).toEqual([{ line: 1, from_path: "/mid", to_path: "/final", type: "301" }]);
    expect(p.update).toEqual([{ id: "r1", from_path: "/old", before: "/mid", to_path: "/final" }]);
  });

  it("does not chain through a 410 rule", () => {
    const p = plan("/a,/gone", [rule("r1", "/gone", null, "410")]);
    expect(p.create).toEqual([{ line: 1, from_path: "/a", to_path: "/gone", type: "301" }]);
  });

  it("stops at the room left in the list", () => {
    const p = plan("/a,/1\n/b,/2\n/c,/3", [], 2);
    expect(p.create).toHaveLength(2);
    expect(p.errors).toEqual([
      expect.objectContaining({ line: 3, message: "The redirect list is full." }),
    ]);
  });

  it("accepts Bangla paths, stored decoded", () => {
    const p = plan(`${encodeURI("/পুরোনো")},/cctv-camera`);
    expect(p.create[0]!.from_path).toBe("/পুরোনো");
  });

  it("exports a row cap", () => {
    expect(MAX_IMPORT_ROWS).toBe(2000);
  });
});
