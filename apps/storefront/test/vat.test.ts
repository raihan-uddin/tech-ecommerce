import { expect, test } from "vitest";
import { vatNote } from "../src/lib/vat.ts";

test("no VAT line at 0 %, or when the setting is missing", () => {
  expect(vatNote({ vat_rate_pct: 0, prices_include_tax: true })).toBeNull();
  expect(vatNote({ vat_rate_pct: 0, prices_include_tax: false })).toBeNull();
  expect(vatNote(undefined)).toBeNull();
  expect(vatNote(null)).toBeNull();
  expect(vatNote({})).toBeNull();
});

test("above 0 % the wording follows the setting", () => {
  expect(vatNote({ vat_rate_pct: 7.5, prices_include_tax: true })).toEqual({
    key: "vatIncluded",
    rate: "7.5",
  });
  expect(vatNote({ vat_rate_pct: 15, prices_include_tax: false })).toEqual({
    key: "vatExcluded",
    rate: "15",
  });
  // Inclusive is the seeded default, so a missing flag reads as included.
  expect(vatNote({ vat_rate_pct: 5 })?.key).toBe("vatIncluded");
});
