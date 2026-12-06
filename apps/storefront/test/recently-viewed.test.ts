import { describe, expect, it } from "vitest";
import {
  clearHistoryResult,
  clearRecentCookie,
  parseRecentIds,
  pushRecentId,
  recentCookie,
  showRecentRow,
} from "../src/lib/recently-viewed.ts";

describe("recently-viewed cookie helpers", () => {
  it("parses valid unique ids up to 5 and ignores malformed entries", () => {
    expect(parseRecentIds(undefined)).toEqual([]);
    expect(
      parseRecentIds("prod_1, prod_2, prod_1, bad/id, prod_3, prod_4, prod_5, prod_6"),
    ).toEqual(["prod_1", "prod_2", "prod_3", "prod_4", "prod_5"]);
  });

  it("prepends newly viewed product id, deduplicates, and caps at 5", () => {
    expect(pushRecentId(["prod_1", "prod_2", "prod_3"], "prod_2")).toEqual([
      "prod_2",
      "prod_1",
      "prod_3",
    ]);
    expect(pushRecentId(["prod_1", "prod_2", "prod_3", "prod_4", "prod_5"], "prod_6")).toEqual([
      "prod_6",
      "prod_1",
      "prod_2",
      "prod_3",
      "prod_4",
    ]);
  });

  it("writes the cookie only with consent, for 30 days, Secure on https", () => {
    expect(recentCookie("prod_1", "prod_2", true, false)).toBe(
      "tn_recent=prod_2%2Cprod_1; Path=/; SameSite=Lax; Max-Age=2592000",
    );
    expect(recentCookie(undefined, "prod_2", true, true)).toBe(
      "tn_recent=prod_2; Path=/; SameSite=Lax; Secure; Max-Age=2592000",
    );
  });

  it("without consent it removes the cookie and records nothing", () => {
    expect(recentCookie("prod_1", "prod_2", false, false)).toBe(
      "tn_recent=; Path=/; SameSite=Lax; Max-Age=0",
    );
    expect(recentCookie(undefined, "prod_2", false, true)).toBe(
      "tn_recent=; Path=/; SameSite=Lax; Secure; Max-Age=0",
    );
  });

  it("clear history expires the cookie and hides the row (issue 141)", () => {
    expect(clearHistoryResult(false)).toEqual({
      cookie: "tn_recent=; Path=/; SameSite=Lax; Max-Age=0",
      visible: false,
    });
    expect(clearHistoryResult(true).cookie).toBe(
      "tn_recent=; Path=/; SameSite=Lax; Secure; Max-Age=0",
    );
  });

  it("the row is hidden for a first-time visitor and shown only when products exist (issue 141)", () => {
    expect(showRecentRow(0)).toBe(false);
    expect(showRecentRow(2)).toBe(true);
  });

  it("clearRecentCookie expires tn_recent on http and https", () => {
    expect(clearRecentCookie(false)).toBe("tn_recent=; Path=/; SameSite=Lax; Max-Age=0");
    expect(clearRecentCookie(true)).toBe("tn_recent=; Path=/; SameSite=Lax; Secure; Max-Age=0");
  });
});
