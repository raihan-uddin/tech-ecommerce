import { describe, expect, it } from "vitest";
import {
  addressLabel,
  addressText,
  storedAddressText,
  parseAddress,
  toCustomerAddress,
  toSavedAddress,
} from "../src/lib/addresses.ts";
import { toShippingAddress } from "../src/lib/checkout.ts";

// Address book rules (#222): the same checks and the same Medusa fields as the checkout.

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const valid = {
  name: " Rahim Ahmed ",
  phone: "+880 1712-345678",
  "address.division": "chattogram",
  "address.district": "chattogram",
  "address.area": "Agrabad",
  "address.line": "Level 7",
  label: "office",
  default: "on",
};

describe("parseAddress", () => {
  it("normalises a valid address", () => {
    expect(parseAddress(form(valid))).toEqual({
      ok: true,
      value: {
        name: "Rahim Ahmed",
        phone: "01712345678",
        division: "chattogram",
        district: "chattogram",
        area: "Agrabad",
        line: "Level 7",
        label: "office",
        isDefault: true,
      },
    });
  });

  it("runs of spaces in the name become one, as at checkout (issue 2507)", () => {
    expect(parseAddress(form({ ...valid, name: " রহিমা \u00a0  বেগম " }))).toMatchObject({
      ok: true,
      value: { name: "রহিমা বেগম" },
    });
  });

  it("reports every missing field, a bad number and a district of another division", () => {
    expect(parseAddress(form({}))).toEqual({
      ok: false,
      errors: {
        name: "required",
        phone: "required",
        division: "required",
        district: "required",
        area: "required",
        line: "required",
      },
    });
    expect(parseAddress(form({ ...valid, phone: "0171", "address.division": "dhaka" }))).toEqual({
      ok: false,
      errors: { phone: "invalid", district: "invalid" },
    });
  });

  it("longer than the checkout takes: refused at its field, never cut (issue 2503)", () => {
    const name = "রহিমা ".repeat(10).trim();
    const text = "বাড়ি ".repeat(30).trimEnd().padEnd(200, "১");
    const most = { name: `${name}র`, "address.area": text, "address.line": text };
    expect(parseAddress(form({ ...valid, ...most }))).toMatchObject({
      ok: true,
      value: { name: `${name}র`, area: text, line: text },
    });
    const over = Object.fromEntries(Object.entries(most).map(([k, v]) => [k, `${v}া`]));
    expect(parseAddress(form({ ...valid, ...over }))).toEqual({
      ok: false,
      errors: { name: "long", area: "long", line: "long" },
    });
  });

  it("falls back to Home for an unknown label and to not-default", () => {
    const parsed = parseAddress(form({ ...valid, label: "<script>", default: "" }));
    expect(parsed.ok && [parsed.value.label, parsed.value.isDefault]).toEqual(["home", false]);
  });
});

describe("storedAddressText (order pages, issue 800)", () => {
  const order = {
    address_1: "বাড়ি ৪, কিউএ রোড",
    address_2: "সদর",
    city: "Brahmanbaria",
    province: "Chattogram",
  };

  it("district and division in the page's language", () => {
    expect(storedAddressText(order, "bn")).toBe("বাড়ি ৪, কিউএ রোড, সদর, ব্রাহ্মণবাড়িয়া, চট্টগ্রাম");
    expect(storedAddressText(order, "en")).toBe("বাড়ি ৪, কিউএ রোড, সদর, Brahmanbaria, Chattogram");
  });

  it("Dhaka once; unknown places and missing parts as stored", () => {
    expect(
      storedAddressText({ address_1: "House 1", city: "Dhaka", province: "Dhaka" }, "bn"),
    ).toBe("House 1, ঢাকা");
    expect(storedAddressText({ address_1: "House 1", city: "Elsewhere" }, "bn")).toBe(
      "House 1, Elsewhere",
    );
  });
});

describe("Medusa mapping", () => {
  const parsed = parseAddress(form(valid));
  if (!parsed.ok) throw new Error("fixture must be valid");
  const body = toCustomerAddress(parsed.value);

  it("writes the fields the checkout writes on an order", () => {
    const { name, phone, division, district, area, line } = parsed.value;
    const shipping = toShippingAddress({
      locale: "en",
      name,
      phone,
      method: "delivery",
      address: { division, district, area, line },
    });
    expect(body).toMatchObject(shipping);
    expect(body).toMatchObject({ address_name: "office", is_default_shipping: true });
  });

  it("reads its own addresses back, with the ids the form needs", () => {
    const saved = toSavedAddress({ id: "addr_1", ...body });
    expect(saved).toEqual({
      id: "addr_1",
      label: "office",
      isDefault: true,
      name: "Rahim Ahmed",
      phone: "01712345678",
      line: "Level 7",
      area: "Agrabad",
      division: "chattogram",
      district: "chattogram",
      city: "Chattogram",
      province: "Chattogram",
    });
    // Place names in the page's language; a district named like its division is said once.
    expect(addressText(saved, "en")).toBe("Level 7, Agrabad, Chattogram");
    expect(addressText(saved, "bn")).toBe("Level 7, Agrabad, চট্টগ্রাম");
  });

  it("shows an address with unknown place names as stored", () => {
    const saved = toSavedAddress({
      id: "addr_2",
      first_name: "Rahim",
      last_name: "Ahmed",
      address_1: "House 1",
      city: "Somewhere",
      province: "Elsewhere",
      address_name: "warehouse",
    });
    expect(saved).toMatchObject({ name: "Rahim Ahmed", label: "other", isDefault: false });
    expect(addressLabel("Home")).toBe("home");
    expect(addressLabel(" Office ")).toBe("office");
    expect(addressLabel("HOME")).toBe("home");
    expect(saved.division).toBeUndefined();
    expect(addressText(saved, "bn")).toBe("House 1, Somewhere, Elsewhere");
  });
});
