import { describe, expect, it } from "vitest";
import { isTurnstileFailure, TURNSTILE_FIELD, turnstileHeader } from "../src/lib/turnstile.ts";

// Turnstile (issue 34): the widget's form field becomes the backend header, and the backend's
// 403 `turnstile_failed` is told apart from other 403s.

const form = (token?: string) => {
  const f = new FormData();
  if (token !== undefined) f.set(TURNSTILE_FIELD, token);
  return f;
};

describe("turnstileHeader", () => {
  it("passes the widget's token as x-turnstile-token", () => {
    expect(turnstileHeader(form("0.abc_DEF-123:x"))).toEqual({
      "x-turnstile-token": "0.abc_DEF-123:x",
    });
  });

  it("sends nothing without a token (widget off or unsolved), or with an odd one", () => {
    expect(turnstileHeader(form())).toEqual({});
    expect(turnstileHeader(form(""))).toEqual({});
    expect(turnstileHeader(form("a\r\nx-evil: 1"))).toEqual({});
    expect(turnstileHeader(form("x".repeat(2049)))).toEqual({});
  });
});

describe("isTurnstileFailure", () => {
  it("is the backend's 403 naming Turnstile (type or SDK message)", () => {
    expect(isTurnstileFailure(403, "turnstile_failed")).toBe(true);
    expect(isTurnstileFailure(403, "Turnstile check failed.")).toBe(true);
  });

  it("is not another 403 or another status", () => {
    expect(isTurnstileFailure(403, "You have not bought this product.")).toBe(false);
    expect(isTurnstileFailure(403, undefined)).toBe(false);
    expect(isTurnstileFailure(429, "turnstile_failed")).toBe(false);
  });
});
