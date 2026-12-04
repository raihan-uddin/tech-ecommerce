import { describe, expect, it } from "vitest";
import { parseRecentIds, pushRecentId } from "../src/lib/recently-viewed.ts";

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
});
