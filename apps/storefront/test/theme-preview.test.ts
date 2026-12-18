import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BYPASS_COOKIE,
  hasPreviewCookie,
  isPreviewTokenShape,
  PREVIEW_COOKIE,
  PREVIEW_HEADERS,
  previewCookie,
  safeReturnPath,
} from "../src/lib/theme-preview-core.ts";

// Admin-only theme preview (issue 358): the cookie, the token handling and the headers that keep
// a preview out of every cache and out of search engines.

const TOKEN = `eyJ2IjoxfQ.${"A".repeat(43)}`;

// --- Next.js and backend stand-ins for the route handlers ------------------------------------
const jar = { set: vi.fn(), get: vi.fn() };
const draft = { isEnabled: false, enable: vi.fn(), disable: vi.fn() };
vi.mock("next/headers", () => ({
  cookies: async () => jar,
  draftMode: async () => draft,
}));
const fetchMock = vi.fn();
vi.mock("../src/lib/medusa.ts", () => ({ medusa: () => ({ client: { fetch: fetchMock } }) }));
// next-intl's middleware does not load under plain Node ESM; the proxy tests do not need it.
vi.mock("next-intl/middleware", () => ({ default: () => () => NextResponse.next() }));

beforeEach(() => {
  vi.clearAllMocks();
  draft.isEnabled = false;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("preview token and cookie rules", () => {
  it("token shape: payload.43-char HMAC, nothing else", () => {
    expect(isPreviewTokenShape(TOKEN)).toBe(true);
    for (const bad of [undefined, "", "a.b", `${TOKEN}=`, `a b.${"A".repeat(43)}`, "x".repeat(600)])
      expect(isPreviewTokenShape(bad)).toBe(false);
  });

  it("cookie: HttpOnly, SameSite=Lax, whole site, Secure as asked, ends with the token", () => {
    const now = Date.UTC(2026, 11, 18, 12);
    const c = previewCookie(TOKEN, new Date(now + 20 * 60_000).toISOString(), true, now);
    expect(c).toEqual({
      name: PREVIEW_COOKIE,
      value: TOKEN,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 20 * 60,
    });
    // Never longer than 30 minutes, never negative, 0 for nonsense.
    expect(previewCookie(TOKEN, new Date(now + 9e9).toISOString(), true, now).maxAge).toBe(1800);
    expect(previewCookie(TOKEN, new Date(now - 1000).toISOString(), true, now).maxAge).toBe(0);
    expect(previewCookie(TOKEN, "junk", true, now).maxAge).toBe(0);
  });

  it("return path: this site only", () => {
    expect(safeReturnPath("/cctv-camera?x=1")).toBe("/cctv-camera?x=1");
    expect(safeReturnPath("/bn")).toBe("/bn");
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/api/theme-preview/exit",
      "/api",
      "javascript:alert(1)",
      "/a\nb",
      null,
    ])
      expect(safeReturnPath(bad)).toBe("/");
  });

  it("either cookie marks a preview request", () => {
    const has = (names: string[]) => hasPreviewCookie({ has: (n) => names.includes(n) });
    expect(has([])).toBe(false);
    expect(has(["cart"])).toBe(false);
    expect(has([PREVIEW_COOKIE])).toBe(true);
    expect(has([BYPASS_COOKIE])).toBe(true);
  });
});

describe("GET /api/theme-preview", () => {
  const start = async (query: string) => {
    const { GET } = await import("../src/app/api/theme-preview/route.ts");
    return GET(new Request(`https://shop.example.test/api/theme-preview?${query}`));
  };

  it("a valid token: draft mode on, HttpOnly cookie set, redirect without the token, no-store", async () => {
    const expires = new Date(Date.now() + 30 * 60_000).toISOString();
    fetchMock.mockResolvedValue({ theme: { palette: "x" }, expires_at: expires });
    const res = await start(`token=${TOKEN}&to=%2Fbn%2Fcctv-camera`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/bn/cctv-camera");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(draft.enable).toHaveBeenCalledTimes(1);
    expect(jar.set).toHaveBeenCalledWith(
      expect.objectContaining({
        name: PREVIEW_COOKIE,
        value: TOKEN,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      }),
    );
    // The token goes to the backend in a header, never in the URL.
    expect(fetchMock).toHaveBeenCalledWith(
      "/store/theme/preview",
      expect.objectContaining({
        headers: { "x-theme-preview-token": TOKEN },
        cache: "no-store",
      }),
    );
  });

  it("a rejected, malformed or missing token: 401, nothing set", async () => {
    fetchMock.mockRejectedValue(new Error("401"));
    for (const q of [`token=${TOKEN}`, "token=nope", ""]) {
      const res = await start(q);
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(draft.enable).not.toHaveBeenCalled();
    expect(jar.set).not.toHaveBeenCalled();
    // A malformed token never reaches the backend.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a redirect target on another host is ignored", async () => {
    fetchMock.mockResolvedValue({
      theme: null,
      expires_at: new Date(Date.now() + 6e4).toISOString(),
    });
    const res = await start(`token=${TOKEN}&to=${encodeURIComponent("//evil.example")}`);
    expect(res.headers.get("location")).toBe("/");
  });
});

describe("GET /api/theme-preview/exit", () => {
  it("draft mode off, the cookie expired on path /, back to the shop", async () => {
    const { GET } = await import("../src/app/api/theme-preview/exit/route.ts");
    const res = await GET(new Request("https://shop.example.test/api/theme-preview/exit"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(draft.disable).toHaveBeenCalledTimes(1);
    expect(jar.set).toHaveBeenCalledWith(
      expect.objectContaining({ name: PREVIEW_COOKIE, value: "", maxAge: 0, path: "/" }),
    );
  });
});

describe("themePreview / currentTheme", () => {
  it("not in draft mode: no preview, and the cookie is not even read (cached pages stay cached)", async () => {
    const { themePreview } = await import("../src/lib/theme-preview.ts");
    expect(await themePreview()).toEqual({ active: false });
    expect(jar.get).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("in draft mode with a valid token: the draft; with a bad one: the live look, bar still shown", async () => {
    vi.resetModules();
    draft.isEnabled = true;
    jar.get.mockReturnValue({ value: TOKEN });
    fetchMock.mockResolvedValue({
      theme: { hero: "c" },
      expires_at: new Date(Date.now() + 6e4).toISOString(),
    });
    const mod = await import("../src/lib/theme-preview.ts");
    expect(await mod.themePreview()).toEqual({ active: true, theme: { hero: "c" } });
    expect((await mod.currentTheme({ hero: "b" })).hero).toBe("c");

    vi.resetModules();
    fetchMock.mockRejectedValue(new Error("401"));
    const again = await import("../src/lib/theme-preview.ts");
    expect(await again.themePreview()).toEqual({ active: true, theme: null });
    expect((await again.currentTheme({ hero: "b" })).hero).toBe("b");
  });
});

describe("proxy", () => {
  const run = async (cookie?: string, path = "/api/health") => {
    const { default: proxy } = await import("../src/proxy.ts");
    return proxy(
      new NextRequest(`https://tmebd.com${path}`, cookie ? { headers: { cookie } } : undefined),
    );
  };

  it("a request with a preview cookie: private, no-store and noindex", async () => {
    for (const cookie of [`${PREVIEW_COOKIE}=${TOKEN}`, `${BYPASS_COOKIE}=abc`]) {
      const res = await run(cookie);
      for (const [k, v] of Object.entries(PREVIEW_HEADERS)) expect(res.headers.get(k)).toBe(v);
    }
  });

  it("a customer (no preview cookie): untouched", async () => {
    const res = await run("cart=1");
    expect(res.headers.get("cache-control")).toBeNull();
  });

  it("draft mode left without its token is ended; never on the preview routes", async () => {
    const stale = await run(`${BYPASS_COOKIE}=abc`);
    expect(stale.headers.get("set-cookie")).toMatch(new RegExp(`${BYPASS_COOKIE}=;`));
    const both = await run(`${BYPASS_COOKIE}=abc; ${PREVIEW_COOKIE}=${TOKEN}`);
    expect(both.headers.get("set-cookie")).toBeNull();
    const starting = await run(`${BYPASS_COOKIE}=abc`, "/api/theme-preview");
    expect(starting.headers.get("set-cookie")).toBeNull();
  });
});
