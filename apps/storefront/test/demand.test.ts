import { describe, expect, it } from "vitest";
import { parseProductRequest, parseStockAlert } from "../src/lib/demand.ts";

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
