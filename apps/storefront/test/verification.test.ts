import { describe, expect, it } from "vitest";
import { verificationMeta } from "../src/lib/verification.ts";

const domains = ["shop.example"];
const tokens = { google: "abc_DEF-123", bing: "0123456789ABCDEF0123456789ABCDEF" };

describe("search engine verification tags (issue 526)", () => {
  it("renders both tokens on the production domain and its www. form", () => {
    const meta = {
      google: "abc_DEF-123",
      other: { "msvalidate.01": "0123456789ABCDEF0123456789ABCDEF" },
    };
    expect(verificationMeta(tokens, "https://shop.example", domains)).toEqual(meta);
    expect(verificationMeta(tokens, "https://www.shop.example", domains)).toEqual(meta);
  });

  it("renders nothing on staging, previews or a local address", () => {
    expect(verificationMeta(tokens, "https://staging.shop.example", domains)).toBeUndefined();
    expect(verificationMeta(tokens, "http://localhost:3000", domains)).toBeUndefined();
    expect(verificationMeta(tokens, "not a url", domains)).toBeUndefined();
  });

  it("leaves out empty or malformed tokens", () => {
    expect(verificationMeta({ google: "", bing: "" }, "https://shop.example", domains)).toBe(
      undefined,
    );
    expect(verificationMeta(undefined, "https://shop.example", domains)).toBeUndefined();
    expect(
      verificationMeta({ google: '"><script>', bing: "ok-token" }, "https://shop.example", domains),
    ).toEqual({ other: { "msvalidate.01": "ok-token" } });
  });
});
