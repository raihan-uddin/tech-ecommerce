import { describe, expect, it } from "vitest";
import { knownMarks, securedGateway } from "../src/components/shell/payment-marks.ts";

// Footer payment marks (issue 885): a method name the storefront has no mark for is left out.
describe("knownMarks", () => {
  it("keeps the methods that have a mark, in order", () => {
    expect(knownMarks(["bkash", "upay"])).toEqual(["bkash"]);
    expect(knownMarks(["visa", "toString", "amex"])).toEqual(["visa", "amex"]);
    expect(knownMarks([])).toEqual([]);
  });
});

// "Card payments secured by …": only when the shop takes cards and settings name the gateway.
describe("securedGateway", () => {
  it("is the gateway from settings when a card mark shows", () => {
    expect(securedGateway(["bkash", "visa"], " Sample Gateway ")).toBe("Sample Gateway");
  });

  it("is null without a gateway in settings: no generic line, no default name", () => {
    for (const none of [undefined, null, "", "   "]) {
      expect(securedGateway(["visa", "mastercard"], none)).toBeNull();
    }
  });

  it("is null when the shop takes no cards", () => {
    expect(securedGateway(["bkash", "nagad"], "Sample Gateway")).toBeNull();
    expect(securedGateway([], "Sample Gateway")).toBeNull();
  });
});
