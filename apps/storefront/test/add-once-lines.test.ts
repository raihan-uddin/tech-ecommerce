import type { SecurityEvaluateRequest } from "@technova/clients/builder-security";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newOnceId, ONCE_FIELD, withOnce } from "../src/lib/form-once.ts";
import { onceId } from "../src/lib/once.ts";

// Issue 2083: the same press that arrives twice adds once, also when it adds several lines, and
// the repeat says the same as the first. Every other press adds.

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => jar.set(name, value),
    delete: (name: string) => jar.delete(name),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("next/cache", () => ({ refresh: () => undefined, unstable_cache: <T>(fn: T) => fn }));
vi.mock("../src/lib/wishlist.ts", async (original) => ({
  ...(await original<object>()),
  wishlistCartPlan: () => ({
    lines: ["v1", "v2"].map((id) => ({ variant_id: id, quantity: 1, title: id })),
    skipped: ["Call for price"],
  }),
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** What the cart was given, in order: a variant or "package". */
let added: string[];
/** What the package route got, refused or not. */
let sent: { body: { source: object }; token: string | null }[];
/** The customer's saved package. */
let saved: object;
/** The backend's answers to the next lines, in order; then 200. A text is a 409 that says so. */
let answers: (number | string)[];
let carts: number;
/** Reading the cart fails. */
let unreadable: boolean;

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  process.env.MEDUSA_PUBLISHABLE_KEY = "pk_test";
  jar.clear();
  jar.set("tn_cart", "cart_1");
  added = [];
  sent = [];
  answers = [];
  carts = 1;
  unreadable = false;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    const { pathname } = new URL(request ? request.url : String(input));
    const method = request?.method ?? init?.method ?? "GET";
    // Every answer takes a moment, so two requests really overlap.
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (pathname === "/store/customers/me/wishlist") return json({ items: [], count: 0 });
    if (pathname === "/store/customers/me/packages/savpkg_1") return json({ package: saved });
    if (pathname === "/store/regions") {
      return json({
        regions: [{ id: "reg_1", currency_code: "bdt", countries: [{ iso_2: "bd" }] }],
      });
    }
    if (pathname === "/store/carts") {
      return json({ cart: { id: `cart_${++carts}`, items: [], currency_code: "bdt" } });
    }
    if (pathname.endsWith("/line-items") || pathname.endsWith("/packages")) {
      const raw = request ? await request.text() : String(init?.body);
      if (pathname.endsWith("/packages")) {
        const token = new Headers(request?.headers ?? init?.headers).get("x-turnstile-token");
        sent.push({ body: JSON.parse(raw) as { source: object }, token });
      }
      const status = answers.shift() ?? 200;
      if (typeof status === "string") return json({ type: "not_allowed", message: status }, 409);
      if (status !== 200) return json({ type: "not_allowed", message: "no" }, status);
      added.push((JSON.parse(raw) as { variant_id?: string }).variant_id ?? "package");
    } else if (unreadable && method === "GET" && added.length) {
      return json({ message: "down" }, 500);
    }
    const items = added.map((variant_id, i) => ({ id: `line_${i}`, variant_id, quantity: 1 }));
    return json({ cart: { id: pathname.split("/")[3], items, currency_code: "bdt" } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const {
  addBuilderPackage,
  addBundleToCart,
  addSecurityPackage,
  addToCart,
  addWishlistToCart,
  buyAgain,
} = await import("../src/lib/actions/cart.ts");
const { addSavedPackage } = await import("../src/lib/actions/builder-account.ts");
const { addPackageToCart } = await import("../src/lib/actions/builder.ts");

const form = (once?: string) => {
  const f = new FormData();
  for (const id of ["v1", "v2"]) {
    f.append("variant_id", id);
    f.append("quantity", "1");
  }
  if (once) f.set(ONCE_FIELD, once);
  return f;
};
const pkg = { answers: {}, picks: {} } as unknown as Parameters<typeof addBuilderPackage>[0];
const attendance = {
  answers: { need: "attendance", staff: 20 },
} as unknown as SecurityEvaluateRequest;
const savedForm = (once?: string) => {
  const f = form(once);
  f.set("id", "savpkg_1");
  return f;
};
const idle = { status: "idle" } as const;
/** The answer without its time and cart, or where the page goes. */
const said = (p: Promise<unknown>) =>
  p.then(
    (s) => ({ ...(s as object), at: 0, cart: undefined }),
    (e: { to?: string }) => e.to ?? Promise.reject(e),
  );

const WAYS = {
  "the normal button": { press: (id?: string) => addToCart(idle, form(id)), adds: ["v1"] },
  "Frequently Bought Together": {
    press: (id?: string) => addBundleToCart(idle, form(id)),
    adds: ["v1", "v2"],
  },
  "the wishlist": { press: (id?: string) => addWishlistToCart(idle, form(id)), adds: ["v1", "v2"] },
  "the package builder": {
    press: (id?: string) => addBuilderPackage(pkg, "en", id),
    adds: ["package"],
  },
  "the security builder and a shared link": {
    press: (id?: string) => addPackageToCart({ kind: "security", request: attendance }, "en", id),
    adds: ["package"],
  },
  "a saved CCTV package": {
    press: (id?: string) => {
      saved = { builder: "cctv", request: pkg };
      return addSavedPackage(savedForm(id));
    },
    adds: ["package"],
  },
  "a saved attendance package": {
    press: (id?: string) => {
      saved = { builder: "security", request: attendance };
      return addSavedPackage(savedForm(id));
    },
    adds: ["package"],
  },
  "buy again": { press: (id?: string) => buyAgain(form(id)), adds: ["v1", "v2"] },
};

describe.each(Object.entries(WAYS))("%s", (_name, { press, adds }) => {
  it("the same press twice, together and later: added once, the same answer", async () => {
    const id = newOnceId();
    const both = await Promise.all([said(press(id)), said(press(id))]);
    expect(both[1]).toEqual(both[0]);
    expect(await said(press(id))).toEqual(both[0]);
    expect(added).toEqual(adds);
  });

  it("without a cart: one new cart, which the browser keeps", async () => {
    jar.clear();
    const id = newOnceId();
    await Promise.all([said(press(id)), said(press(id))]);
    expect(added).toEqual(adds);
    expect([carts, jar.get("tn_cart")]).toEqual([2, "cart_2"]);
  });

  it("two presses on purpose at the same moment, in two tabs: added twice", async () => {
    await Promise.all([said(press(newOnceId())), said(press(newOnceId()))]);
    expect(added.toSorted()).toEqual([...adds, ...adds].toSorted());
  });

  it("the first one failed: the repeat does not say that it worked, and a new try adds", async () => {
    const id = newOnceId();
    answers = adds.map(() => 400);
    const both = await Promise.all([said(press(id)), said(press(id))]);
    expect(both[1]).toEqual(both[0]);
    expect(JSON.stringify(both)).not.toMatch(/"added"|\/cart/);
    expect(added).toEqual([]);
    await said(press(id));
    expect(added).toEqual(adds);
  });
});

describe("several lines, and one was refused", () => {
  it.each([
    ["Frequently Bought Together", { skipped: 1 }],
    ["the wishlist", { added: 1, skipped: ["Call for price", "v2"] }],
  ] as const)("%s: the repeat names what was left out too", async (way, left) => {
    const id = newOnceId();
    answers = [200, 400];
    const both = await Promise.all([said(WAYS[way].press(id)), said(WAYS[way].press(id))]);
    expect(both[0]).toMatchObject({ status: "added", ...left });
    expect(both[1]).toEqual(both[0]);
    expect(added).toEqual(["v1"]);
  });

  it("buy again: the repeat counts it too", async () => {
    const id = newOnceId();
    answers = [200, 400];
    const both = await Promise.all([said(buyAgain(form(id))), said(buyAgain(form(id)))]);
    expect(both).toEqual(["/cart?skipped=1", "/cart?skipped=1"]);
  });
});

describe("a payment for the cart began just before the first line", () => {
  const lines = ["Frequently Bought Together", "the wishlist", "buy again"] as const;
  it.each(
    lines.flatMap((way) => [
      [way, "An online payment for this cart is open.", "/cart"] as const,
      [way, "A payment for this cart is in progress.", "/checkout/payment/return"] as const,
    ]),
  )("%s: %s Leads to %s, and the repeat too", async (way, refusal, to) => {
    const id = newOnceId();
    answers = [refusal];
    expect(await Promise.all([said(WAYS[way].press(id)), said(WAYS[way].press(id))])).toEqual([
      to,
      to,
    ]);
    expect(added).toEqual([]);
  });
});

it("the package is in, but the cart cannot be read: the repeat does not add it again", async () => {
  const id = newOnceId();
  unreadable = true;
  expect(await said(addBuilderPackage(pkg, "en", id))).toMatchObject({ status: "error" });
  unreadable = false;
  expect(await said(addBuilderPackage(pkg, "en", id))).toMatchObject({ status: "added" });
  expect(added).toEqual(["package"]);
});

describe("a security package with a bot check and someone to call", () => {
  const press = (id: string, turnstile: string, name = "Visitor") =>
    said(
      addSecurityPackage(
        { request: attendance, contact: { name, phone: "01700000000", locale: "en" }, turnstile },
        "en",
        id,
      ),
    );

  it("both are sent, once; they do not tell a repeat from the first", async () => {
    const id = newOnceId();
    const both = await Promise.all([press(id, "first"), press(id, "second", "Other")]);
    expect(both[0]).toMatchObject({ status: "added" });
    expect(both[1]).toEqual(both[0]);
    expect(sent).toEqual([
      {
        body: {
          source: {
            kind: "security",
            request: attendance,
            contact: { name: "Visitor", phone: "01700000000", locale: "en" },
          },
        },
        token: "first",
      },
    ]);
  });

  it("the first failed: a later repeat fails too, a new press tries again", async () => {
    const id = newOnceId();
    answers = [400];
    expect(await press(id, "first")).toMatchObject({ status: "error" });
    expect(await press(id, "first")).toMatchObject({ status: "error" });
    expect(await press(newOnceId(), "second")).toMatchObject({ status: "added" });
    expect(sent.map((s) => s.token)).toEqual(["first", "second"]);
  });
});

it("without an id (no JavaScript) several lines are added every time, as before", async () => {
  await Promise.all([said(addBundleToCart(idle, form())), said(addBundleToCart(idle, form()))]);
  expect(added).toHaveLength(4);
});

it("every press gets a new id, unless the page view gave the form one", () => {
  const id = withOnce(form()).get(ONCE_FIELD);
  expect(onceId(id)).toBe(id);
  expect(withOnce(form()).get(ONCE_FIELD)).not.toBe(id);
  const early = newOnceId();
  expect(withOnce(form(early)).get(ONCE_FIELD)).toBe(early);
});
