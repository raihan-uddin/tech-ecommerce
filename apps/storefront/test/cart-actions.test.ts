import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Add to Cart from a product card that only knows the product id (cards from the search index,
// issue 873) against a stubbed backend: a product with exactly one variant is added; a product
// with several is refused, and no cart call is made. A variant is never guessed.

const setCookies = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
  cookies: async () => ({
    get: () => undefined,
    set: (name: string, value: string) => setCookies.set(name, value),
    delete: () => undefined,
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("next/cache", () => ({
  refresh: () => undefined,
  unstable_cache: <T>(fn: T) => fn,
}));

let calls: { method: string; path: string; body: unknown }[] = [];
let variants: { id: string }[] = [];
let refusal: string | null = null;

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  process.env.MEDUSA_PUBLISHABLE_KEY = "pk_test";
  calls = [];
  refusal = null;
  setCookies.clear();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input));
    const method = request?.method ?? init?.method ?? "GET";
    const raw = request ? await request.text() : init?.body;
    calls.push({ method, path: url.pathname, body: raw ? JSON.parse(String(raw)) : null });
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (url.pathname === "/store/products") return json({ products: [{ id: "prod_1", variants }] });
    if (url.pathname === "/store/regions") {
      return json({
        regions: [{ id: "reg_1", currency_code: "bdt", countries: [{ iso_2: "bd" }] }],
      });
    }
    if (refusal && url.pathname.endsWith("/line-items")) {
      return new Response(JSON.stringify({ type: "not_allowed", message: refusal }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    // Cart create and add line: a minimal cart.
    return json({ cart: { id: "cart_1", items: [], currency_code: "bdt" } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const { addToCart } = await import("../src/lib/actions/cart.ts");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const cartCalls = () => calls.filter((c) => c.path.startsWith("/store/carts"));

describe("addToCart with a product id", () => {
  it("one variant: adds that variant", async () => {
    variants = [{ id: "variant_only" }];
    const state = await addToCart(
      { status: "idle" },
      form({ product_id: "prod_1", quantity: "1" }),
    );
    expect(state.status).toBe("added");
    const line = cartCalls().find((c) => c.path.endsWith("/line-items"));
    expect(line?.body).toMatchObject({ variant_id: "variant_only", quantity: 1 });
  });

  it("two variants: refused, and nothing is sent to the cart", async () => {
    variants = [{ id: "variant_a" }, { id: "variant_b" }];
    const state = await addToCart(
      { status: "idle" },
      form({ product_id: "prod_1", quantity: "1" }),
    );
    expect(state).toEqual({ status: "error" });
    expect(cartCalls()).toEqual([]);
  });

  it("no variant at all: refused", async () => {
    variants = [];
    const state = await addToCart(
      { status: "idle" },
      form({ product_id: "prod_1", quantity: "1" }),
    );
    expect(state).toEqual({ status: "error" });
    expect(cartCalls()).toEqual([]);
  });
});

describe("addToCart refused by the backend", () => {
  it("says so when it is the stock, counting what the cart already has (issue 1775)", async () => {
    refusal = "Some variant does not have the required inventory";
    expect(await addToCart({ status: "idle" }, form({ variant_id: "v1", quantity: "2" }))).toEqual({
      status: "error",
      stock: true,
    });
    refusal = "This item is call for price";
    expect(await addToCart({ status: "idle" }, form({ variant_id: "v1", quantity: "2" }))).toEqual({
      status: "error",
    });
  });
});
