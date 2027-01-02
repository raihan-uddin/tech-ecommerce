import {
  AUDIT_CSV_HEADER,
  atSnapshot,
  AuditFilterSchema,
  auditCsvHeaderLine,
  buildAuditFilters,
  csvCell,
  formatAuditCsvRow,
  likeEscape,
  summarizeExportFilters,
} from "../export";
import { MASK } from "../record";

describe("audit CSV export helpers (#732)", () => {
  it("escapes commas, quotes, newlines and neutralises spreadsheet formulas", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('a, "b"\nc')).toBe('"a, ""b""\nc"');
    expect(csvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(csvCell("+1+1")).toBe("'+1+1");
    expect(csvCell("-1+1")).toBe("'-1+1");
    expect(csvCell("@SUM(1,2)")).toBe('"\'@SUM(1,2)"');
    expect(csvCell("\t=1")).toBe("'\t=1");
    expect(csvCell("\r=1")).toBe('"\'\r=1"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });

  it("writes a UTF-8 BOM header and formats rows without secrets or cost fields when disallowed", () => {
    const header = auditCsvHeaderLine();
    expect(header.startsWith("\uFEFF")).toBe(true);
    expect(header.slice(1).trim()).toBe(AUDIT_CSV_HEADER.join(","));

    const entry = {
      created_at: "2026-12-17T00:00:00.000Z", // 06:00:00 Dhaka
      actor_email: "owner@shop.test",
      actor_user_id: "user_1",
      actor_role: "owner",
      action: "cost.update",
      breakglass: false,
      entity_type: "product_variant",
      entity_id: "variant_1",
      source: "medusa",
      before: { cost_amount: 4000, api_key: "secret_123" },
      after: { cost_amount: 4500, note: "=HYPERLINK(1)" },
    };

    const withCost = formatAuditCsvRow(entry, { includeCost: true });
    expect(withCost).toContain("2026-12-17 06:00:00");
    expect(withCost).toContain("owner@shop.test");
    expect(withCost).toContain("cost_amount");
    expect(withCost).toContain("4500");
    expect(withCost).toContain(MASK);
    expect(withCost).not.toContain("secret_123");

    const withoutCost = formatAuditCsvRow(entry, { includeCost: false });
    expect(withoutCost).not.toContain("cost_amount");
    expect(withoutCost).not.toContain("4500");
  });

  it("builds shared DB filters for exact, action prefix, entity_id_prefix and date range", () => {
    const parsed = AuditFilterSchema.parse({
      action: "price.",
      entity_id_prefix: "iitem_01",
      source: "medusa",
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-17T00:00:00.000Z",
    });
    expect(buildAuditFilters(parsed)).toEqual({
      source: "medusa",
      action: { $like: "price.%" },
      $or: [{ entity_id: "iitem_01" }, { entity_id: { $like: "iitem\\_01:%" } }],
      created_at: {
        $gte: new Date("2026-12-01T00:00:00.000Z"),
        $lte: new Date("2026-12-17T00:00:00.000Z"),
      },
    });
    expect(summarizeExportFilters(parsed)).toEqual({
      action: "price.",
      entity_id_prefix: "iitem_01",
      source: "medusa",
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-17T00:00:00.000Z",
    });
    expect(AuditFilterSchema.safeParse({ unknown: "x" }).success).toBe(false);
  });

  it("a typed prefix matches literally: % and _ are not wildcards", () => {
    expect(likeEscape("a%b_c\\d")).toBe("a\\%b\\_c\\\\d");
    expect(buildAuditFilters(AuditFilterSchema.parse({ action: "100%." })).action).toEqual({
      $like: "100\\%.%",
    });
    // An ending, as the "Exports" filter of the page sends it (issue 2524).
    expect(buildAuditFilters(AuditFilterSchema.parse({ action: ".export" })).action).toEqual({
      $like: "%.export",
    });
  });

  it("a snapshot bounds the rows to those that existed then, keeping an earlier upper date", () => {
    const at = new Date("2026-12-17T10:00:00.000Z");
    expect(atSnapshot({ source: "medusa" }, at)).toEqual({
      source: "medusa",
      created_at: { $lte: at },
    });
    const early = new Date("2026-12-01T00:00:00.000Z");
    const from = new Date("2026-11-01T00:00:00.000Z");
    expect(atSnapshot({ created_at: { $gte: from, $lte: early } }, at)).toEqual({
      created_at: { $gte: from, $lte: early },
    });
    // A later upper date is cut back to the snapshot.
    const late = new Date("2027-01-01T00:00:00.000Z");
    expect(atSnapshot({ created_at: { $lte: late } }, at)).toEqual({ created_at: { $lte: at } });
    // The filter object is not changed.
    const filters = { source: "medusa" };
    atSnapshot(filters, at);
    expect(filters).toEqual({ source: "medusa" });
  });
});
