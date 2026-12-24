import { menuBadgeCss } from "../reviews";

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
