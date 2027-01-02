import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };
import {
  checkoutHelp,
  deliveryCodeFor,
  failedCheckoutDefaults,
  failedPayment,
  gatewayPayment,
  groupPayments,
  isGatewayPage,
  openPaymentUrl,
  isPaymentCode,
  nameError,
  ONLINE_PAYMENTS,
  onlinePaymentCode,
  parseCheckout,
  PAYMENT_GROUP,
  PICKUP_OFF,
  tidyName,
  tooLong,
  toShippingAddress,
  type PaymentCode,
} from "../src/lib/checkout.ts";

describe("payment methods", () => {
  it("knows the launch methods and the online gateways, nothing else", () => {
    for (const code of ["cod", "showroom", "sslcommerz", "bkash", "nagad"]) {
      expect(isPaymentCode(code)).toBe(true);
    }
    for (const code of ["", "rocket", "toString", "constructor"]) {
      expect(isPaymentCode(code)).toBe(false);
    }
  });

  it("sends the shopper to https pages only, and to Nagad's plain-http test page", () => {
    expect(isGatewayPage("https://pay.example.test/x")).toBe(true);
    expect(isGatewayPage("http://sandbox.mynagad.com:10060/check-out/REF")).toBe(true);
    for (const url of [
      "http://pay.example.test/x",
      "http://sandbox.mynagad.com.evil.test/x",
      "http://api.mynagad.com/x",
      "http://sandbox.mynagad.com:10060@evil.test/",
      "https://",
      "javascript:alert(1)",
      undefined,
    ]) {
      expect(isGatewayPage(url)).toBe(false);
    }
  });

  it("only gateway providers are online payments", () => {
    expect(onlinePaymentCode("pp_sslcommerz_default")).toBe("sslcommerz");
    expect(onlinePaymentCode("pp_bkash_default")).toBe("bkash");
    expect(onlinePaymentCode("pp_nagad_default")).toBe("nagad");
    for (const id of ["pp_system_default", "pp_showroom_default", "toString", "__proto__", ""]) {
      expect(onlinePaymentCode(id)).toBeUndefined();
    }
  });

  it("every method has a name and a line of text in both languages", () => {
    for (const code of ["cod", "showroom", ...Object.values(ONLINE_PAYMENTS)]) {
      for (const messages of [en, bn]) {
        const checkout = messages.checkout as Record<string, unknown>;
        expect(checkout[code]).toBeTruthy();
        expect(checkout[`${code}Text`]).toBeTruthy();
      }
    }
  });
});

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

describe("openPaymentUrl", () => {
  const cart = (url: unknown, status = "pending", provider_id = "pp_nagad_default") => ({
    payment_collection: {
      payment_sessions: [{ provider_id, status, data: { redirect_url: url } }],
    },
  });

  it("the page the shopper was sent to first, Nagad's test system included", () => {
    for (const url of [
      "https://pay.example.test/x",
      "http://sandbox.mynagad.com:10060/check-out/REF",
    ]) {
      expect(openPaymentUrl(cart(url))).toBe(url);
    }
  });

  it("no page: another address, a finished payment, cash on delivery, no payment", () => {
    const url = "https://pay.example.test/x";
    expect(openPaymentUrl(cart("http://pay.example.test/x"))).toBeUndefined();
    expect(openPaymentUrl(cart(url, "canceled"))).toBeUndefined();
    expect(openPaymentUrl(cart(url, "pending", "pp_system_default"))).toBeUndefined();
    expect(openPaymentUrl({})).toBeUndefined();
  });
});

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

describe("help card", () => {
  it("shows the shop's hotline and hours; without a hotline there is no card", () => {
    expect(checkoutHelp({ hotline: "01700-000000", support: { hours: "Sat-Thu 10-8" } })).toEqual({
      phone: "01700-000000",
      hours: "Sat-Thu 10-8",
    });
    expect(checkoutHelp({ hotline: "01700-000000" })).toEqual({
      phone: "01700-000000",
      hours: undefined,
    });
    for (const none of [null, undefined, {}, { hotline: "" }, { support: { hours: "10-8" } }]) {
      expect(checkoutHelp(none)).toBeUndefined();
    }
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

describe("payment groups", () => {
  const shape = (...codes: PaymentCode[]) =>
    groupPayments(codes.map((code) => ({ code }))).map((g) => [
      g.group,
      ...g.options.map((o) => o.code),
    ]);

  it("keeps the admin order inside a group and between groups", () => {
    expect(shape("cod", "sslcommerz", "bkash")).toEqual([
      ["later", "cod"],
      ["card", "sslcommerz"],
      ["wallet", "bkash"],
    ]);
    // Staff put bKash first: its group leads, so bKash is still the default method.
    expect(shape("bkash", "showroom", "sslcommerz", "cod")).toEqual([
      ["wallet", "bkash"],
      ["later", "showroom", "cod"],
      ["card", "sslcommerz"],
    ]);
    expect(shape()).toEqual([]);
  });

  it("every method has a group, and every group a name and a note in both languages", () => {
    for (const code of ["cod", "showroom", ...Object.values(ONLINE_PAYMENTS)] as PaymentCode[]) {
      const group = PAYMENT_GROUP[code];
      for (const messages of [en, bn]) {
        expect(messages.checkout.paymentGroup[group]).toBeTruthy();
        expect(messages.checkout.paymentGroupHint[group]).toBeTruthy();
      }
    }
  });
});

describe("gatewayPayment", () => {
  const cart = (sessions: [string, string][], completed = false) => ({
    completed_at: completed ? "2026-12-08T00:00:00Z" : null,
    payment_collection: {
      payment_sessions: sessions.map(([provider_id, status]) => ({ provider_id, status })),
    },
  });

  it("is null for a cart that never went to a gateway", () => {
    expect(gatewayPayment({})).toBeNull();
    expect(gatewayPayment({ payment_collection: null })).toBeNull();
    expect(gatewayPayment(cart([["pp_system_default", "pending"]]))).toBeNull();
  });

  it("is pending until the gateway says no, for either provider", () => {
    for (const provider of Object.keys(ONLINE_PAYMENTS)) {
      expect(gatewayPayment(cart([[provider, "pending"]]))).toBe("pending");
      // The money is there: never "failed", which offers to pay again.
      expect(gatewayPayment(cart([[provider, "authorized"]]))).toBe("pending");
      // Paid, but the order is not placed yet: the backend still holds the cart.
      expect(gatewayPayment(cart([[provider, "captured"]]))).toBe("pending");
      expect(gatewayPayment(cart([[provider, "error"]]))).toBe("failed");
      expect(gatewayPayment(cart([[provider, "canceled"]]))).toBe("failed");
      // A completed cart is never "failed": its order exists.
      expect(gatewayPayment(cart([[provider, "captured"]], true))).toBe("pending");
    }
  });
});

describe("failedPayment (issue 2265)", () => {
  it("is the gateway's method and amount, or nothing for a cart that never went to one", () => {
    const cart = (provider_id: string) => ({
      payment_collection: { payment_sessions: [{ provider_id, amount: 3260 }] },
    });
    expect(failedPayment(cart("pp_bkash_default"))).toEqual({ code: "bkash", amount: 3260 });
    const told = (failed_reason: unknown) => {
      const [session] = cart("pp_bkash_default").payment_collection.payment_sessions;
      const payment_sessions = [{ ...session!, data: { failed_reason } }];
      return failedPayment({ payment_collection: { payment_sessions } })?.reason;
    };
    // The backend says which it was, when the gateway told it (issue 2267).
    expect(["cancelled", "failed", null, "other"].map(told)).toEqual([
      "cancelled",
      "failed",
      undefined,
      undefined,
    ]);
    expect(failedPayment(cart("pp_system_default"))).toBeUndefined();
    expect(failedPayment({ payment_collection: null })).toBeUndefined();
  });
});

describe("failedCheckoutDefaults", () => {
  const choices = [
    { id: "so_dhaka", pickup: false },
    { id: "so_pickup", pickup: true },
  ];
  const input = {
    locale: "en" as const,
    name: "Rahim Ahmed",
    phone: "01712345678",
    email: "rahim@example.com",
    method: "delivery",
    address: { division: "dhaka", district: "gazipur", area: "Tongi", line: "House 12, Road 4" },
    note: "Call first",
  };

  it("gives back what place order saved on the cart, the delivery choice and the refused method", () => {
    const cart = {
      email: input.email,
      metadata: { locale: "en", note: input.note },
      // Saved in English whatever the shopper's language: read back to the form's own ids.
      shipping_address: toShippingAddress(input),
      shipping_methods: [{ shipping_option_id: "so_dhaka" }],
      payment_collection: {
        payment_sessions: [{ provider_id: "pp_bkash_default", status: "error" }],
      },
    };
    expect(failedCheckoutDefaults(cart, choices)).toEqual({
      name: input.name,
      phone: input.phone,
      email: input.email,
      note: input.note,
      address: input.address,
      method: "delivery",
      payment: "bkash",
    });
  });

  it("store pickup: the option itself, and no address", () => {
    const cart = {
      shipping_address: toShippingAddress({
        locale: "en",
        name: input.name,
        phone: input.phone,
        method: "so_pickup",
      }),
      shipping_methods: [{ shipping_option_id: "so_pickup" }],
    };
    expect(failedCheckoutDefaults(cart, choices)).toEqual({
      name: input.name,
      phone: input.phone,
      method: "so_pickup",
    });
  });

  it("leaves out what the cart does not hold or what is no longer offered", () => {
    expect(failedCheckoutDefaults({}, choices)).toEqual({});
    expect(
      failedCheckoutDefaults(
        {
          email: null,
          metadata: { note: "" },
          // A district that is not in that division is not an address the form can show.
          shipping_address: { first_name: "Rahim", city: "Sylhet", province: "Dhaka" },
          shipping_methods: [{ shipping_option_id: "so_gone" }],
          payment_collection: {
            payment_sessions: [
              { provider_id: "pp_system_default", status: "error" },
              { provider_id: "pp_sslcommerz_default", status: "pending" },
            ],
          },
        },
        choices,
      ),
    ).toEqual({ name: "Rahim" });
  });
});

describe("a long address (issue 2503)", () => {
  const line = "বাড়ি ".repeat(30).trimEnd();
  const fits = line.padEnd(200, "১");
  it("200 characters fit, in Bangla too, and go to the order whole", () => {
    const r = parseCheckout(form({ ...delivery, "address.line": fits, "address.area": fits }));
    expect(r).toMatchObject({ ok: true, value: { address: { line: fits, area: fits } } });
  });
  it("one more is refused at its field, never cut", () => {
    for (const field of ["line", "area"]) {
      expect(parseCheckout(form({ ...delivery, [`address.${field}`]: `${fits}া` }))).toEqual({
        ok: false,
        errors: { [field]: "long" },
      });
    }
  });
  it("names the limit in both languages", () => {
    expect([tooLong("name"), tooLong("line"), tooLong("area")]).toEqual([
      { max: "60" },
      { max: "200" },
      { max: "200" },
    ]);
    for (const m of [en, bn]) expect(m.checkout.tooLong).toContain("{max}");
  });
});

describe("name checks (issue 1283)", () => {
  it.each(["রহিম উদ্দিন", "Md Ali", "Rahim", "Md. Ali", "Md.Ali", "O'Brien-Khan"])(
    "accepts %s",
    (n) => expect(nameError(tidyName(n))).toBeUndefined(),
  );
  it.each(["12345", "a", "visit http://x.com", "www.shop", "buy at deals.com", "1 2"])(
    "rejects %s",
    (n) => expect(nameError(tidyName(n))).toBe("invalid"),
  );
  // Counted as the backend counts: every vowel sign is a character. "রহিমা" is 5, not 3.
  const bangla = "রহিমা ".repeat(10).trim();
  it("says that a name over 60 characters is too long (issue 2503)", () => {
    expect(bangla).toHaveLength(59);
    expect(nameError(`${bangla}র`)).toBeUndefined();
    expect(nameError(`${bangla}রা`)).toBe("long");
    // Spaces that are tidied away do not count, and nothing after them is cut.
    expect(parseCheckout(form({ ...delivery, name: `Md${" ".repeat(300)}Ali` }))).toMatchObject({
      value: { name: "Md Ali" },
    });
    expect(parseCheckout(form({ ...delivery, name: `${bangla}রা` }))).toEqual({
      ok: false,
      errors: { name: "long" },
    });
  });
  it("asks for a name when it is blank", () => expect(nameError(tidyName("   "))).toBe("required"));
  it("collapses repeated spaces, and the server action uses the same rules", () => {
    expect(tidyName("  Md   Ali  ")).toBe("Md Ali");
    expect(parseCheckout(form({ ...delivery, name: "Md   Ali" }))).toMatchObject({
      ok: true,
      value: { name: "Md Ali" },
    });
    expect(parseCheckout(form({ ...delivery, name: "12345" }))).toMatchObject({
      ok: false,
      errors: { name: "invalid" },
    });
  });
});

describe("store pickup switched off (issue 1462)", () => {
  it("recognises the backend's refusal, whose text is English only", () => {
    const source = readFileSync(
      new URL("../../backend/src/lib/store-pickup.ts", import.meta.url),
      "utf8",
    );
    const refusal = /export const PICKUP_OFF = "([^"]+)"/.exec(source)?.[1];
    expect(refusal).toBeTruthy();
    expect(PICKUP_OFF.test(refusal!)).toBe(true);
    expect(PICKUP_OFF.test("Store pickup")).toBe(false);
  });
  it("checkout says it in both languages", () => {
    expect(en.checkout.pickupOff).toMatch(/home delivery/i);
    expect(bn.checkout.pickupOff).toMatch(/হোম ডেলিভারি/);
    expect(bn.checkout.pickupOff).not.toBe(en.checkout.pickupOff);
  });
});
