import { describe, expect, it, vi } from "vitest";
import {
  ALLOWED,
  allowedRoute,
  forward,
  JSON_LIMIT,
  refuse,
  checkBody,
  UPLOAD_LIMIT,
  type PassRequest,
} from "../src/lib/admin-api.ts";
import { sessionEndedPath } from "../src/lib/admin-fetch.ts";
import { ApiError, stateOf } from "../src/lib/api-state.ts";
import type { FetchLike } from "../src/lib/medusa-auth.ts";

const base: PassRequest = {
  method: "GET",
  path: "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
  search: "",
  site: "same-origin",
  contentType: null,
  contentLength: null,
};

describe("allowedRoute", () => {
  it("lets through the R1 paths with their own methods only", () => {
    expect(allowedRoute("GET", "/admin/me/permissions")).not.toBeNull();
    expect(allowedRoute("GET", "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B")).not.toBeNull();
    expect(
      allowedRoute(
        "POST",
        "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/variants/variant_01JG3Z8Q4W5E6R7T8Y9W0V1A2C",
      ),
    ).not.toBeNull();
    expect(
      allowedRoute(
        "POST",
        "/admin/inventory-items/iitem_01JG3Z8Q4W5E6R7T8Y9W0V1A2D/location-levels/sloc_01JG3Z8Q4W5E6R7T8Y9W0V1A2E",
      ),
    ).not.toBe(null);
    expect(allowedRoute("POST", "/admin/uploads")?.multipart).toBe(true);
    // Catalogue → Prices reads its variants from the overview (issue 2353), not from here.
    expect(allowedRoute("GET", "/admin/products")).toBeNull();
    expect(
      allowedRoute("POST", "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B")?.multipart,
    ).toBeUndefined();
    // Methods the route does not list.
    expect(allowedRoute("DELETE", "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B")).toBeNull();
    expect(allowedRoute("POST", "/admin/me/permissions")).toBeNull();
    expect(allowedRoute("GET", "/admin/uploads")).toBeNull();
  });

  it("refuses everything else", () => {
    for (const path of [
      "/admin/draft-orders",
      "/admin/users",
      "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/variants",
      "/admin/products/batch/x/y",
      "/auth/user/emailpass",
      "/auth/session",
      "/store/products",
      "/admin",
      "/",
    ]) {
      expect(allowedRoute("GET", path), path).toBeNull();
      expect(allowedRoute("POST", path), path).toBeNull();
    }
  });

  it("lets the Orders screen read, and never write (issue 2360)", () => {
    const order = "/admin/orders/order_01JG3Z8Q4W5E6R7T8Y9W0V1000";
    for (const path of ["/admin/order-queue", "/admin/orders", order, "/admin/audit"]) {
      expect(allowedRoute("GET", path), path).not.toBeNull();
      expect(allowedRoute("POST", path), path).toBeNull();
    }
    // The queue's CSV holds every customer's phone and address: not through here.
    expect(allowedRoute("GET", "/admin/order-queue/export")).toBeNull();
    // Only an order id in Medusa's shape, and none of the order's write routes.
    for (const path of [
      "/admin/orders/prod_01JG3Z8Q4W5E6R7T8Y9W0V1000",
      "/admin/orders/order_1",
      "/admin/orders/order_01JG3Z8Q4W5E6R7T8Y9W0V1000/invoice.pdf",
      "/admin/orders/order_01JG3Z8Q4W5E6R7T8Y9W0V1000/cancel",
      "/admin/orders/order_01JG3Z8Q4W5E6R7T8Y9W0V1000/fulfillments",
      "/admin/audit/export",
    ]) {
      expect(allowedRoute("GET", path), path).toBeNull();
      expect(allowedRoute("POST", path), path).toBeNull();
    }
  });

  it("lets the order drawer write a COD call and a staff note, nothing else (issue 2405)", () => {
    const order = "/admin/orders/order_01JG3Z8Q4W5E6R7T8Y9W0V1000";
    for (const path of [`${order}/cod-call`, `${order}/notes`]) {
      expect(allowedRoute("POST", path), path).not.toBeNull();
      expect(allowedRoute("GET", path), path).toBeNull();
      expect(allowedRoute("DELETE", path), path).toBeNull();
    }
    // The order itself stays read only: its metadata is written only through those two.
    expect(allowedRoute("POST", order)).toBeNull();
    expect(allowedRoute("POST", "/admin/orders/order_1/notes")).toBeNull();
    expect(
      allowedRoute("POST", "/admin/orders/cus_01JG3Z8Q4W5E6R7T8Y9W0V1000/cod-call"),
    ).toBeNull();
  });

  it("matches a path only in its plain spelling", () => {
    for (const path of [
      "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/",
      "/admin//products",
      "/admin/products/..",
      "/admin/products/%2e%2e/users",
      "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B%2Fvariants",
      "/admin/products/prod.01",
      "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B;x",
      "/admin\\products",
      "admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
      `/admin/products/${"a".repeat(121)}`,
    ]) {
      expect(allowedRoute("GET", path), path).toBeNull();
    }
    // Literal segments match in their own case only.
    expect(allowedRoute("GET", "/admin/brands")).not.toBeNull();
    expect(allowedRoute("GET", "/ADMIN/Brands")).toBeNull();
    expect(allowedRoute("GET", "/admin/PRODUCTS/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B")).toBeNull();
  });

  it("takes an id only in Medusa's own shape, of the kind the route names", () => {
    expect(allowedRoute("POST", "/admin/products")).not.toBeNull();
    for (const path of [
      "/admin/products/prod_01",
      "/admin/products/prod_01jg3z8q4w5e6r7t8y9u0v1a2b",
      "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2Bx",
      "/admin/products/variant_01JG3Z8Q4W5E6R7T8Y9W0V1A2C",
      "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/variants/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
      "/admin/variants/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/pricing",
      "/admin/inventory-items/sloc_01JG3Z8Q4W5E6R7T8Y9W0V1A2E/location-levels/iitem_01JG3Z8Q4W5E6R7T8Y9W0V1A2D",
    ]) {
      expect(allowedRoute("POST", path), path).toBeNull();
    }
  });

  it("forwards the shop-price save of a variant (issue 2314), POST only, variant ids only", () => {
    const v = "variant_01JG3Z8Q4W5E6R7T8Y9W0V1A2C";
    expect(allowedRoute("POST", `/admin/variants/${v}/shop-price`)).not.toBeNull();
    expect(allowedRoute("GET", `/admin/variants/${v}/shop-price`)).toBeNull();
    expect(
      allowedRoute("POST", "/admin/variants/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/shop-price"),
    ).toBeNull();
    expect(allowedRoute("POST", `/admin/variants/${v}/shop-price/x`)).toBeNull();
    expect(allowedRoute("POST", `/admin/variants/${v}/cost`)).not.toBeNull();
    expect(allowedRoute("GET", `/admin/variants/${v}/cost`)).toBeNull();
  });

  it("forwards the product's SEO save (issue 2362), POST only, product ids only", () => {
    const p = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";
    expect(allowedRoute("POST", `/admin/products/${p}/seo`)).not.toBeNull();
    expect(allowedRoute("POST", `/admin/products/${p}/seo`)?.multipart).toBeUndefined();
    expect(allowedRoute("GET", `/admin/products/${p}/seo`)).toBeNull();
    expect(
      allowedRoute("POST", "/admin/products/variant_01JG3Z8Q4W5E6R7T8Y9W0V1A2C/seo"),
    ).toBeNull();
    expect(allowedRoute("POST", `/admin/products/${p}/seo/x`)).toBeNull();
    expect(allowedRoute("POST", `/admin/products/${p}/SEO`)).toBeNull();
  });

  it("forwards the canonical check (issue 2363), GET only, nothing below it", () => {
    expect(allowedRoute("GET", "/admin/seo/canonical-check")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/seo/canonical-check")).toBeNull();
    expect(allowedRoute("GET", "/admin/seo/canonical-check/x")).toBeNull();
    for (const path of ["/admin/seo", "/admin/seo/indexnow", "/admin/seo/overrides"]) {
      expect(allowedRoute("GET", path), path).toBeNull();
      expect(allowedRoute("POST", path), path).toBeNull();
    }
  });

  it("forwards a variant's quantity prices (issue 2366), GET and POST, variant ids only", () => {
    const v = "variant_01JG3Z8Q4W5E6R7T8Y9W0V1A2C";
    expect(allowedRoute("GET", `/admin/variants/${v}/quantity-prices`)).not.toBeNull();
    expect(allowedRoute("POST", `/admin/variants/${v}/quantity-prices`)).not.toBeNull();
    expect(allowedRoute("DELETE", `/admin/variants/${v}/quantity-prices`)).toBeNull();
    expect(
      allowedRoute("GET", "/admin/variants/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/quantity-prices"),
    ).toBeNull();
    expect(allowedRoute("POST", `/admin/variants/${v}/quantity-prices/x`)).toBeNull();
  });

  it("forwards the Bangla version save (issue 2371), POST on a product id only", () => {
    const p = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";
    expect(allowedRoute("POST", `/admin/products/${p}/content`)).not.toBeNull();
    expect(allowedRoute("GET", `/admin/products/${p}/content`)).toBeNull();
    expect(
      allowedRoute("POST", "/admin/products/variant_01JG3Z8Q4W5E6R7T8Y9W0V1A2C/content"),
    ).toBeNull();
    expect(allowedRoute("POST", `/admin/products/${p}/content/x`)).toBeNull();
    expect(
      allowedRoute("POST", "/admin/categories/pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C01/content"),
    ).toBeNull();
  });

  it("forwards the data check routes (issue 2365) with their own methods only", () => {
    const p = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";
    expect(allowedRoute("GET", "/admin/product-checks")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/product-checks")).toBeNull();
    expect(allowedRoute("POST", `/admin/products/${p}/check`)).not.toBeNull();
    expect(allowedRoute("GET", `/admin/products/${p}/check`)).toBeNull();
    expect(allowedRoute("POST", `/admin/products/${p}/check/resolve`)).not.toBeNull();
    expect(allowedRoute("POST", `/admin/products/${p}/check/other`)).toBeNull();
    expect(allowedRoute("POST", "/admin/products/batch/check")).toBeNull();
    expect(
      refuse({ ...base, path: "/admin/product-checks", search: `?product_id=${p}` }),
    ).toBeNull();
  });

  it("forwards the activity read (issue 2364), GET only, not the export", () => {
    expect(allowedRoute("GET", "/admin/audit")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/audit")).toBeNull();
    expect(allowedRoute("GET", "/admin/audit/export")).toBeNull();
    expect(allowedRoute("GET", "/admin/audit/audit_01JG3Z8Q4W5E6R7T8Y9W0V1A2B")).toBeNull();
    expect(
      refuse({ ...base, path: "/admin/audit", search: "?entity_id=prod_01&limit=20&offset=0" }),
    ).toBeNull();
  });

  it("lets through the bulk bar's batch as a POST only, not as a product id (issue 2360)", () => {
    expect(allowedRoute("POST", "/admin/products/batch")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/products/batch")?.multipart).toBeUndefined();
    expect(allowedRoute("GET", "/admin/products/batch")).toBeNull();
    expect(allowedRoute("POST", "/admin/products/Batch")).toBeNull();
    expect(allowedRoute("POST", "/admin/products/batch/")).toBeNull();
    expect(
      refuse({
        ...base,
        method: "POST",
        path: "/admin/products/batch",
        contentType: "application/json",
        contentLength: 80,
      }),
    ).toBeNull();
    expect(
      refuse({
        ...base,
        method: "POST",
        path: "/admin/products/batch",
        contentType: "multipart/form-data; boundary=x",
        contentLength: 80,
      }),
    ).toEqual({ status: 415, error: "type" });
  });

  it("forwards only a status batch body to /admin/products/batch (no create, no delete)", () => {
    const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";
    const req = { ...base, method: "POST", path: "/admin/products/batch" };
    const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
    const check = (json: unknown) => checkBody(req, bytes(JSON.stringify(json)));
    const text = (out: ReturnType<typeof checkBody>) =>
      "body" in out ? new TextDecoder().decode(out.body) : out;
    expect(text(check({ update: [{ id, status: "published" }] }))).toBe(
      JSON.stringify({ update: [{ id, status: "published" }] }),
    );
    expect(text(check({ update: [{ id, status: "draft" }] }))).toBe(
      JSON.stringify({ update: [{ id, status: "draft" }] }),
    );
    for (const bad of [
      { create: [{ title: "x" }] },
      { delete: [id] },
      { update: [{ id, status: "draft" }], delete: [id] },
      { update: [] },
      { update: [{ id, status: "published", title: "x" }] },
      { update: [{ id, status: "archived" }] },
      { update: [{ id: "user_01", status: "draft" }] },
      { update: Array.from({ length: 101 }, () => ({ id, status: "draft" })) },
      [{ id, status: "draft" }],
      null,
    ]) {
      expect(check(bad), JSON.stringify(bad)).toEqual({ status: 403, error: "refused" });
    }
    expect(checkBody(req, bytes("{not json"))).toEqual({ status: 403, error: "refused" });
  });

  it("forwards the checked value, not the bytes as sent", () => {
    const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";
    const req = {
      ...base,
      method: "POST",
      path: "/admin/products/batch",
      contentType: "application/json; charset=x-odd",
    };
    // A repeated key: JSON.parse keeps the last one, another parser might keep the first.
    const sent = `{"update":[{"id":"${id}","status":"draft"}],"update":[{"id":"${id}","status":"published"}]}`;
    const out = checkBody(req, new TextEncoder().encode(sent).buffer as ArrayBuffer);
    expect("body" in out && new TextDecoder().decode(out.body)).toBe(
      JSON.stringify({ update: [{ id, status: "published" }] }),
    );
    expect("body" in out && out.contentType).toBe("application/json");
    // Routes without a body rule are not read: forwarded as they came.
    const other = new TextEncoder().encode("{").buffer as ArrayBuffer;
    const passed = checkBody({ ...req, path: "/admin/products" }, other);
    expect(passed).toEqual({ body: other, contentType: "application/json; charset=x-odd" });
  });

  it("lets a New product picker add a brand or a category, and nothing more (issue 2360)", () => {
    expect(allowedRoute("POST", "/admin/brands")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/product-categories")).not.toBeNull();
    // Editing or deleting one stays in the old admin.
    expect(allowedRoute("POST", "/admin/brands/brand_01JG3Z8Q4W5E6R7T8Y9W0V1A2B")).toBeNull();
    expect(
      allowedRoute("POST", "/admin/product-categories/pcat_01JG3Z8Q4W5E6R7T8Y9W0V1A2B"),
    ).toBeNull();
    expect(allowedRoute("DELETE", "/admin/brands")).toBeNull();
    expect(
      allowedRoute("POST", "/admin/product-categories/pcat_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/products"),
    ).toBeNull();
  });

  it("refuses Medusa's own routes that share a prefix with an allowed one", () => {
    for (const [method, path] of [
      ["GET", "/admin/products/batch"],
      ["POST", "/admin/products/export"],
      ["POST", "/admin/products/import"],
      ["POST", "/admin/products/imports"],
      ["GET", "/admin/products/import-template"],
      ["POST", "/admin/PRODUCTS/batch"],
      ["POST", "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/variants/batch"],
      ["POST", "/admin/inventory-items/iitem_01JG3Z8Q4W5E6R7T8Y9W0V1A2D/location-levels/batch"],
    ] as const) {
      expect(allowedRoute(method, path), `${method} ${path}`).toBeNull();
    }
  });

  it("knows the kind of every placeholder", () => {
    for (const route of ALLOWED) {
      for (const seg of route.path.split("/").filter((s) => s.startsWith(":"))) {
        expect(
          [
            "product",
            "variant",
            "item",
            "location",
            "order",
            "customer",
            "price_list",
            "promotion",
            "campaign",
            "brand",
          ],
          route.path,
        ).toContain(seg.slice(1));
      }
    }
  });

  it("names every route once", () => {
    const keys = ALLOWED.map((r) => r.path);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("refuse", () => {
  it("passes a read from this app's own pages", () => {
    expect(refuse(base)).toBeNull();
  });

  it("refuses a request from another site, or without the browser's mark", () => {
    for (const site of ["same-site", "cross-site", "none", null]) {
      expect(refuse({ ...base, site })).toEqual({ status: 403, error: "refused" });
    }
  });

  it("refuses a path outside the allow-list, and an overlong query", () => {
    expect(refuse({ ...base, path: "/admin/draft-orders" })?.status).toBe(403);
    expect(refuse({ ...base, search: `?q=${"x".repeat(4_000)}` })?.status).toBe(403);
  });

  it("takes JSON for writes, and multipart on the upload only", () => {
    const write = { ...base, method: "POST", contentLength: 20 };
    expect(refuse({ ...write, contentType: "application/json; charset=utf-8" })).toBeNull();
    expect(refuse({ ...write, contentType: "text/plain" })?.status).toBe(415);
    expect(refuse({ ...write, contentType: "application/x-www-form-urlencoded" })?.status).toBe(
      415,
    );
    expect(refuse({ ...write, contentType: null })?.status).toBe(415);
    expect(refuse({ ...write, contentType: "multipart/form-data; boundary=x" })?.status).toBe(415);
    const upload = { ...write, path: "/admin/uploads", contentType: "multipart/form-data; b=x" };
    expect(refuse(upload)).toBeNull();
    expect(refuse({ ...upload, contentType: "application/json" })).toBeNull();
  });

  it("DELETE only on the sale route, same-origin, with no body checks (issue 2390)", () => {
    const sale = "/admin/variants/variant_01JG3Z8Q4W5E6R7T8Y9W0V1A2C/sale";
    const del = { ...base, method: "DELETE", path: sale };
    expect(refuse(del)).toBeNull();
    expect(refuse({ ...del, site: "cross-site" })?.status).toBe(403);
    expect(
      refuse({ ...del, path: "/admin/variants/variant_01JG3Z8Q4W5E6R7T8Y9W0V1A2C/pricing" })
        ?.status,
    ).toBe(403);
    expect(allowedRoute("GET", sale)).not.toBeNull();
    expect(allowedRoute("POST", sale)).not.toBeNull();
    expect(allowedRoute("DELETE", "/admin/variants/variant_x/sale")).toBeNull();
  });

  it("refuses a body without a length, or over the limit", () => {
    const write = { ...base, method: "POST", contentType: "application/json" };
    expect(refuse({ ...write, contentLength: null })?.status).toBe(413);
    expect(refuse({ ...write, contentLength: JSON_LIMIT + 1 })?.status).toBe(413);
    const upload = {
      ...write,
      path: "/admin/uploads",
      contentType: "multipart/form-data; boundary=x",
    };
    expect(refuse({ ...upload, contentLength: UPLOAD_LIMIT })).toBeNull();
    expect(refuse({ ...upload, contentLength: UPLOAD_LIMIT + 1 })?.status).toBe(413);
  });
});

describe("forward", () => {
  type Seen = { url: string; init: RequestInit };
  function fake(res: () => Response | Promise<Response>): { seen: Seen[]; fetchImpl: FetchLike } {
    const seen: Seen[] = [];
    return {
      seen,
      fetchImpl: async (url, init) => {
        seen.push({ url, init });
        return res();
      },
    };
  }
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", "set-cookie": "connect.sid=x" },
    });

  it("adds the staff token and copies nothing else of the browser's request", async () => {
    const { seen, fetchImpl } = fake(() =>
      json(200, { product: { id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B" } }),
    );
    const body = new TextEncoder().encode('{"title":"A"}').buffer;
    const out = await forward(
      fetchImpl,
      "http://api.internal",
      "tok.en.x",
      {
        method: "POST",
        path: "/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
        search: "?fields=id",
        contentType: "application/json",
      },
      body,
      "198.51.100.7",
    );
    expect(out).toEqual({
      status: 200,
      body: { product: { id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B" } },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe(
      "http://api.internal/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B?fields=id",
    );
    const headers = new Headers(seen[0]!.init.headers);
    expect(headers.get("authorization")).toBe("Bearer tok.en.x");
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("x-forwarded-for")).toBe("198.51.100.7");
    expect([...headers.keys()].sort()).toEqual([
      "accept",
      "authorization",
      "content-type",
      "x-forwarded-for",
      "x-forwarded-proto",
    ]);
    expect(seen[0]!.init.redirect).toBe("manual");
  });

  it("gives the API's status and JSON as they are", async () => {
    for (const status of [400, 401, 403, 404, 409, 500]) {
      const { fetchImpl } = fake(() => json(status, { message: "m" }));
      const out = await forward(fetchImpl, "http://a", "t", base, null, undefined);
      expect(out).toEqual({ status, body: { message: "m" } });
    }
  });

  it("is 503 when there is no answer, or none from the API", async () => {
    const cases: (() => Response | Promise<Response>)[] = [
      () => Promise.reject(new TypeError("fetch failed")),
      () => new Response("<html>Bad gateway</html>", { status: 502 }),
      () => new Response("<html>timeout</html>", { status: 504 }),
      () => new Response("not json", { status: 200 }),
      () => new Response(null, { status: 302, headers: { location: "/elsewhere" } }),
    ];
    for (const res of cases) {
      const { fetchImpl } = fake(res);
      expect((await forward(fetchImpl, "http://a", "t", base, null, undefined)).status).toBe(503);
    }
  });

  it("keeps an empty answer empty", async () => {
    const { fetchImpl } = fake(() => new Response(null, { status: 200 }));
    expect(await forward(fetchImpl, "http://a", "t", base, null, undefined)).toEqual({
      status: 200,
      body: null,
    });
  });
});

describe("stateOf", () => {
  it("maps each answer to the state the screen shows", () => {
    expect(stateOf(401)).toBe("session");
    expect(stateOf(403)).toBe("forbidden");
    expect(stateOf(409)).toBe("conflict");
    expect(stateOf(502)).toBe("unavailable");
    expect(stateOf(503)).toBe("unavailable");
    expect(stateOf(504)).toBe("unavailable");
    expect(stateOf(400)).toBe("error");
    expect(stateOf(404)).toBe("error");
    expect(stateOf(500)).toBe("error");
    expect(new ApiError(409).state).toBe("conflict");
  });
});

describe("sessionEndedPath", () => {
  it("says the session ended and comes back to the same page", () => {
    expect(sessionEndedPath("/")).toBe("/login?error=expired");
    expect(sessionEndedPath("/catalogue?q=cam")).toBe(
      "/login?next=%2Fcatalogue%3Fq%3Dcam&error=expired",
    );
    expect(sessionEndedPath("//evil.example")).toBe("/login?error=expired");
  });
});

describe("session cookie", () => {
  it("is a Secure __Host- cookie, SameSite=Strict, in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    const prod = await import("../src/lib/session-cookie.ts");
    expect(prod.SESSION_COOKIE).toBe("__Host-tn_admin");
    expect(prod.sessionCookie(false)).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: "/",
    });
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("keeps the plain name over http outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.resetModules();
    const dev = await import("../src/lib/session-cookie.ts");
    expect(dev.SESSION_COOKIE).toBe("tn_admin");
    expect(dev.sessionCookie(false)).toMatchObject({ secure: false, sameSite: "strict" });
    expect(dev.sessionCookie(true).secure).toBe(true);
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});
