import { BuilderTestBody, EvaluateBody } from "../validators";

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

// Admin "Test a build" and the installation preview (issue 566).
describe("BuilderTestBody", () => {
  const answers = { place: "home", cameras: { indoor: 2, outdoor: 2 } };
  const ok = (body: unknown) => BuilderTestBody.safeParse(body).success;

  it("takes one build, or up to four Quick quotes, with or without the screen's rules", () => {
    expect(ok({ evaluate: { answers } })).toBe(true);
    expect(ok({ settings: { any: "shape" }, evaluate: { answers } })).toBe(true);
    expect(ok({ quick: [{ place: "shop", indoor: 6, outdoor: 2 }] })).toBe(true);
    const sample = { place: "office", indoor: 12, outdoor: 4 };
    expect(ok({ quick: [sample, sample, sample, sample] })).toBe(true);
  });

  it("refuses both, neither, too many, bad answers and unknown fields", () => {
    expect(ok({ evaluate: { answers }, quick: [{ place: "home", indoor: 1 }] })).toBe(false);
    expect(ok({ settings: {} })).toBe(false);
    const sample = { place: "home", indoor: 1 };
    expect(ok({ quick: [sample, sample, sample, sample, sample] })).toBe(false);
    expect(ok({ quick: [] })).toBe(false);
    expect(ok({ evaluate: { answers: { ...answers, place: "moon" } } })).toBe(false);
    const tooMany = { place: "home", cameras: { indoor: 65, outdoor: 0 } };
    expect(ok({ evaluate: { answers: tooMany } })).toBe(false);
    expect(ok({ evaluate: { answers }, save: true })).toBe(false);
  });
});
