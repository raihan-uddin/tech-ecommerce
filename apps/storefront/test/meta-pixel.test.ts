import { describe, expect, it } from "vitest";
import {
  consentTextKeys,
  MARKETING_KEY,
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
  it("loads only with an id, consent, a production host and a page without a secret", () => {
    expect(shouldLoadPixel(ID, "shop.test", domains, "/", "granted")).toBe(true);
    expect(shouldLoadPixel(ID, "www.shop.test", domains, "/bn/cart", "granted")).toBe(true);
    // No answer yet, or a rejection: nothing loads.
    expect(shouldLoadPixel(ID, "shop.test", domains, "/", null)).toBe(false);
    expect(shouldLoadPixel(ID, "shop.test", domains, "/", "denied")).toBe(false);
    // No id, or something that is not one.
    for (const bad of [null, undefined, "", "G-ABC123XYZ9", "12345", `${ID}"><script>`]) {
      expect(shouldLoadPixel(bad, "shop.test", domains, "/", "granted")).toBe(false);
    }
    // Staging, previews, localhost.
    for (const host of ["staging.shop.test", "localhost:3000", "shop.test.evil.example", null]) {
      expect(shouldLoadPixel(ID, host, domains, "/", "granted")).toBe(false);
    }
    // The password reset and email confirmation pages carry a token in their URL.
    for (const path of ["/account/reset-password", "/bn/account/confirm-email"]) {
      expect(shouldLoadPixel(ID, "shop.test", domains, path, "granted")).toBe(false);
    }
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

  it("add_to_cart and begin_checkout also go from the server", () => {
    const add = metaEvent("add_to_cart", { currency: "BDT", value: 6900, items: [items[0]] }, id)!;
    expect(add).toMatchObject({ name: "AddToCart", server: true, eventId: "AddToCart.abc-123" });
    expect(add.params).not.toHaveProperty("num_items");
    const checkout = metaEvent("begin_checkout", { currency: "BDT", value: 12100, items }, id)!;
    expect(checkout).toMatchObject({ name: "InitiateCheckout", server: true });
    expect(checkout.params).toEqual({
      content_ids: ["prod_1", "prod_2"],
      contents: [
        { id: "prod_1", quantity: 2 },
        { id: "prod_2", quantity: 1 },
      ],
      num_items: 3,
      value: 12100,
      currency: "BDT",
    });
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

  it("search, leads and sign-up carry no product and no person", () => {
    expect(metaEvent("search", { search_term: "ip camera" }, id)).toMatchObject({
      name: "Search",
      params: { search_string: "ip camera" },
      server: false,
    });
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

  it("events Meta has no standard event for are not sent", () => {
    for (const name of [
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
      expect(metaEvent(name, { items }, id)).toBeNull();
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
