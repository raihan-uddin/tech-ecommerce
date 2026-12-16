import { describe, expect, it } from "vitest";
import {
  readingMinutes,
  richTextPlain,
  slugify,
  validateHttpsUrl,
  validateSlug,
} from "../src/payload/text.ts";

describe("slugs", () => {
  it("makes a Latin slug from an English title", () => {
    expect(slugify("NVR vs XVR: Which one?")).toBe("nvr-vs-xvr-which-one");
    expect(slugify("  Café  4K  ")).toBe("cafe-4k");
  });

  it("gives nothing for a Bangla title, so the editor types one", () => {
    expect(slugify("সিসিটিভি ক্যামেরা")).toBe("");
  });

  it("validates the slug shape", () => {
    expect(validateSlug("nvr-vs-xvr")).toBe(true);
    expect(validateSlug("")).toBe("Required");
    expect(validateSlug("NVR")).not.toBe(true);
    expect(validateSlug("a--b")).not.toBe(true);
  });
});

describe("links", () => {
  it("accepts https only", () => {
    expect(validateHttpsUrl("")).toBe(true);
    expect(validateHttpsUrl("https://www.linkedin.com/in/x")).toBe(true);
    expect(validateHttpsUrl("http://x.com")).not.toBe(true);
    expect(validateHttpsUrl("javascript:alert(1)")).not.toBe(true);
  });
});

describe("reading time", () => {
  const body = (text: string) => ({
    root: { children: [{ children: [{ text }, { type: "linebreak" }] }] },
  });

  it("reads the text nodes of a rich-text value", () => {
    expect(richTextPlain(body("hello world"))).toBe("hello world");
    expect(richTextPlain(null)).toBe("");
  });

  it("rounds to minutes, at least 1 for any text", () => {
    expect(readingMinutes("")).toBe(0);
    expect(readingMinutes("one two")).toBe(1);
    expect(readingMinutes(Array(1000).fill("শব্দ").join(" "))).toBe(5);
  });
});
