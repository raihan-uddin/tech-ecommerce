import { describe, expect, it } from "vitest";
import { buildSnapshot, ERP_QUERY, excludeParam } from "../src/extract.ts";
import { erpRow, placeholder, snap } from "./fixtures.ts";

describe("ERP extract", () => {
  it("only reads: the query is a single SELECT", () => {
    expect(ERP_QUERY.trim()).toMatch(/^SELECT/);
    expect(ERP_QUERY).not.toMatch(/\b(INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|CREATE|TRUNCATE)\b/i);
  });

  it("never sends an empty NOT IN list", () => {
    expect(excludeParam([])).toEqual([-1]);
    expect(excludeParam([1, 3])).toEqual([1, 3]);
  });

  it("normalises a row and keeps the raw name and category", () => {
    const p = snap();
    expect(p).toMatchObject({
      erp_id: 1,
      model_name_raw: "  DAHUA  DH-IPC-HFW1230S  2MP BULLET ",
      model_name: "DAHUA DH-IPC-HFW1230S 2MP BULLET",
      erp_category: "CCTV",
      code_is_placeholder: false,
      prices: { cash: 1000, card: null, cost: 800 },
      sold_120d: 4,
    });
  });

  it("marks stock untrusted, keeps the raw value and clamps at zero", () => {
    expect(snap().stock).toEqual({ erp_raw: -3, erp_clamped: 0, trusted: false });
    expect(snap().flags).toContain("stock_zero_or_negative");
    expect(snap({ stock: null }).flags).toContain("stock_no_erp_rows");
  });

  it("flags placeholder and suspect codes, missing and fractional prices", () => {
    expect(snap({ code: "PH-0123" })).toMatchObject({ code_is_placeholder: true });
    expect(snap({ code: "4G SOLAR PAN" }).flags).toContain("code_suspect");
    expect(snap({ sell_price: "0.00" }).flags).toContain("missing_cash_price");
    expect(snap({ sell_price: "23.30" }).flags).toContain("cash_price_has_decimals");
    expect(snap({ purchase_price: null }).flags).toContain("missing_cost");
  });

  it("cross-checks against the raw export", () => {
    const s = buildSnapshot([erpRow({ id: 2 }), erpRow({ id: 1 })], {
      database: "erp",
      placeholder,
      rawRows: [
        { id: "1", sell_price: "1000.00" },
        { id: "2", sell_price: "999.00" },
        { id: "3", sell_price: "5.00" },
      ],
      now: new Date("2026-12-03T00:00:00Z"),
    });
    expect(s.products.map((p) => p.erp_id)).toEqual([1, 2]);
    expect(s.source).toEqual({ database: "erp", rowCount: 2, rawExportRowCount: 3 });
    expect(s.crossCheck).toEqual({
      missingInRawExport: [],
      missingInErp: [3],
      cashPriceDiffers: [2],
    });
  });
});
