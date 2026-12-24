import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addedItem,
  authEventValue,
  cartParams,
  categoryParams,
  itemFromCard,
  itemFromProduct,
  lineChangeEvent,
  LIST_MAX,
  localeFreePath,
  parseAuthEvent,
  purchaseOnceKey,
  purchaseParams,
  searchEventParams,
  selectItemParams,
  viewItemListParams,
} from "../src/lib/analytics.ts";
import type { CartLineView } from "../src/lib/cart-view.ts";
import type { CardProduct } from "../src/lib/catalog/products.ts";

const card = (over: Partial<CardProduct> = {}): CardProduct => ({
  id: "prod_1",
  path: "/hikvision-ds-2cd1023g2",
  title: "Hikvision  DS-2CD1023G2 2MP Bullet",
  image: null,
  price: 3450,
  stock: "in_stock",
  specs: [],
  noindex: false,
  perMetre: false,
  featured: false,
  createdAt: "2026-12-01T00:00:00Z",
  ...over,
});

const line = (over: Partial<CartLineView> = {}): CartLineView => ({
  id: "cali_1",
  variantId: "variant_1",
  productId: "prod_1",
  title: "Hikvision DS-2CD1023G2",
  unitPrice: 3450,
  quantity: 2,
  total: 6900,
  ...over,
});

describe("item builders (issue 552)", () => {
  it("a card: product id (the feed's id), tidy name, list and position, price", () => {
    expect(itemFromCard(card(), { id: "category", name: "IP cameras" }, 3)).toEqual({
      item_id: "prod_1",
      item_name: "Hikvision DS-2CD1023G2 2MP Bullet",
      item_list_id: "category",
      item_list_name: "IP cameras",
      index: 3,
      price: 3450,
    });
  });

  it("a call-for-price card has no price field", () => {
    // A Bangla name on the card is reported under the English one (issue 1714).
    expect(itemFromCard(card({ title: "ক্যামেরা", titleEn: "Camera" })).item_name).toBe("Camera");
    expect(itemFromCard(card({ price: null }))).toEqual({
      item_id: "prod_1",
      item_name: "Hikvision DS-2CD1023G2 2MP Bullet",
    });
  });

  it("the product page: brand and up to five category levels, top first", () => {
    expect(
      itemFromProduct({
        id: "prod_1",
        title: "Camera",
        brand: "Hikvision",
        categories: ["CCTV", "IP cameras", "", "Bullet", "4", "5", "6"],
        price: 3450,
      }),
    ).toEqual({
      item_id: "prod_1",
      item_name: "Camera",
      item_brand: "Hikvision",
      item_category: "CCTV",
      item_category2: "IP cameras",
      item_category3: "Bullet",
      item_category4: "4",
      item_category5: "5",
      price: 3450,
    });
    expect(categoryParams(undefined)).toEqual({});
  });
});

describe("list events", () => {
  it("view_item_list carries at most LIST_MAX cards, each with its index", () => {
    const products = Array.from({ length: LIST_MAX + 5 }, (_, i) => card({ id: `p${i}` }));
    const params = viewItemListParams(products, { id: "search", name: "Search results" });
    expect(params.item_list_id).toBe("search");
    // Item prices are read in the event's currency (GA4 reference: view_item_list).
    expect(params.currency).toBe("BDT");
    expect(params.items).toHaveLength(LIST_MAX);
    expect(params.items[4]).toMatchObject({ item_id: "p4", index: 4, item_list_id: "search" });
  });

  it("select_item is the one card with the list", () => {
    const item = itemFromCard(card(), { id: "deals", name: "Flash deals" }, 0);
    expect(selectItemParams(item, { id: "deals", name: "Flash deals" })).toEqual({
      currency: "BDT",
      item_list_id: "deals",
      item_list_name: "Flash deals",
      items: [item],
    });
  });

  it("a card link matches with or without /bn and a trailing slash", () => {
    expect(localeFreePath("/bn/hikvision-ds-2cd1023g2/")).toBe("/hikvision-ds-2cd1023g2");
    expect(localeFreePath("/hikvision-ds-2cd1023g2")).toBe("/hikvision-ds-2cd1023g2");
    expect(localeFreePath("/bn")).toBe("/");
    expect(localeFreePath("/bnx")).toBe("/bnx");
  });
});

describe("cart events", () => {
  it("add_to_cart counts only what this add added to the line", () => {
    const cart = { items: [line({ quantity: 5 })] };
    expect(addedItem(cart, { lineId: "cali_1", previousQuantity: 3 })).toMatchObject({
      item_id: "prod_1",
      quantity: 2,
      price: 3450,
    });
    expect(addedItem(cart, undefined)).toBeNull();
    expect(addedItem(cart, { lineId: "other", previousQuantity: 0 })).toBeNull();
    expect(addedItem(cart, { lineId: "cali_1", previousQuantity: 5 })).toBeNull();
  });

  it("a quantity change is an add or a removal of the difference; equal is nothing", () => {
    expect(lineChangeEvent(line(), 2, 5)).toEqual({
      name: "add_to_cart",
      params: {
        currency: "BDT",
        value: 10350,
        items: [expect.objectContaining({ quantity: 3 })],
      },
    });
    expect(lineChangeEvent(line(), 2, 0)).toMatchObject({
      name: "remove_from_cart",
      params: { value: 6900, items: [expect.objectContaining({ quantity: 2 })] },
    });
    expect(lineChangeEvent(line(), 2, 2)).toBeNull();
  });

  it("view_cart and checkout: the cart's own value (after the coupon) and the code", () => {
    expect(
      cartParams({
        items: [line(), line({ id: "cali_2", productId: "prod_2" })],
        subtotal: 13000,
        coupon: "EID10",
      }),
    ).toEqual({
      currency: "BDT",
      value: 13000,
      coupon: "EID10",
      items: [
        expect.objectContaining({ item_id: "prod_1", quantity: 2 }),
        expect.objectContaining({ item_id: "prod_2", quantity: 2 }),
      ],
    });
    expect(cartParams({ items: [], subtotal: 0 })).not.toHaveProperty("coupon");
  });
});

describe("purchase (server-confirmed)", () => {
  const order = {
    id: "order_01",
    display_id: 1042,
    item_total: 7135,
    shipping_total: 120,
    tax_total: 0,
  };
  const items = [
    {
      product_id: "prod_1",
      variant_id: "variant_1",
      product_title: "Camera",
      variant_title: "Default",
      unit_price: 3450,
      quantity: 2,
    },
  ];

  it("uses the order number, the items after the coupon without the payment fee, and shipping", () => {
    expect(purchaseParams(order, { items, coupon: "EID10", fee: 235 })).toEqual({
      transaction_id: "1042",
      currency: "BDT",
      value: 6900,
      shipping: 120,
      coupon: "EID10",
      items: [{ item_id: "prod_1", item_name: "Camera", price: 3450, quantity: 2 }],
    });
  });

  it("falls back to the order id and the lines' sum; the once key is per order", () => {
    const p = purchaseParams({ id: "order_01" }, { items });
    expect(p.transaction_id).toBe("order_01");
    expect(p.value).toBe(6900);
    expect(purchaseOnceKey("1042")).toBe("purchase:1042");
  });
});

describe("search", () => {
  it("sends the trimmed term, capped at 100 characters", () => {
    expect(searchEventParams("  hikvision   2mp ")).toEqual({ search_term: "hikvision 2mp" });
    expect(searchEventParams("x".repeat(150))?.search_term).toHaveLength(100);
  });

  it("never a phone number, an email or an empty query", () => {
    expect(searchEventParams("01712-345678")).toBeNull();
    expect(searchEventParams("+880 1712 345678")).toBeNull();
    expect(searchEventParams("someone@example.com")).toBeNull();
    expect(searchEventParams("   ")).toBeNull();
    expect(searchEventParams(undefined)).toBeNull();
    // Model numbers with a few digits are fine.
    expect(searchEventParams("DS-2CD1023G2-LIU")).not.toBeNull();
  });
});

describe("sign_up / login marker", () => {
  it("round-trips the event and method; anything else is ignored", () => {
    expect(parseAuthEvent(authEventValue("sign_up", "google"))).toEqual({
      name: "sign_up",
      params: { method: "google" },
    });
    expect(parseAuthEvent("login.password")).toEqual({
      name: "login",
      params: { method: "password" },
    });
    expect(parseAuthEvent("login.facebook")).toBeNull();
    expect(parseAuthEvent("purchase.password")).toBeNull();
    expect(parseAuthEvent(undefined)).toBeNull();
  });
});

describe("track: queue and once (components/analytics/track.ts)", () => {
  const store = new Map<string, string>();
  let gtag: ReturnType<typeof vi.fn>;
  const win: Record<string, unknown> = {};

  beforeEach(() => {
    store.clear();
    gtag = vi.fn();
    for (const k of Object.keys(win)) delete win[k];
    Object.assign(win, {
      location: { pathname: "/hikvision-ds-2cd1023g2" },
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    });
    vi.stubGlobal("window", win);
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());

  const load = () => import("../src/components/analytics/track.ts");

  it("waits for gtag, then sends this page's events in order", async () => {
    const { track, flushTracked } = await load();
    track("view_item", { a: 1 });
    track("search", { b: 2 });
    expect(gtag).not.toHaveBeenCalled();
    win.gtag = gtag;
    flushTracked();
    expect(gtag.mock.calls).toEqual([
      ["event", "view_item", { a: 1 }],
      ["event", "search", { b: 2 }],
    ]);
    track("add_to_cart", { c: 3 });
    expect(gtag).toHaveBeenLastCalledWith("event", "add_to_cart", { c: 3 });
  });

  it("drops events from an earlier page: only this page's wait for gtag", async () => {
    const { track, flushTracked } = await load();
    track("view_item", { old: true });
    (win.location as { pathname: string }).pathname = "/cart";
    track("view_cart", { now: true });
    win.gtag = gtag;
    flushTracked();
    expect(gtag.mock.calls).toEqual([["event", "view_cart", { now: true }]]);
  });

  it("purchase goes out once per order, also after a reload", async () => {
    const { track, flushTracked } = await load();
    win.gtag = gtag;
    flushTracked();
    track("purchase", { transaction_id: "1042" }, "purchase:1042");
    track("purchase", { transaction_id: "1042" }, "purchase:1042");
    expect(gtag).toHaveBeenCalledTimes(1);
    // A reload: the same browser storage, nothing sent twice.
    delete win.__tnGaReady;
    delete win.__tnGaQueue;
    vi.resetModules();
    const again = await load();
    again.flushTracked();
    again.track("purchase", { transaction_id: "1042" }, "purchase:1042");
    expect(gtag).toHaveBeenCalledTimes(1);
    again.track("purchase", { transaction_id: "1043" }, "purchase:1043");
    expect(gtag).toHaveBeenCalledTimes(2);
  });
});
