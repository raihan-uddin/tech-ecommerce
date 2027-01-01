import { describe, expect, it } from "vitest";
import {
  checksPath,
  flagBody,
  flagPath,
  flagReady,
  NO_FLAG,
  NOTE_MAX,
  openCheck,
  productHref,
  resolvePath,
  suggestedReasons,
  type Check,
} from "../src/lib/checks.ts";

const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const check: Check = {
  product_id: id,
  reasons: ["no_price"],
  note: null,
  status: "open",
  flagged_at: "2026-12-31T04:30:00.000Z",
  checked_at: null,
};

describe("paths", () => {
  it("names the product's check routes", () => {
    expect(checksPath(id)).toBe(`/admin/product-checks?product_id=${id}`);
    expect(flagPath(id)).toBe(`/admin/products/${id}/check`);
    expect(resolvePath(id)).toBe(`/admin/products/${id}/check/resolve`);
    expect(productHref(id)).toBe(`/catalogue/products/${id}`);
  });
});

describe("flagBody", () => {
  it("sends reasons in their fixed order, a trimmed note only when typed, draft only when on", () => {
    expect(flagBody({ reasons: ["other", "no_price"], note: "  ", draft: false })).toEqual({
      reasons: ["no_price", "other"],
    });
    expect(flagBody({ reasons: ["duplicate"], note: " twice? ", draft: true })).toEqual({
      reasons: ["duplicate"],
      note: "twice?",
      draft: true,
    });
  });
});

describe("flagReady", () => {
  it("needs a reason and a note within the limit", () => {
    expect(flagReady(NO_FLAG)).toBe(false);
    expect(flagReady({ ...NO_FLAG, reasons: ["other"] })).toBe(true);
    expect(flagReady({ ...NO_FLAG, reasons: ["other"], note: "ক".repeat(NOTE_MAX) })).toBe(true);
    expect(flagReady({ ...NO_FLAG, reasons: ["other"], note: "x".repeat(NOTE_MAX + 1) })).toBe(
      false,
    );
  });
});

describe("openCheck", () => {
  it("is the check only while it is open", () => {
    expect(openCheck({ check, twins: [] })).toBe(check);
    expect(openCheck({ check: { ...check, status: "checked" }, twins: [] })).toBeNull();
    expect(openCheck({ check: null, twins: [] })).toBeNull();
    expect(openCheck(undefined)).toBeNull();
  });
});

describe("suggestedReasons", () => {
  it("suggests 'Listed twice' when possible duplicates were found", () => {
    expect(suggestedReasons([])).toEqual([]);
    expect(suggestedReasons([{ id: "prod_x", title: "X", handle: "x" }])).toEqual(["duplicate"]);
  });
});
