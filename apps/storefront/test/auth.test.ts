import { describe, expect, it } from "vitest";
import {
  parseForgot,
  parseLogin,
  parseRegister,
  parseReset,
  safeNext,
  strongPassword,
} from "../src/lib/auth.ts";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe("parseLogin", () => {
  it("mobile tab: any BD format becomes 01XXXXXXXXX; the password is not trimmed", () => {
    expect(parseLogin(form({ identifier: "+880 1712-345678", password: " pass word1 " }))).toEqual({
      ok: true,
      value: { phone: "01712345678", password: " pass word1 " },
    });
  });

  it("email tab: lowercased", () => {
    expect(
      parseLogin(form({ by: "email", identifier: "Rahim@Example.com", password: "x" })),
    ).toEqual({ ok: true, value: { email: "rahim@example.com", password: "x" } });
  });

  it("errors", () => {
    expect(parseLogin(form({}))).toEqual({
      ok: false,
      errors: { identifier: "required", password: "required" },
    });
    expect(parseLogin(form({ identifier: "0171", password: "x" }))).toEqual({
      ok: false,
      errors: { identifier: "invalid" },
    });
    expect(parseLogin(form({ by: "email", identifier: "01712345678", password: "x" }))).toEqual({
      ok: false,
      errors: { identifier: "invalid" },
    });
  });
});

describe("parseRegister", () => {
  const ok = {
    first_name: " Rahim ",
    last_name: "Ahmed",
    phone: "01712345678",
    password: "secret-pass1",
    terms: "on",
  };

  it("valid: email optional", () => {
    expect(parseRegister(form(ok))).toEqual({
      ok: true,
      value: {
        first_name: "Rahim",
        last_name: "Ahmed",
        phone: "01712345678",
        password: "secret-pass1",
      },
    });
    expect(parseRegister(form({ ...ok, email: "R@x.co" }))).toMatchObject({
      value: { email: "r@x.co" },
    });
  });

  it("password rule: 10+ characters with a number", () => {
    expect(strongPassword("abcdefghij")).toBe(false);
    expect(strongPassword("abcdefgh1")).toBe(false);
    expect(strongPassword("abcdefghi1")).toBe(true);
    expect(parseRegister(form({ ...ok, password: "short1" }))).toEqual({
      ok: false,
      errors: { password: "weak" },
    });
  });

  it("errors: name, phone, email, terms", () => {
    expect(parseRegister(form({ phone: "123", email: "nope", password: "" }))).toEqual({
      ok: false,
      errors: {
        first_name: "required",
        phone: "invalid",
        email: "invalid",
        password: "required",
        terms: "required",
      },
    });
  });
});

describe("forgot and reset", () => {
  it("forgot: an email is needed", () => {
    expect(parseForgot(form({ email: " A@B.co " }))).toEqual({
      ok: true,
      value: { email: "a@b.co" },
    });
    expect(parseForgot(form({ email: "01712345678" }))).toEqual({
      ok: false,
      errors: { email: "invalid" },
    });
  });

  it("reset: token, strong password, confirmation matches", () => {
    expect(
      parseReset(form({ token: "t", password: "newpass-123", confirm: "newpass-123" })),
    ).toEqual({
      ok: true,
      value: { token: "t", password: "newpass-123" },
    });
    expect(parseReset(form({ password: "newpass-123", confirm: "other" }))).toEqual({
      ok: false,
      errors: { token: "required", confirm: "mismatch" },
    });
  });
});

describe("safeNext", () => {
  it("same-site paths only", () => {
    expect(safeNext("/checkout")).toBe("/checkout");
    expect(safeNext("/bn/cart?x=1")).toBe("/bn/cart?x=1");
    for (const bad of [
      "//evil.com",
      "https://evil.com",
      "/\\evil.com",
      "javascript:alert(1)",
      "",
      null,
    ]) {
      expect(safeNext(bad), String(bad)).toBe("/");
    }
  });
});
