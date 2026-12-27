import { describe, expect, it } from "vitest";
import {
  dhakaLatest,
  dhakaToday,
  parsePriceAlert,
  parseProductRequest,
  parseStockAlert,
} from "../src/lib/demand.ts";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe("parseStockAlert (notify me: email required, mobile optional)", () => {
  it("valid email only: exactly the backend's keys (strict validator), English by default", () => {
    expect(parseStockAlert(form({ variant_id: "v1", email: "a@b.co" }))).toEqual({
      ok: true,
      body: { variant_id: "v1", email: "a@b.co", locale: "en" },
    });
  });

  it("passes the page locale; anything else becomes en", () => {
    const bn = parseStockAlert(form({ variant_id: "v1", email: "a@b.co", locale: "bn" }));
    expect(bn).toMatchObject({ body: { locale: "bn" } });
    const odd = parseStockAlert(form({ variant_id: "v1", email: "a@b.co", locale: "fr" }));
    expect(odd).toMatchObject({ body: { locale: "en" } });
  });

  it("normalises an optional BD mobile", () => {
    const r = parseStockAlert(
      form({ variant_id: "v1", email: "a@b.co", phone: "+880 1712-345678" }),
    );
    expect(r).toMatchObject({ ok: true, body: { phone: "01712345678" } });
  });

  it("errors: missing email, bad email, bad phone", () => {
    expect(parseStockAlert(form({ variant_id: "v1" }))).toEqual({
      ok: false,
      errors: { email: "required" },
    });
    expect(parseStockAlert(form({ variant_id: "v1", email: "nope", phone: "0171234" }))).toEqual({
      ok: false,
      errors: { email: "email", phone: "phone" },
    });
  });
});

describe("parseProductRequest", () => {
  const ok = { variant_id: "v1", quantity: "10", name: "Rahim", phone: "01712345678" };

  it("valid request; company and needed-by go into the note", () => {
    expect(
      parseProductRequest(
        form({ ...ok, email: "r@x.co", company: "ACME", needed_by: "2026-12-15", note: "Office" }),
        new Date("2026-12-10T06:00:00Z"),
      ),
    ).toEqual({
      ok: true,
      body: {
        variant_id: "v1",
        quantity: 10,
        name: "Rahim",
        phone: "01712345678",
        email: "r@x.co",
        note: "Office\nCompany: ACME\nNeeded by: 2026-12-15",
        locale: "en",
      },
    });
  });

  it("S-06 #4 validation: quantity at least 1, 11-digit mobile, name required", () => {
    expect(
      parseProductRequest(form({ variant_id: "v1", quantity: "0", phone: "0171234" })),
    ).toEqual({
      ok: false,
      errors: { quantity: "quantity", name: "required", phone: "phone" },
    });
  });

  // Owner, 16 Dec 2026 (issue 1311): today in Bangladesh or later; empty is fine.
  it("needed by: today or later in Dhaka; yesterday, a non-date or an impossible date is refused", () => {
    // 20:00 UTC on 15 Dec is 02:00 on 16 Dec in Dhaka: "today" is the 16th.
    const now = new Date("2026-12-15T20:00:00Z");
    expect(dhakaToday(now)).toBe("2026-12-16");
    const parse = (needed_by: string) => parseProductRequest(form({ ...ok, needed_by }), now);
    expect(parse("2026-12-16")).toMatchObject({ ok: true });
    expect(parse("2027-01-31")).toMatchObject({ ok: true });
    expect(parse("")).toMatchObject({ ok: true });
    for (const bad of ["2026-12-15", "2026-02-30", "16/12/2026", "tomorrow"]) {
      expect(parse(bad)).toEqual({ ok: false, errors: { needed_by: "date" } });
    }
    // Up to two years ahead (review of #1311): that day is fine, the next one is too far.
    expect(dhakaLatest(now)).toBe("2028-12-16");
    expect(parse("2028-12-16")).toMatchObject({ ok: true });
    expect(parse("2028-12-17")).toEqual({ ok: false, errors: { needed_by: "dateFar" } });
    expect(parse("9999-01-01")).toEqual({ ok: false, errors: { needed_by: "dateFar" } });
  });

  it("without a variant (search with no results) the product text is required", () => {
    const rest = { quantity: ok.quantity, name: ok.name, phone: ok.phone };
    expect(parseProductRequest(form(rest))).toEqual({
      ok: false,
      errors: { product_text: "required" },
    });
    expect(parseProductRequest(form({ ...rest, product_text: "Dahua 32ch NVR" }))).toMatchObject({
      ok: true,
      body: { product_text: "Dahua 32ch NVR" },
    });
  });
});

describe("parsePriceAlert (issue 905: email and a whole price below the price now)", () => {
  const fields = { variant_id: "v1", email: "a@b.co", price: "2850", locale: "bn" };

  it("accepts a whole amount below the price, with or without the sign and commas", () => {
    expect(parsePriceAlert(form({ ...fields, target_amount: "৳2,700" }))).toEqual({
      ok: true,
      body: { variant_id: "v1", email: "a@b.co", target_amount: 2700, locale: "bn" },
    });
  });

  it("accepts Bangla digits (issue 2113)", () => {
    expect(parsePriceAlert(form({ ...fields, target_amount: "২,৭০০" }))).toMatchObject({
      ok: true,
      body: { target_amount: 2700 },
    });
    expect(parsePriceAlert(form({ ...fields, target_amount: "২৮৫০" })).ok).toBe(false);
  });

  it("refuses an amount that is missing, not whole, zero, or not below the price", () => {
    for (const target_amount of ["", "abc", "0", "27.5", "2850", "3000"]) {
      expect(parsePriceAlert(form({ ...fields, target_amount }))).toEqual({
        ok: false,
        errors: { target_amount: "required" },
      });
    }
  });

  it("needs a valid email", () => {
    expect(parsePriceAlert(form({ ...fields, email: "", target_amount: "2700" }))).toEqual({
      ok: false,
      errors: { email: "required" },
    });
    expect(parsePriceAlert(form({ ...fields, email: "nope", target_amount: "2700" }))).toEqual({
      ok: false,
      errors: { email: "email" },
    });
  });
});
