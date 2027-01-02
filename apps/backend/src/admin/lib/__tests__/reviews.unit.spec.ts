import { FetchError } from "@medusajs/js-sdk";
import { REVIEW_CHANGED_MESSAGE } from "../../../modules/reviews/version";
import { isReviewChanged, menuBadgeCss, stillTicked, withHeld } from "../reviews";

describe("a review or question changed meanwhile (issue 427)", () => {
  it("is told from every other refusal", () => {
    expect(isReviewChanged(new FetchError(REVIEW_CHANGED_MESSAGE, "", 409))).toBe(true);
    expect(isReviewChanged(new FetchError("Busy.", "", 409))).toBe(false);
    expect(isReviewChanged(new FetchError(REVIEW_CHANGED_MESSAGE, "", 400))).toBe(false);
  });

  it("is not ticked any more", () => {
    const rows = [
      { id: "a", updated_at: "1" },
      { id: "b", updated_at: "2" },
      { id: "c", updated_at: "1" },
    ];
    expect(stillTicked({ a: "1", b: "1", gone: "1" }, rows)).toEqual({ a: "1" });
  });

  it("keeps its place with unsaved text when it leaves the list", () => {
    const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => ({ id }));
    const ids = (shown: { row: { id: string }; gone: boolean }[]) =>
      shown.map((s) => s.row.id + (s.gone ? "*" : "")).join("");
    expect(ids(withHeld([a!, c!], [{ row: b!, before: ["a"] }]))).toBe("ab*c");
    expect(ids(withHeld([a!, b!], [{ row: b!, before: ["a"] }]))).toBe("ab");
    // The ones above it left as well.
    expect(ids(withHeld([c!, d!], [{ row: b!, before: ["a"] }]))).toBe("b*cd");
  });
});

describe("menuBadgeCss (unanswered questions on the menu link, issue 327)", () => {
  it("draws the count after the Reviews & questions link", () => {
    const css = menuBadgeCss(3);
    expect(css).toContain('a[href="/app/reviews"]::after{content:"3";');
    expect(menuBadgeCss(99)).toContain('content:"99"');
    expect(menuBadgeCss(100)).toContain('content:"99+"');
  });

  it("draws nothing for zero, and nothing odd from the server", () => {
    for (const bad of [0, -1, 1.5, NaN, undefined, null, "3", '1"}body{display:none}']) {
      expect(menuBadgeCss(bad)).toBe("");
    }
  });
});
