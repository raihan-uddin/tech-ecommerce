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

  it("answers may ask for the rack and monitor add-ons (#1341), nothing else", () => {
    const ask = (addons: unknown) =>
      EvaluateBody.safeParse({ answers: { ...answers, addons } }).success;
    expect(ask(["rack", "monitor"])).toBe(true);
    expect(ask([])).toBe(true);
    expect(ask(["printer"])).toBe(false);
    expect(ask(["rack", "monitor", "rack"])).toBe(false);
    expect(ask(["rack", "rack"])).toBe(false);
  });

  it("a camera pick may name its group (#1344), nothing else", () => {
    const cam = (extra: object) => ({
      answers,
      picks: { cameras: [{ variant_id: "var_a", quantity: 2, ...extra }] },
    });
    expect(EvaluateBody.safeParse(cam({ mount: "outdoor" })).success).toBe(true);
    expect(EvaluateBody.safeParse(cam({})).success).toBe(true);
    expect(EvaluateBody.safeParse(cam({ mount: "roof" })).success).toBe(false);
    const recorder = { variant_id: "var_r", quantity: 1, mount: "indoor" };
    expect(EvaluateBody.safeParse({ answers, picks: { recorder } }).success).toBe(false);
  });
});
