import { describe, expect, it, vi } from "vitest";
import {
  ALLOWED,
  allowedRoute,
  fileName,
  FILE_LIMIT,
  forward,
  forwardFile,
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

  it("lets the drawer open the order's invoice, GET only, and no other file (issue 2406)", () => {
    const order = "order_01JG3Z8Q4W5E6R7T8Y9W0V1000";
    const route = allowedRoute("GET", `/admin/orders/${order}/invoice.pdf`);
    expect(route?.file).toBe("application/pdf");
    expect(allowedRoute("POST", `/admin/orders/${order}/invoice.pdf`)).toBeNull();
    // A dot only in that one literal segment, at the end.
    for (const path of [
      `/admin/orders/order_1/invoice.pdf`,
      `/admin/orders/${order}/label.pdf`,
      `/admin/orders/${order}/invoice.pdf.pdf`,
      `/admin/orders/${order}/invoice.PDF`,
      `/admin/orders/${order}.pdf`,
      `/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/invoice.pdf`,
      `/admin/orders/${order}/invoice.pdf/x`,
      "/admin/invoices",
    ]) {
      expect(allowedRoute("GET", path), path).toBeNull();
    }
    // The other routes still answer JSON.
    expect(ALLOWED.filter((r) => r.file).map((r) => r.path)).toEqual([
      "/admin/orders/:order/invoice.pdf",
    ]);
  });

  it("lets the returns board read the open returns and write only what the old card writes (issue 440)", () => {
    const ret = "return_01JG3Z8Q4W5E6R7T8Y9W0VR012";
    const order = "order_01JG3Z8Q4W5E6R7T8Y9W0V1005";
    expect(allowedRoute("GET", "/admin/returns")).not.toBeNull();
    expect(allowedRoute("GET", `/admin/orders/${order}/return-notices`)).not.toBeNull();
    expect(allowedRoute("DELETE", `/admin/returns/${ret}/request`)).not.toBeNull();
    expect(allowedRoute("POST", `/admin/returns/${ret}/cancel`)).not.toBeNull();
    expect(allowedRoute("POST", `/admin/returns/${ret}/notice`)).not.toBeNull();
    // The rest of the flow (issue 437): accept, receive, a replacement's steps.
    for (const [method, path] of [
      ["POST", `/admin/returns/${ret}/request`],
      ["POST", `/admin/returns/${ret}/receive`],
      ["DELETE", `/admin/returns/${ret}/receive`],
      ["POST", `/admin/returns/${ret}/receive-items`],
      ["POST", `/admin/returns/${ret}/dismiss-items`],
      ["POST", `/admin/returns/${ret}/receive/confirm`],
      ["POST", `/admin/returns/${ret}/not-coming`],
      ["POST", `/admin/returns/${ret}/not-charged`],
    ] as const) {
      expect(allowedRoute(method, path), `${method} ${path}`).not.toBeNull();
    }
    const payment = "pay_01JG3Z8Q4W5E6R7T8Y9W0VP001";
    for (const [method, path] of [
      ["POST", "/admin/returns"],
      ["GET", `/admin/returns/${ret}`],
      ["POST", `/admin/returns/${ret}`],
      ["DELETE", `/admin/returns/${ret}`],
      // Refunds stay in the old admin: the route takes an amount staff type.
      ["POST", `/admin/payments/${payment}/refund`],
      ["POST", `/admin/orders/${order}/refunds`],
      // Changing what a return asks for, its delivery, or a single receive line.
      ["POST", `/admin/returns/${ret}/request-items`],
      ["POST", `/admin/returns/${ret}/shipping-method`],
      ["POST", `/admin/returns/${ret}/receive-items/act_01`],
      ["DELETE", `/admin/returns/${ret}/receive-items/act_01`],
      ["POST", `/admin/returns/${ret}/dismiss-items/act_01`],
      ["DELETE", `/admin/returns/${ret}/request-items/act_01`],
      ["DELETE", `/admin/returns/${ret}/receive/confirm`],
      ["GET", `/admin/returns/${ret}/receive`],
      ["POST", "/admin/returns/return_1/cancel"],
      ["POST", `/admin/returns/${order}/cancel`],
      ["GET", "/admin/claims"],
      ["GET", "/admin/exchanges"],
    ] as const) {
      expect(allowedRoute(method, path), `${method} ${path}`).toBeNull();
    }
  });

  it("the returns board's bodies: cancel sends nothing, a notice a message or finished only", () => {
    const ret = "return_01JG3Z8Q4W5E6R7T8Y9W0VR012";
    const post = (path: string) => ({
      method: "POST",
      path,
      search: "",
      site: "same-origin",
      contentType: "application/json",
      contentLength: 10,
    });
    const sent = (path: string, json: unknown) =>
      "body" in
      checkBody(post(path), new TextEncoder().encode(JSON.stringify(json)).buffer as ArrayBuffer);
    const cancel = `/admin/returns/${ret}/cancel`;
    const notice = `/admin/returns/${ret}/notice`;
    expect(sent(cancel, {})).toBe(true);
    expect(sent(cancel, { no_notification: true })).toBe(false);
    expect(sent(notice, { message: "Sorry, it was used." })).toBe(true);
    expect(sent(notice, { message: null })).toBe(true);
    expect(sent(notice, { message: "ব".repeat(500) })).toBe(true);
    expect(sent(notice, { finished: true })).toBe(true);
    expect(sent(notice, { finished: false })).toBe(true);
    for (const bad of [
      {},
      { message: "x".repeat(501) },
      { message: 1 },
      { finished: "yes" },
      { message: "x", finished: true },
      { finished: false, reason: "lost" },
      { finished: true, reason: "stolen" },
      { finished: true, reason: "lost", message: "x" },
      [],
    ]) {
      expect(sent(notice, bad), JSON.stringify(bad)).toBe(false);
    }
    // A replacement of which only part came back (issue 437).
    expect(sent(notice, { finished: true, reason: "lost" })).toBe(true);
    expect(sent(notice, { reason: "customer_keeps", finished: true })).toBe(true);
  });

  it("the rest of the flow's bodies (issue 437): strict shapes, server figures only", () => {
    const ret = "return_01JG3Z8Q4W5E6R7T8Y9W0VR012";
    const line = "ordli_01JG3Z8Q4W5E6R7T8Y9W0VK001";
    const post = (path: string) => ({
      method: "POST",
      path,
      search: "",
      site: "same-origin",
      contentType: "application/json",
      contentLength: 10,
    });
    const sent = (step: string, json: unknown) =>
      "body" in
      checkBody(
        post(`/admin/returns/${ret}/${step}`),
        new TextEncoder().encode(JSON.stringify(json)).buffer as ArrayBuffer,
      );
    for (const step of ["request", "receive", "receive/confirm"]) {
      expect(sent(step, {}), step).toBe(true);
      expect(sent(step, { no_notification: true }), step).toBe(false);
      expect(sent(step, { internal_note: "x" }), step).toBe(false);
    }
    for (const step of ["receive-items", "dismiss-items"]) {
      expect(sent(step, { items: [{ id: line, quantity: 2 }] }), step).toBe(true);
      for (const bad of [
        {},
        { items: [] },
        { items: [{ id: line, quantity: 0 }] },
        { items: [{ id: line, quantity: 1.5 }] },
        { items: [{ id: line, quantity: 1000 }] },
        { items: [{ id: line, quantity: "1" }] },
        { items: [{ id: "ordli_1", quantity: 1 }] },
        { items: [{ id: "iitem_01JG3Z8Q4W5E6R7T8Y9W0VK001", quantity: 1 }] },
        { items: [{ id: line, quantity: 1, internal_note: "x" }] },
        {
          items: [
            { id: line, quantity: 1 },
            { id: line, quantity: 1 },
          ],
        },
        { items: [{ id: line, quantity: 1 }], location_id: "sloc_1" },
        { items: Array.from({ length: 51 }, () => ({ id: line, quantity: 1 })) },
      ]) {
        expect(sent(step, bad), `${step} ${JSON.stringify(bad).slice(0, 80)}`).toBe(false);
      }
    }
    expect(sent("not-coming", { reason: "customer_keeps", owed: 3690 })).toBe(true);
    expect(sent("not-coming", { reason: "lost", owed: 0, note: "Courier lost it." })).toBe(true);
    for (const bad of [
      { reason: "customer_keeps" },
      { reason: "stolen", owed: 1 },
      { reason: "lost", owed: -1 },
      { reason: "lost", owed: 1.5 },
      { reason: "lost", owed: "10" },
      { reason: "lost", owed: 1, note: "   " },
      { reason: "lost", owed: 1, note: "x".repeat(1001) },
      { reason: "lost", owed: 1, amount: 1 },
    ]) {
      expect(sent("not-coming", bad), JSON.stringify(bad).slice(0, 80)).toBe(false);
    }
    expect(sent("not-charged", { reason: "faulty", amount: 3690 })).toBe(true);
    for (const bad of [
      { reason: "faulty" },
      { reason: "faulty", amount: 0 },
      { reason: "faulty", amount: 10.5 },
      { reason: "customer_keeps", amount: 10 },
      { reason: "faulty", amount: 10, owed: 10 },
    ]) {
      expect(sent("not-charged", bad), JSON.stringify(bad)).toBe(false);
    }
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

  it("lets the Brands screen change and delete one brand and its texts (issue 394)", () => {
    const one = "/admin/brands/brand_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";
    for (const method of ["GET", "POST", "DELETE"]) {
      expect(allowedRoute(method, one), method).not.toBeNull();
    }
    expect(allowedRoute("POST", `${one}/content`)).not.toBeNull();
    expect(allowedRoute("DELETE", `${one}/content`)).toBeNull();
    expect(allowedRoute("POST", `${one}/products`)).toBeNull();
    expect(allowedRoute("POST", "/admin/brands/batch")).toBeNull();
  });

  it("lets a New product picker add a brand or a category, and nothing more (issue 2360)", () => {
    expect(allowedRoute("POST", "/admin/brands")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/product-categories")).not.toBeNull();
    // Editing or deleting a category stays in the old admin.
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
            "return",
            "user",
            "invite",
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

describe("forwardFile (issue 2406)", () => {
  const req = {
    path: "/admin/orders/order_01JG3Z8Q4W5E6R7T8Y9W0V1000/invoice.pdf",
    search: "?locale=bn",
  };
  const pdf = (headers: Record<string, string> = {}, size = 8) =>
    new Response(new Uint8Array(size).fill(37), {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-disposition": 'inline; filename="invoice-1042.pdf"',
        ...headers,
      },
    });
  const ask = (res: () => Response | Promise<Response>) => {
    const seen: RequestInit[] = [];
    const fetchImpl: FetchLike = async (_url, init) => {
      seen.push(init);
      return res();
    };
    return {
      seen,
      run: () => forwardFile(fetchImpl, "http://a", "tok", req, "application/pdf", "198.51.100.7"),
    };
  };

  it("passes the PDF on as bytes, asked with the token and for a PDF", async () => {
    const { seen, run } = ask(() => pdf());
    const out = await run();
    expect(out.status).toBe(200);
    expect("bytes" in out && out.bytes.byteLength).toBe(8);
    expect("name" in out && out.name).toBe("invoice-1042.pdf");
    const headers = new Headers(seen[0]!.headers);
    expect(headers.get("accept")).toBe("application/pdf");
    expect(headers.get("authorization")).toBe("Bearer tok");
    expect(seen[0]!.method).toBe("GET");
    expect(seen[0]!.redirect).toBe("manual");
  });

  it("reads a refusal as JSON, as forward does", async () => {
    for (const status of [401, 403, 404]) {
      const { run } = ask(() => new Response(JSON.stringify({ message: "m" }), { status }));
      expect(await run()).toEqual({ status, body: { message: "m" } });
    }
  });

  it("is 503 for anything that is not a PDF, too big, or no answer", async () => {
    for (const res of [
      () =>
        new Response("<html>hi</html>", { status: 200, headers: { "content-type": "text/html" } }),
      () => pdf({ "content-length": String(FILE_LIMIT + 1) }),
      () => pdf({}, FILE_LIMIT + 1),
      () => Promise.reject(new TypeError("fetch failed")),
      () => new Response(null, { status: 302, headers: { location: "/x" } }),
    ]) {
      expect((await ask(res).run()).status).toBe(503);
    }
  });

  it("keeps only a plain file name", () => {
    expect(fileName('inline; filename="invoice-1042.pdf"')).toBe("invoice-1042.pdf");
    for (const bad of [
      null,
      'inline; filename="../x.pdf"',
      'inline; filename="a\r\nset-cookie: x.pdf"',
      'inline; filename="invoice.exe"',
    ]) {
      expect(fileName(bad)).toBe("file.pdf");
    }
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
