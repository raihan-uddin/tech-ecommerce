import { describe, expect, it } from "vitest";
import { deliveryCodeFor, parseCheckout, toShippingAddress } from "../src/lib/checkout.ts";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const delivery = {
  locale: "bn",
  name: " Rahim Ahmed ",
  phone: "+880 1712-345678",
  method: "delivery",
  "address.division": "dhaka",
  "address.district": "gazipur",
  "address.area": "Tongi",
  "address.line": "House 12, Road 4",
  terms: "on",
};

describe("parseCheckout", () => {
  it("home delivery: trims, normalises the mobile, keeps the locale", () => {
    expect(parseCheckout(form(delivery))).toEqual({
      ok: true,
      value: {
        locale: "bn",
        name: "Rahim Ahmed",
        phone: "01712345678",
        method: "delivery",
        address: {
          division: "dhaka",
          district: "gazipur",
          area: "Tongi",
          line: "House 12, Road 4",
        },
      },
    });
  });

  it("store pickup needs no address; email and note are optional", () => {
    const r = parseCheckout(
      form({
        name: "Karim",
        phone: "01812345678",
        method: "so_pickup",
        terms: "on",
        email: "k@x.co",
        note: "Call first",
      }),
    );
    expect(r).toEqual({
      ok: true,
      value: {
        locale: "en",
        name: "Karim",
        phone: "01812345678",
        email: "k@x.co",
        method: "so_pickup",
        note: "Call first",
      },
    });
  });

  it("errors: missing fields, bad phone and email, district outside the division, terms", () => {
    expect(parseCheckout(form({ method: "delivery" }))).toEqual({
      ok: false,
      errors: {
        name: "required",
        phone: "required",
        terms: "required",
        division: "required",
        district: "required",
        area: "required",
        line: "required",
      },
    });
    const bad = parseCheckout(
      form({
        ...delivery,
        phone: "0171234",
        email: "nope",
        "address.district": "sylhet",
        note: "x".repeat(501),
      }),
    );
    expect(bad).toEqual({
      ok: false,
      errors: { phone: "invalid", email: "invalid", district: "invalid", note: "invalid" },
    });
    expect(parseCheckout(form({ ...delivery, method: "" }))).toMatchObject({
      ok: false,
      errors: { method: "required" },
    });
  });
});

describe("delivery option and address", () => {
  it("Dhaka district is inside Dhaka; every other district is outside", () => {
    expect(deliveryCodeFor("dhaka")).toBe("delivery-dhaka");
    expect(deliveryCodeFor("gazipur")).toBe("delivery-outside-dhaka");
  });

  it("English place names for staff and couriers", () => {
    const r = parseCheckout(form(delivery));
    if (!r.ok) throw new Error("expected ok");
    expect(toShippingAddress(r.value)).toEqual({
      first_name: "Rahim Ahmed",
      phone: "01712345678",
      country_code: "bd",
      address_1: "House 12, Road 4",
      address_2: "Tongi",
      city: "Gazipur",
      province: "Dhaka",
    });
  });
});
