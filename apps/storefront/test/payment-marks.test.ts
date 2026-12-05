import { describe, expect, it } from "vitest";
import { knownMarks } from "../src/components/shell/payment-marks.ts";

// Footer payment marks (issue 885): a method name the storefront has no mark for is left out.
describe("knownMarks", () => {
  it("keeps the methods that have a mark, in order", () => {
    expect(knownMarks(["bkash", "upay"])).toEqual(["bkash"]);
    expect(knownMarks(["visa", "toString", "amex"])).toEqual(["visa", "amex"]);
    expect(knownMarks([])).toEqual([]);
  });
});
