import { type DeliveryPromotion, clashText, clashWith } from "../delivery-clash";

const NOW = Date.parse("2026-12-25T00:00:00Z");
const promotion = (id: string, over: object = {}): DeliveryPromotion => ({
  id,
  code: id.toUpperCase(),
  status: "active",
  is_automatic: true,
  application_method: { type: "percentage", target_type: "shipping_methods", value: 50 },
  campaign: null,
  ...over,
});
const method = (type: string, value: number, currency_code?: string) => ({
  application_method: { type, value, target_type: "shipping_methods", currency_code },
});
const dates = (starts_at: string | null, ends_at: string | null) => ({
  campaign: { starts_at, ends_at },
});
const clash = (a: object, b: object) =>
  !!clashWith(promotion("a", a), [promotion("a", a), promotion("b", b)], NOW);

it.each([
  ["two percentages", {}, {}, true],
  ["one is 100%", method("percentage", 100), {}, false],
  // A fixed amount is taken first when its number is higher, so both leave a line.
  ["100% and a fixed amount", method("percentage", 100), method("fixed", 150), true],
  ["two codes", { is_automatic: false }, { is_automatic: false }, false],
  ["automatic and a code", {}, { is_automatic: false }, true],
  ["other currencies", method("fixed", 50, "bdt"), method("fixed", 50, "usd"), false],
  ["one has no currency", method("fixed", 50, "bdt"), method("percentage", 50), true],
  ["one is stopped", {}, { status: "inactive" }, false],
  ["one is on the goods", {}, { application_method: { target_type: "order" } }, false],
  [
    "the end of one is the start of the other",
    dates(null, "2027-01-01"),
    dates("2027-01-01", null),
    false,
  ],
  ["they meet later", dates("2027-01-01", null), dates(null, "2027-01-02"), true],
  ["they only met in the past", dates(null, "2026-12-01"), {}, false],
])("%s", (_name, a, b, expected) => {
  expect(clash(a, b)).toBe(expected);
  expect(clash(b, a)).toBe(expected);
});

it("names the other promotion and its dates, and what goes wrong", () => {
  const text = (a: object, b: object) =>
    clashText(promotion("a", a), promotion("b", b), (iso, lang) => `${iso.slice(0, 10)} ${lang}`);
  const two = text({}, dates("2027-01-01", "2027-02-01"));
  expect(two.text.en).toBe(
    "B (2027-01-01 en to 2027-02-01 en) also reduces the delivery charge. If both are active at the same time, customers can't order. Set B to Inactive, or choose dates that don't overlap.",
  );
  expect(two.text.bn).toBe(
    "B (2027-01-01 bn থেকে 2027-02-01 bn পর্যন্ত) প্রমোশনটিও ডেলিভারি চার্জ কমায়। দুটি একই সময়ে চালু থাকলে গ্রাহক অর্ডার করতে পারেন না। B-এর Status বদলে Inactive করুন, অথবা এমন তারিখ দিন যেন দুটি একসাথে না চলে।",
  );
  expect(two.title.en).toBe("Customers can't order while two delivery discounts are active");
  const code = text({}, { is_automatic: false, ...dates("2027-01-01", null) });
  expect(code.title.en).toBe("The coupon does not work while two delivery discounts are active");
  expect(code.text.en).toContain("B (from 2027-01-01 en, no end date) ");
  expect(text({}, dates(null, "2027-02-01")).text.bn).toContain("B (2027-02-01 bn পর্যন্ত) ");
});
