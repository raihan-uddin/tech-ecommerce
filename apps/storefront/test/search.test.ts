import { describe, expect, it } from "vitest";
import { MAX_QUERY, parseQuery } from "../src/lib/search.ts";

describe("parseQuery", () => {
  it("trims, collapses spaces, takes the first value, caps the length", () => {
    expect(parseQuery("  dahua   2mp ")).toBe("dahua 2mp");
    expect(parseQuery(["a", "b"])).toBe("a");
    expect(parseQuery(undefined)).toBe("");
    expect(parseQuery("x".repeat(300))).toHaveLength(MAX_QUERY);
  });
});
