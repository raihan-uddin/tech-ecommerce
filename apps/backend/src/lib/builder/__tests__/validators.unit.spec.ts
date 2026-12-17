import { EvaluateBody } from "../validators";

// The storefront sends `seen_prices` on every re-price (v0.12.2): the body check must take it.
describe("EvaluateBody", () => {
  const answers = { place: "home", cameras: { indoor: 3, outdoor: 2 } };

  it("takes seen_prices", () => {
    const got = EvaluateBody.safeParse({ answers, seen_prices: { var_abc: 880, "var-x_1": 0 } });
    expect(got.success).toBe(true);
  });

  it("refuses odd seen_prices", () => {
    expect(EvaluateBody.safeParse({ answers, seen_prices: { "bad key!": 1 } }).success).toBe(false);
    expect(EvaluateBody.safeParse({ answers, seen_prices: { v: -1 } }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`v${i}`, 1]));
    expect(EvaluateBody.safeParse({ answers, seen_prices: many }).success).toBe(false);
  });

  it("still refuses unknown fields", () => {
    expect(EvaluateBody.safeParse({ answers, other: 1 }).success).toBe(false);
  });
});
