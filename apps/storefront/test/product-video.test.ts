import { describe, expect, it } from "vitest";
import { embedSrc, playable, watchHref } from "../src/lib/catalog/product-video.ts";
import { framesToLoad, turn } from "../src/components/product/View360.tsx";

// The product video's player addresses and the 360° view's turning (issue 733).

describe("embedSrc / watchHref / playable", () => {
  it("YouTube: privacy mode, autoplay only when asked", () => {
    const v = { kind: "youtube", id: "dQw4w9WgXcQ" } as const;
    expect(embedSrc(v, true)).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0",
    );
    expect(embedSrc(v, false)).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0");
    expect(watchHref(v)).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  });
  it("Vimeo: do-not-track mode", () => {
    const v = { kind: "vimeo", id: "123456789" } as const;
    expect(embedSrc(v, true)).toBe("https://player.vimeo.com/video/123456789?dnt=1&autoplay=1");
    expect(embedSrc(v, false)).toBe("https://player.vimeo.com/video/123456789?dnt=1");
    expect(watchHref(v)).toBe("https://vimeo.com/123456789");
  });
  it("an MP4 plays in the browser: no frame, no outside link", () => {
    const v = { kind: "mp4", src: "https://media.shop.test/v/demo.mp4" } as const;
    expect(embedSrc(v, true)).toBeNull();
    expect(watchHref(v)).toBeNull();
    expect(playable(v)).toBe(true);
  });
  it("whatever the caller passes, a bad id or file never reaches a player", () => {
    expect(playable({ kind: "youtube", id: '"><script>' })).toBe(false);
    expect(playable({ kind: "vimeo", id: "12ab" })).toBe(false);
    expect(playable({ kind: "mp4", src: "javascript:alert(1)//x.mp4" })).toBe(false);
    expect(embedSrc({ kind: "vimeo", id: "1/../x" }, false)).toBeNull();
  });
});

describe("turn", () => {
  it("wraps around both ways", () => {
    expect(turn(0, 1, 8)).toBe(1);
    expect(turn(7, 1, 8)).toBe(0);
    expect(turn(0, -1, 8)).toBe(7);
    expect(turn(2, -11, 8)).toBe(7);
    expect(turn(3, 16, 8)).toBe(3);
  });
});

describe("framesToLoad", () => {
  it("the photo on show and two either side first (wrapping), then the first `upTo`", () => {
    expect([...framesToLoad(0, 36, 0)].sort((a, b) => a - b)).toEqual([0, 1, 2, 34, 35]);
    expect([...framesToLoad(10, 36, 6)].sort((a, b) => a - b)).toEqual([
      0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12,
    ]);
    expect(framesToLoad(5, 36, 36).size).toBe(36);
    // Never more than there are.
    expect(framesToLoad(0, 8, 99).size).toBe(8);
  });
});
