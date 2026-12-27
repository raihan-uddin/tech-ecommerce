import { describe, expect, it } from "vitest";
import {
  consentTextKeys,
  isPixelAddress,
  MARKETING_KEY,
  marketingGranted,
  metaEvent,
  metaPixelId,
  parseRelayBody,
  purchaseEventId,
  readMarketing,
  relayBody,
  shouldLoadPixel,
  writeMarketing,
} from "../src/lib/meta-pixel.ts";

// Meta Pixel (issue 558): only after an Accept that named Meta, only on production domains, only
// with a pixel id; product facts only. No request is made here.

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};
const domains = ["shop.test"];
const ID = "123456789012345";
const id = () => "abc-123";

describe("marketing consent", () => {
  it("is its own answer: an Accept of analytics alone is not consent to Meta", () => {
    const store = memory();
    store.setItem("tn_consent", "granted");
    expect(readMarketing(store)).toBeNull();
    writeMarketing(store, "granted");
    expect(readMarketing(store)).toBe("granted");
    writeMarketing(store, "denied");
    expect(readMarketing(store)).toBe("denied");
    store.setItem(MARKETING_KEY, "yes");
    expect(readMarketing(store)).toBeNull();
  });

  it("counts only together with the banner's own answer", () => {
    const store = memory();
    writeMarketing(store, "granted");
    expect(marketingGranted(store)).toBe(false);
    store.setItem("tn_consent", "granted");
    expect(marketingGranted(store)).toBe(true);
    store.setItem("tn_consent", "denied");
    expect(marketingGranted(store)).toBe(false);
  });

  it("blocked storage: no consent, and saving does not throw", () => {
    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(readMarketing(blocked)).toBeNull();
    expect(() => writeMarketing(blocked, "granted")).not.toThrow();
    expect(readMarketing(undefined)).toBeNull();
  });
});

describe("shouldLoadPixel", () => {
  const load = (
    id: string | null | undefined,
    href: string | null,
    m: "granted" | "denied" | null,
  ) => shouldLoadPixel(id, href, "", domains, m === "granted");

  it("loads only with an id, consent, a production host and a clean address", () => {
    expect(load(ID, "https://shop.test/", "granted")).toBe(true);
    expect(load(ID, "https://www.shop.test/bn/cart", "granted")).toBe(true);
    // No answer yet, or a rejection: nothing loads.
    expect(load(ID, "https://shop.test/", null)).toBe(false);
    expect(load(ID, "https://shop.test/", "denied")).toBe(false);
    // No id, or something that is not one.
    for (const bad of [null, undefined, "", "G-ABC123XYZ9", "12345", `${ID}"><script>`]) {
      expect(load(bad, "https://shop.test/", "granted")).toBe(false);
    }
    // Staging, previews, localhost, the server render.
    for (const origin of [
      "https://staging.shop.test/",
      "http://localhost:3000/",
      "https://shop.test.evil.example/",
      null,
    ]) {
      expect(load(ID, origin, "granted")).toBe(false);
    }
    expect(load(ID, "https://shop.test/account/login", "granted")).toBe(false);
  });

  it("the settings' id is used only when it is an id", () => {
    expect(metaPixelId({ meta_pixel_id: ID })).toBe(ID);
    for (const a of [null, undefined, {}, { meta_pixel_id: null }, { meta_pixel_id: "x" }]) {
      expect(metaPixelId(a)).toBeNull();
    }
  });

  it("the banner names what the shop runs", () => {
    expect(consentTextKeys("G-ABC123XYZ9", null)).toEqual({ text: "text", textShort: "textShort" });
    expect(consentTextKeys("G-ABC123XYZ9", ID).text).toBe("textAds");
    expect(consentTextKeys(null, ID)).toEqual({ text: "textMeta", textShort: "textMetaShort" });
  });
});

describe("isPixelAddress: where the pixel may run", () => {
  const at = (path: string, referrer = "") => isPixelAddress(`https://shop.test${path}`, referrer);

  it("the catalogue, the offers, the cart, the builder and the order confirmation, in both languages", () => {
    for (const path of [
      "/",
      "/bn",
      "/cctv-camera",
      "/bn/cctv-camera/dahua",
      "/hikvision-ipc2102-4mp",
      "/hikvision-ipc2102-4mp#reviews",
      "/hikvision-ipc2102-4mp#variant=variant_01J8Z5T7QK3M9N2P4R6S8V0WXY",
      "/cctv-camera?attr_lens=2.8+mm",
      "/?gad_source=1&gad_campaignid=21987654321&gclid=Cj0KCQ_a-b",
      "/?utm_campaign=eid_2026_12_24",
      "/brand/hikvision",
      "/campaign/eid-sale",
      "/cart",
      "/order-confirmed",
      "/package-builder/cctv",
      "/guides/best-cctv",
      "/stores/uttara",
      "/cctv-camera?brand=dahua&attr_resolution_mp=4&price_min=1000&sort=newest&page=2",
      // A click on the shop's own Meta ad.
      "/?utm_source=facebook&utm_campaign=eid+sale&utm_id=120210174512345678&fbclid=IwAR0_x-1",
    ]) {
      expect([path, at(path)]).toEqual([path, true]);
    }
  });

  it.each([
    ["the account", ["/account", "/bn/account/orders/order_01ABC", "/account/profile"]],
    ["sign-in with the phone filled in", ["/account/login?phone=01712345678", "/account/login"]],
    [
      "reset and confirm links",
      [
        "/account/reset-password?token=abc",
        "/bn/account/reset-password",
        "/account/confirm-email#token=abc",
      ],
    ],
    ["the checkout", ["/checkout", "/bn/checkout", "/checkout/payment/return"]],
    ["order tracking", ["/track-order", "/bn/track-order", "/track-order?phone=01712345678"]],
    ["a shared package", ["/b/Ab3xYz", "/bn/b/abcdef"]],
    ["search", ["/search?q=ip+camera", "/search", "/brands?q=dahua", "/help?q=refund"]],
    ["previews", ["/cms-preview/pages/1", "/bn/cms-preview/guides/2"]],
    [
      "a phone, email or unknown value anywhere else",
      [
        "/?phone=01712345678",
        "/?token=abc",
        "/?utm_content=shopper%40example.test",
        "/?utm_term=01712345678",
        "/?utm_term=%2B88+01712-345678",
        "/?utm_term=008801712345678",
        "/01712345678",
        "/shopper@example.test",
        "/shopper%40example.test",
        "/cart#token=abc",
        "/cart#variant=01712345678",
        "/cart#variant=variant_01J8Z5T7QK3M9N2P4R6S8V0WXY&token=abc",
      ],
    ],
    [
      "a disguised phone, email or token",
      [
        // Encoded twice, and a full-width @.
        "/?utm_content=shopper%2540example.test",
        "/?utm_content=shopper%EF%BC%A0example.test",
        // Bangla digits, full-width digits.
        `/?utm_term=${encodeURIComponent("০১৭১২৩৪৫৬৭৮")}`,
        `/?utm_term=${encodeURIComponent("０１７１２３４５６７８")}`,
        "/?utm_term=01712_345678",
        "/?utm_term=01712%2F345678",
        "/?utm_term=01712.345.678",
        "/?utm_term=1712345678",
        "/?fbclid=01712345678",
        "/?attr_01712345678=1",
        "/cctv-camera?attr_x=01712_345678",
        "/?utm_content=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc",
        "/?fbclid=eyJhbGciOiJIUzI1NiJ9",
        `/?utm_content=${"a".repeat(61)}`,
        "/?utm_content=%3Cscript%3E",
        "/cam-01712-345678",
        // Digits in front of the number.
        "/?utm_campaign=sms_2026_01712345678",
        "/?utm_campaign=2026-01712-345678",
        "/?utm_campaign=2026-8801712-345678",
        "/?utm_campaign=24_1712345678",
        "/x/2026-01712345678",
        "/?gad_campaignid=01712345678",
        "/?gad_campaignid=eid",
        "/?gad_source=01712345678",
      ],
    ],
    [
      "the builder's saved answers and a cart notice",
      ["/package-builder/cctv?p=abc", "/cart?skipped=1"],
    ],
  ])("not on %s", (_, paths) => {
    for (const path of paths) expect([path, at(path)]).toEqual([path, false]);
  });

  it("not after a page whose address says something about the shopper: Meta gets the referrer too", () => {
    for (const from of [
      "https://shop.test/account/login?phone=01712345678",
      "https://shop.test/account/orders/order_01ABC",
      "https://shop.test/search?q=shopper%40example.test",
      "https://shop.test/b/Ab3xYz",
      "https://shop.test/track-order",
      "https://shop.test/checkout?email=shopper%40example.test",
      "https://mail.example/read?to=shopper%40example.test",
      "https://mail.example/u/shopper%40example.test",
      "https://mail.example/u/shopper%2540example.test",
      "https://shop.test/checkout/payment/return?paymentID=TR0011abc",
      "not a url",
    ]) {
      expect([from, at("/", from)]).toEqual([from, false]);
    }
    for (const from of [
      "",
      "https://shop.test/cctv-camera?page=2",
      "https://shop.test/checkout",
      "https://shop.test/bn/checkout/payment/return",
      "https://www.google.com/",
      "https://l.facebook.com/",
    ]) {
      expect([from, at("/order-confirmed", from)]).toEqual([from, true]);
    }
  });
});

const items = [
  { item_id: "prod_1", item_name: "Hikvision 2MP Bullet", price: 3450, quantity: 2 },
  { item_id: "prod_2", item_name: "8CH DVR", price: 5200 },
];

describe("metaEvent: the shop's GA4 events as Meta standard events", () => {
  it("view_item → ViewContent, in the browser only", () => {
    expect(metaEvent("view_item", { currency: "BDT", value: 3450, items: [items[0]] }, id)).toEqual(
      {
        name: "ViewContent",
        eventId: "ViewContent.abc-123",
        server: false,
        params: {
          content_ids: ["prod_1"],
          contents: [{ id: "prod_1", quantity: 2 }],
          content_type: "product",
          value: 3450,
          currency: "BDT",
        },
      },
    );
  });

  it("add_to_cart also goes from the server", () => {
    const add = metaEvent("add_to_cart", { currency: "BDT", value: 6900, items: [items[0]] }, id)!;
    expect(add).toMatchObject({ name: "AddToCart", server: true, eventId: "AddToCart.abc-123" });
    expect(add.params).not.toHaveProperty("num_items");
  });

  it("purchase: one event id per order number, the same value as GA4", () => {
    const e = metaEvent(
      "purchase",
      { transaction_id: "1042", currency: "BDT", value: 12100, shipping: 60, items },
      id,
    )!;
    expect(e.name).toBe("Purchase");
    expect(e.eventId).toBe("purchase.1042");
    expect(e.eventId).toBe(purchaseEventId("1042"));
    expect(e.server).toBe(true);
    expect(e.params).toMatchObject({ value: 12100, currency: "BDT", num_items: 3 });
    // No order number, no event.
    expect(metaEvent("purchase", { value: 1, items }, id)).toBeNull();
  });

  it("leads and sign-up carry no product and no person", () => {
    expect(metaEvent("generate_lead", { lead_source: "contact" }, id)).toMatchObject({
      name: "Lead",
      params: {},
      server: true,
    });
    expect(metaEvent("sign_up", { method: "password" }, id)).toMatchObject({
      name: "CompleteRegistration",
      params: {},
      server: false,
    });
  });

  it("only product ids, quantities and amounts leave: no name, list or other GA4 field", () => {
    const e = metaEvent(
      "add_to_cart",
      {
        currency: "BDT",
        value: 3450,
        items: [{ ...items[0], item_brand: "Hikvision", email: "shopper@example.test" }],
        phone: "01700000000",
      },
      id,
    )!;
    const sent = JSON.stringify(e);
    for (const leak of ["Hikvision", "example.test", "01700000000", "item_name"]) {
      expect(sent).not.toContain(leak);
    }
  });

  it("search text, the checkout's events and events Meta has no use for are not sent", () => {
    for (const name of [
      "search",
      "begin_checkout",
      "add_payment_info",
      "view_item_list",
      "select_item",
      "view_cart",
      "remove_from_cart",
      "add_shipping_info",
      "login",
      "web_vitals",
      "builder_start",
      "ai_referral",
    ]) {
      expect(metaEvent(name, { items, search_term: "ip camera" }, id)).toBeNull();
    }
  });
});

describe("the relay body", () => {
  const add = metaEvent("add_to_cart", { currency: "BDT", value: 6900, items: [items[0]] }, id)!;

  it("browser-only events are not relayed", () => {
    expect(relayBody(metaEvent("view_item", { items }, id)!, "/x")).toBeNull();
  });

  it("carries the consent, the event id and the path; a purchase carries no amounts", () => {
    expect(relayBody(add, "/hikvision-2mp")).toEqual({
      consent: "granted",
      name: "AddToCart",
      id: "AddToCart.abc-123",
      path: "/hikvision-2mp",
      value: 6900,
      contents: [{ id: "prod_1", quantity: 2 }],
    });
    const purchase = metaEvent("purchase", { transaction_id: "1042", value: 12100, items }, id)!;
    expect(relayBody(purchase, "/order-confirmed")).toEqual({
      consent: "granted",
      name: "Purchase",
      id: "purchase.1042",
      path: "/order-confirmed",
    });
  });

  it("the relay accepts its own bodies and drops unknown fields", () => {
    const body = relayBody(add, "/bn/hikvision-2mp")!;
    expect(parseRelayBody(body)).toEqual(body);
    expect(parseRelayBody({ ...body, email: "shopper@example.test", em: "x" })).toEqual(body);
  });

  it("refuses a body without consent, an unknown event, a foreign path or a bad id", () => {
    const body = relayBody(add, "/x")!;
    for (const bad of [
      null,
      "text",
      { ...body, consent: "denied" },
      { ...body, consent: undefined },
      { ...body, name: "ViewContent" },
      { ...body, name: "PageView" },
      { ...body, id: "x" },
      { ...body, id: "has space in id" },
      { ...body, path: "//evil.example/x" },
      { ...body, path: "https://evil.example/x" },
      { ...body, path: "/search?q=shopper@example.test" },
      { ...body, path: "relative" },
      { ...body, path: "/checkout" },
      { ...body, path: "/b/Ab3xYz" },
      { ...body, path: "/account/orders/order_01ABC" },
    ]) {
      expect(parseRelayBody(bad)).toBeNull();
    }
  });

  it("drops amounts and items that are not plain numbers and ids", () => {
    const body = relayBody(add, "/x")!;
    expect(
      parseRelayBody({
        ...body,
        value: "6900",
        contents: [
          { id: "prod_1", quantity: 0 },
          { id: "<script>", quantity: 1 },
          { id: "prod_2", quantity: 2.9 },
        ],
      }),
    ).toEqual({
      consent: "granted",
      name: "AddToCart",
      id: body.id,
      path: "/x",
      contents: [{ id: "prod_2", quantity: 2 }],
    });
  });
});
