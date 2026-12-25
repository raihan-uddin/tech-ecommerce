import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Ids from cookies, forms and addresses are checked for their form before they are used.

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => jar.set(name, value),
    delete: (name: string) => jar.delete(name),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("next/cache", () => ({ refresh: () => undefined, unstable_cache: <T>(fn: T) => fn }));

let calls: string[] = [];
beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  process.env.MEDUSA_PUBLISHABLE_KEY = "pk_test";
  calls = [];
  jar.clear();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    const { pathname } = new URL(request ? request.url : String(input));
    calls.push(`${request?.method ?? init?.method ?? "GET"} ${pathname}`);
    return Response.json({
      token: "t",
      regions: [{ id: "reg_1", currency_code: "bdt", countries: [{ iso_2: "bd" }] }],
      cart: { id: "cart_new", items: [], currency_code: "bdt" },
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const { isId } = await import("../src/lib/id.ts");
const { backendPath, backendUrl } = await import("../src/lib/backend-path.ts");
const { medusa } = await import("../src/lib/medusa.ts");
const { cartId, getCart } = await import("../src/lib/cart.ts");
const { usableCart } = await import("../src/lib/cart-session.ts");
const cart = await import("../src/lib/actions/cart.ts");
const { confirmPayment } = await import("../src/lib/actions/checkout.ts");
const { startSession } = await import("../src/lib/auth-session.ts");
const { parseOrderCookie } = await import("../src/lib/order.ts");
const { postCancel } = await import("../src/lib/order-cancel.ts");
const { getReturnInfo, postReturnRequest } = await import("../src/lib/order-return.ts");
const { deleteAddress } = await import("../src/lib/actions/account.ts");
const { addSavedPackage } = await import("../src/lib/actions/builder-account.ts");
const { addToWishlist, removeFromWishlist, setWishlistPriceAlert } =
  await import("../src/lib/actions/wishlist.ts");
const { GET: renew } = await import("../src/app/api/cart/renew/route.ts");
const { GET: summary } = await import("../src/app/api/cart/summary/route.ts");
const { GET: quotationPdf } = await import("../src/app/api/account/quotations/[id]/pdf/route.ts");
const { GET: invoicePdf } = await import("../src/app/api/account/orders/[id]/invoice/route.ts");

const NOT_IDS = [
  "",
  "a b",
  "a/b",
  "..",
  "a.b",
  "a?b",
  "a#b",
  "a%b",
  "a\nb",
  "আইডি",
  "x".repeat(65),
];
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const redirected = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { to?: string }) => e.to ?? Promise.reject(e),
  );

it("an id is letters, digits, _ and -, up to 64", () => {
  for (const id of ["cart_01ABC", "cali-1", "x".repeat(64)]) expect(isId(id)).toBe(true);
  for (const id of [...NOT_IDS, null, undefined, 1, {}, ["cart_1"]]) expect(isId(id)).toBe(false);
});

describe.each(NOT_IDS)("a cart cookie that holds no id (%j) is no cart", (value) => {
  beforeEach(() => void jar.set("tn_cart", value));

  it("read, changed, renewed or paid: nothing is asked for it", async () => {
    expect(await cartId()).toBeUndefined();
    expect(await getCart()).toBeNull();
    const line = form({ line_id: "cali_1", quantity: "2" });
    expect((await cart.updateLine({ status: "idle" }, line)).status).toBe("error");
    expect((await cart.removeLine({ status: "idle" }, line)).status).toBe("error");
    const pkg = form({ package_id: "pkg_0123456789" });
    expect((await cart.removePackage({ status: "idle" }, pkg)).status).toBe("error");
    expect((await cart.clearCart()).status).toBe("idle");
    expect((await cart.applyCoupon("SAVE10")).status).toBe("error");
    expect(await confirmPayment("en")).toEqual({ status: "none" });
    const url = new URL("http://shop.test/api/cart/renew?page=cart&locale=en");
    expect(await redirected(renew({ nextUrl: url } as Parameters<typeof renew>[0]))).toBe("/cart");
    expect(await (await summary()).json()).toEqual({ count: 0, subtotal: 0 });
    expect(calls).toEqual([]);
  });

  it("adding starts a new cart; signing in takes none along", async () => {
    expect(await usableCart({})).toBe("cart_new");
    expect(calls).toContain("POST /store/carts");
    jar.set("tn_cart", value);
    calls = [];
    const item = form({ variant_id: "variant_1", quantity: "1" });
    expect((await cart.addToCart({ status: "idle" }, item)).status).toBe("added");
    expect(calls.at(-1)).toBe("POST /store/carts/cart_new/line-items");
    jar.set("tn_cart", value);
    calls = [];
    await startSession("token", {});
    expect(calls).toEqual([]);
  });
});

describe.each(NOT_IDS)("%j where an id belongs", (value) => {
  it("is refused before anything is asked", async () => {
    jar.set("tn_cart", "cart_1");
    jar.set("tn_auth", "token");
    const line = form({ line_id: value, quantity: "2" });
    expect((await cart.updateLine({ status: "idle" }, line)).status).toBe("error");
    expect((await cart.removeLine({ status: "idle" }, line)).status).toBe("error");
    const pkg = form({ package_id: value });
    expect((await cart.removePackage({ status: "idle" }, pkg)).status).toBe("error");
    expect(parseOrderCookie(`${value}:delivery`)).toBeNull();
    expect((await postCancel(value, {}, null)).status).toBe("notFound");
    expect(await getReturnInfo(value, {})).toBeNull();
    const body = {} as Parameters<typeof postReturnRequest>[2];
    expect((await postReturnRequest(value, {}, body)).status).toBe("notFound");
    await redirected(deleteAddress(form({ id: value })));
    await redirected(addSavedPackage(form({ id: value })));
    expect(await addToWishlist([value])).toEqual({ error: "missing" });
    expect(await removeFromWishlist(value)).toEqual({ error: "missing" });
    expect(await setWishlistPriceAlert(value, true, "en")).toEqual({ error: "failed" });
    const at = { params: Promise.resolve({ id: value }) };
    const req = new Request("http://shop.test/");
    expect((await quotationPdf(req, at)).status).toBe(404);
    expect((await invoicePdf(req, at)).status).toBe(404);
    expect(calls).toEqual([]);
  });
});

describe("the last check, on every request to the backend", () => {
  const ODD = [
    "/store/a/../b",
    "/store//a",
    "/store/a\\b",
    "/store/a%2Fb",
    "/store/%2e%2E/a",
  ].concat(["/store/a%5cb", "/store/./a", "/store/a\tb", "/store/a#b", "store/a", ""]);

  it("passes the paths the shop uses", () => {
    for (const path of [
      "/store/carts/cart_1/line-items",
      `/store/categories/${encodeURIComponent("ক্যামেরা ১")}/facets`,
      "/auth/customer/google/callback?code=4%2F0Ab..c&state=x",
      "/store/orders/order_1/invoice.pdf?locale=en",
    ]) {
      expect(backendPath(path)).toBe(path);
      expect(backendUrl(path)).toBe(`http://backend.test${path}`);
    }
  });

  it.each(ODD)("refuses %j", async (path) => {
    expect(() => backendUrl(path)).toThrow("Not a backend path");
    await expect(medusa().client.fetch(path)).rejects.toThrow("Not a backend path");
    expect(calls).toEqual([]);
  });

  it("covers the SDK's own methods", async () => {
    await expect(medusa().store.cart.deleteLineItem("cart_1", "../x")).rejects.toThrow(
      "Not a backend path",
    );
    await medusa().store.cart.retrieve("cart_1");
    expect(calls).toEqual(["GET /store/carts/cart_1"]);
  });
});
