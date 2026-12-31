import { describe, expect, it } from "vitest";
import {
  ALLOWED,
  allowedRoute,
  forward,
  JSON_LIMIT,
  refuse,
  UPLOAD_LIMIT,
  type PassRequest,
} from "../src/lib/admin-api.ts";
import { sessionEndedPath } from "../src/lib/admin-fetch.ts";
import { ApiError, stateOf } from "../src/lib/api-state.ts";
import type { FetchLike } from "../src/lib/medusa-auth.ts";

const base: PassRequest = {
  method: "GET",
  path: "/admin/products/prod_01",
  search: "",
  site: "same-origin",
  contentType: null,
  contentLength: null,
};

describe("allowedRoute", () => {
  it("lets through the R1 paths with their own methods only", () => {
    expect(allowedRoute("GET", "/admin/me/permissions")).not.toBeNull();
    expect(allowedRoute("GET", "/admin/products/prod_01")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/products/prod_01")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/products/prod_01/variants/variant_02")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/inventory-items/iitem_1/location-levels/sloc_1")).not.toBe(
      null,
    );
    expect(allowedRoute("POST", "/admin/uploads")?.multipart).toBe(true);
    expect(allowedRoute("POST", "/admin/products/prod_01")?.multipart).toBeUndefined();
    // Methods the route does not list.
    expect(allowedRoute("DELETE", "/admin/products/prod_01")).toBeNull();
    expect(allowedRoute("POST", "/admin/me/permissions")).toBeNull();
    expect(allowedRoute("GET", "/admin/uploads")).toBeNull();
  });

  it("refuses everything else", () => {
    for (const path of [
      "/admin/orders",
      "/admin/users",
      "/admin/products/prod_01/variants",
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

  it("matches a path only in its plain spelling", () => {
    for (const path of [
      "/admin/products/prod_01/",
      "/admin//products",
      "/admin/products/..",
      "/admin/products/%2e%2e/users",
      "/admin/products/prod_01%2Fvariants",
      "/admin/products/prod.01",
      "/admin/products/prod_01;x",
      "/admin\\products",
      "admin/products/prod_01",
      `/admin/products/${"a".repeat(121)}`,
    ]) {
      expect(allowedRoute("GET", path), path).toBeNull();
    }
    // Literal segments ignore case, as the API's router does; the RBAC sees the same route.
    expect(allowedRoute("GET", "/ADMIN/Brands")).not.toBeNull();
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
    expect(refuse({ ...base, path: "/admin/orders" })?.status).toBe(403);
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
    const { seen, fetchImpl } = fake(() => json(200, { product: { id: "prod_01" } }));
    const body = new TextEncoder().encode('{"title":"A"}').buffer;
    const out = await forward(
      fetchImpl,
      "http://api.internal",
      "tok.en.x",
      {
        method: "POST",
        path: "/admin/products/prod_01",
        search: "?fields=id",
        contentType: "application/json",
      },
      body,
      "198.51.100.7",
    );
    expect(out).toEqual({ status: 200, body: { product: { id: "prod_01" } } });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("http://api.internal/admin/products/prod_01?fields=id");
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
