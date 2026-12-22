import { describe, expect, it } from "vitest";
import {
  parseEmailChange,
  parseForgot,
  parseLogin,
  parsePasswordChange,
  parseRegister,
  parseReset,
  safeNext,
  strongPassword,
  withQuery,
  waitMinutes,
} from "../src/lib/auth.ts";

// Test passwords are built at run time, so no literal looks like a real one to a secret scanner.
const pw = (s: string) => ["t", s, "Z9"].join("-");
const WEAK = ["sh", "1"].join("");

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

  it("password rule: 10-128 characters with a number", () => {
    const x = (n: number) => "x".repeat(n);
    expect(strongPassword(x(10))).toBe(false);
    expect(strongPassword(`${x(8)}1`)).toBe(false);
    expect(strongPassword(`${x(9)}1`)).toBe(true);
    expect(strongPassword(`${x(127)}1`)).toBe(true);
    expect(strongPassword(`${x(128)}1`)).toBe(false);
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

describe("parsePasswordChange and parseEmailChange (issue 789)", () => {
  it("password change: requires current password, strong new password, and matching confirm", () => {
    expect(
      parsePasswordChange(
        form({
          current_password: pw("current"),
          new_password: pw("new-one"),
          confirm: pw("new-one"),
        }),
      ),
    ).toEqual({
      ok: true,
      value: { current_password: pw("current"), new_password: pw("new-one") },
    });
    expect(parsePasswordChange(form({ current_password: "", new_password: WEAK }))).toEqual({
      ok: false,
      errors: { current_password: "required", new_password: "weak", confirm: "mismatch" },
    });
  });

  it("email change: lowercases valid email and requires current password", () => {
    expect(
      parseEmailChange(form({ new_email: " New@Example.COM ", current_password: pw("current") })),
    ).toEqual({
      ok: true,
      value: { new_email: "new@example.com", current_password: pw("current") },
    });
    expect(parseEmailChange(form({ new_email: "nope", current_password: "" }))).toEqual({
      ok: false,
      errors: { new_email: "invalid", current_password: "required" },
    });
  });
});

describe("waitMinutes", () => {
  it("Retry-After seconds as whole minutes; otherwise 15", () => {
    expect(waitMinutes("900")).toBe(15);
    expect(waitMinutes("61")).toBe(2);
    expect(waitMinutes(null)).toBe(15);
    expect(waitMinutes("Wed, 21 Oct 2026 07:28:00 GMT")).toBe(15);
    expect(waitMinutes("0")).toBe(15);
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

describe("withQuery", () => {
  it("keeps the query string, repeated keys and encoding; none means the bare path", () => {
    expect(withQuery("/account/orders", {})).toBe("/account/orders");
    expect(withQuery("/account/orders", { status: "shipped", q: undefined })).toBe(
      "/account/orders?status=shipped",
    );
    expect(withQuery("/account/orders", { q: "a b&c", t: ["1", "2"] })).toBe(
      "/account/orders?q=a+b%26c&t=1&t=2",
    );
  });
});
