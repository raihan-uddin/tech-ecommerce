import { describe, expect, it } from "vitest";
import { checkCountRows, countRowsFromCsv } from "../src/stock-count.ts";

const known = (sku: string) => (sku.startsWith("SKU-") ? "ok" : "unknown_sku");

describe("count sheet rows (go-live count tool and admin upload)", () => {
  it("reads sku, location and quantity by header name, any case, with or without a BOM", () => {
    const csv = '\uFEFFSKU,Location,Counted qty,Name\r\nSKU-1,Showroom,4,"Camera, 4MP"\r\n';
    expect(countRowsFromCsv(csv)).toEqual([
      { line: 2, sku: "SKU-1", location: "Showroom", quantity: "4" },
    ]);
    expect(countRowsFromCsv("sku,quantity\nSKU-2,7\n")).toEqual([
      { line: 2, sku: "SKU-2", location: "", quantity: "7" },
    ]);
  });

  it("one location: blank location is fine; whole numbers from 0 only; blanks are not counted", () => {
    const rows = countRowsFromCsv(
      "sku,location,quantity\nSKU-1,,0\nSKU-2,showroom, 12 \nSKU-3,,\nSKU-4,,-1\nSKU-5,,2.5\nX-9,,3\n",
    );
    const r = checkCountRows(rows, known, ["Showroom"]);
    expect(r.counted).toEqual([
      { line: 2, sku: "SKU-1", location: "Showroom", quantity: 0 },
      { line: 3, sku: "SKU-2", location: "Showroom", quantity: 12 },
    ]);
    expect(r.issues).toEqual([
      { line: 5, sku: "SKU-4", problem: "negative", value: "-1" },
      { line: 6, sku: "SKU-5", problem: "not_a_whole_number", value: "2.5" },
      { line: 7, sku: "X-9", problem: "unknown_sku", value: "3" },
    ]);
    expect([...r.problems]).toEqual(["SKU-4", "SKU-5"]);
  });

  it("several locations: one row per SKU and location; the location must be named", () => {
    const rows = countRowsFromCsv(
      "sku,location,quantity\nSKU-1,Showroom,3\nSKU-1,WAREHOUSE,9\nSKU-2,,1\nSKU-3,Depot,1\nSKU-4,Showroom,1\nSKU-4,showroom,2\n",
    );
    const r = checkCountRows(rows, known, ["Showroom", "Warehouse"]);
    expect(r.counted).toEqual([
      { line: 2, sku: "SKU-1", location: "Showroom", quantity: 3 },
      { line: 3, sku: "SKU-1", location: "Warehouse", quantity: 9 },
    ]);
    expect(r.issues).toEqual([
      { line: 4, sku: "SKU-2", problem: "wrong_location", value: "" },
      { line: 5, sku: "SKU-3", problem: "wrong_location", value: "Depot" },
      { line: 6, sku: "SKU-4", problem: "duplicate_sku", value: "1" },
      { line: 7, sku: "SKU-4", problem: "duplicate_sku", value: "2" },
    ]);
  });
});
