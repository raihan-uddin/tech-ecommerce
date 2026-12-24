import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CMS_PREVIEW_COOKIE,
  isCmsPreviewPath,
  opensDocument,
  previewPath,
  readPreview,
  signPreview,
  type PreviewClaims,
} from "../src/lib/cms/preview-core.ts";
import { site } from "../src/lib/site.ts";
import { BYPASS_COOKIE, PREVIEW_COOKIE, PREVIEW_HEADERS } from "../src/lib/theme-preview-core.ts";

// Draft preview of a CMS article or page (issue 580): the signed tokens, the start and exit
// routes, who the preview page opens for, the bar, and the headers that keep a preview out of
// every cache and out of search engines (ADR 0006: cached HTML is the same for every visitor).

const SECRET = randomBytes(32).toString("hex");
const NOW = Date.UTC(2026, 11, 24, 6);
const claims = (over: Partial<PreviewClaims> = {}): PreviewClaims => ({
  use: "link",
  collection: "posts",
  id: "12",
  locale: "en",
  by: "5",
  exp: Math.floor(NOW / 1000) + 60,
  ...over,
});

// --- Next.js stand-ins for the route handlers and the page -----------------------------------
const jar = { set: vi.fn(), get: vi.fn(), has: vi.fn() };
const draft = { isEnabled: false, enable: vi.fn(), disable: vi.fn() };
vi.mock("next/headers", () => ({
  cookies: async () => jar,
  draftMode: async () => draft,
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
  setRequestLocale: () => {},
}));
// next-intl's middleware does not load under plain Node ESM; the proxy tests do not need it.
vi.mock("next-intl/middleware", () => ({ default: () => () => NextResponse.next() }));
// The public pages' own components and the draft reads: stand-ins, so the page's rules are
// tested alone (the draft reads run against Postgres in cms-role-access.test.ts).
vi.mock("../src/components/guides/ArticleView.tsx", () => ({
  ArticleView: ({ view }: { view: { kind: string } }) => <article>article:{view.kind}</article>,
}));
vi.mock("../src/components/content/ContentPage.tsx", () => ({
  contentRoute: (slug: string) => ({ ContentRoutePage: () => <article>page:{slug}</article> }),
}));
const drafts = { article: vi.fn(), page: vi.fn(), may: vi.fn() };
vi.mock("../src/lib/cms/preview-draft.ts", () => ({
  draftArticle: (...args: unknown[]) => drafts.article(...args),
  draftPage: (...args: unknown[]) => drafts.page(...args),
  mayPreview: (...args: unknown[]) => drafts.may(...args),
}));
vi.mock("payload", () => ({ getPayload: async () => ({}) }));
vi.mock("@payload-config", () => ({ default: {} }));

/** The CMS switched on for this process (payload/enabled.ts), as on a shop that reads it. */
function cmsOn() {
  vi.stubEnv("PAYLOAD_ENABLED", "on");
  vi.stubEnv("PAYLOAD_SECRET", SECRET);
  vi.stubEnv("PAYLOAD_DATABASE_URL", "postgres://unused.invalid/x");
  vi.stubEnv("PAYLOAD_SERVER_URL", "");
  vi.stubEnv("NODE_ENV", "test");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  draft.isEnabled = false;
  jar.get.mockReturnValue(undefined);
  jar.has.mockReturnValue(false);
  drafts.may.mockResolvedValue(true);
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("preview tokens", () => {
  it("a signed token gives its claims back, for its own use only", () => {
    const token = signPreview(claims(), SECRET)!;
    expect(readPreview(token, "link", SECRET, NOW)).toEqual(claims());
    expect(readPreview(token, "session", SECRET, NOW)).toBeNull();
  });

  it("short-lived: refused from the second it expires", () => {
    const token = signPreview(claims(), SECRET)!;
    expect(readPreview(token, "link", SECRET, NOW + 59_000)).not.toBeNull();
    expect(readPreview(token, "link", SECRET, NOW + 60_000)).toBeNull();
  });

  it("refuses another secret, a changed payload, a changed signature and junk", () => {
    const token = signPreview(claims(), SECRET)!;
    const [payload, signature] = token.split(".") as [string, string];
    const other = Buffer.from(JSON.stringify(claims({ id: "13" }))).toString("base64url");
    for (const bad of [
      signPreview(claims(), randomBytes(32).toString("hex")),
      `${other}.${signature}`,
      `${payload}.${signature.slice(0, -2)}AA`,
      `${payload}.`,
      `${token}.x`,
      payload,
      "",
      undefined,
      "x".repeat(600),
    ]) {
      expect([bad, readPreview(bad, "link", SECRET, NOW)]).toEqual([bad, null]);
    }
  });

  it("refuses well-signed claims that are not a preview of an article or a page", () => {
    for (const bad of [
      { collection: "users" },
      { id: "../users/1" },
      { id: "" },
      { locale: "fr" },
      { exp: "soon" },
      { by: undefined },
      { by: "../5" },
    ]) {
      const token = signPreview(claims(bad as never), SECRET);
      expect([bad, readPreview(token, "link", SECRET, NOW)]).toEqual([bad, null]);
    }
  });

  it("single-purpose key: the CMS secret itself does not sign a preview token", async () => {
    const { createHmac } = await import("node:crypto");
    const payload = Buffer.from(JSON.stringify(claims())).toString("base64url");
    const direct = createHmac("sha256", SECRET).update(payload).digest("base64url");
    expect(readPreview(`${payload}.${direct}`, "link", SECRET, NOW)).toBeNull();
  });

  it("no usable secret: nothing is signed and nothing is accepted", () => {
    for (const secret of [undefined, "", "short"]) {
      expect(signPreview(claims(), secret)).toBeNull();
      expect(readPreview(signPreview(claims(), SECRET), "link", secret, NOW)).toBeNull();
    }
  });

  it("paths: the preview page per language; preview paths are told apart from shop paths", () => {
    expect(previewPath(claims())).toBe("/cms-preview/posts/12");
    expect(previewPath(claims({ collection: "pages", id: "3", locale: "bn" }))).toBe(
      "/bn/cms-preview/pages/3",
    );
    for (const path of ["/cms-preview/posts/12", "/bn/cms-preview/pages/3", "/api/cms-preview"])
      expect([path, isCmsPreviewPath(path)]).toEqual([path, true]);
    for (const path of ["/guides/x", "/cms-previewer", "/privacy", "/api/theme-preview", "/"])
      expect([path, isCmsPreviewPath(path)]).toEqual([path, false]);
  });
});

describe("GET /api/cms-preview", () => {
  const start = async (token: string | null) => {
    const { GET } = await import("../src/app/api/cms-preview/route.ts");
    return GET(
      new Request(`https://shop.example.test/api/cms-preview${token ? `?token=${token}` : ""}`),
    );
  };

  it("a valid link: draft mode on, a session cookie for that document, redirect, no-store", async () => {
    cmsOn();
    const res = await start(signPreview(claims({ locale: "bn" }), SECRET));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/bn/cms-preview/posts/12");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(draft.enable).toHaveBeenCalledTimes(1);
    expect(jar.set).toHaveBeenCalledWith(
      expect.objectContaining({
        name: CMS_PREVIEW_COOKIE,
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: 30 * 60,
      }),
    );
    // The cookie is a session token for the same document, 30 minutes, not the link's token.
    const value = jar.set.mock.calls[0]![0].value as string;
    expect(readPreview(value, "link", SECRET)).toBeNull();
    expect(readPreview(value, "session", SECRET)).toMatchObject({
      collection: "posts",
      id: "12",
      exp: Math.floor(NOW / 1000) + 30 * 60,
    });
  });

  it("an expired, forged, missing or session token: 401, nothing set, never kept", async () => {
    cmsOn();
    for (const bad of [
      signPreview(claims({ exp: Math.floor(NOW / 1000) - 1 }), SECRET),
      signPreview(claims(), randomBytes(32).toString("hex")),
      signPreview(claims({ use: "session" }), SECRET),
      "junk",
      null,
    ]) {
      const res = await start(bad);
      expect(res.status).toBe(401);
      expect(await res.text()).toMatch(/^This preview link has expired .*\n\nপ্রিভিউ লিংকটির মেয়াদ/);
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(draft.enable).not.toHaveBeenCalled();
    expect(jar.set).not.toHaveBeenCalled();
  });

  it("a link of an account that was switched off: 401, nothing set", async () => {
    cmsOn();
    drafts.may.mockResolvedValue(false);
    const res = await start(signPreview(claims(), SECRET));
    expect(res.status).toBe(401);
    expect(drafts.may).toHaveBeenCalledWith(expect.anything(), "5");
    expect(draft.enable).not.toHaveBeenCalled();
    expect(jar.set).not.toHaveBeenCalled();
  });

  it("the CMS switched off: 404, even with a well-signed link", async () => {
    vi.stubEnv("PAYLOAD_ENABLED", "off");
    vi.stubEnv("PAYLOAD_SECRET", SECRET);
    const res = await start(signPreview(claims(), SECRET));
    expect(res.status).toBe(404);
    expect(draft.enable).not.toHaveBeenCalled();
    expect(jar.set).not.toHaveBeenCalled();
  });
});

describe("GET /api/cms-preview/exit", () => {
  const exit = async (query = "") => {
    const { GET } = await import("../src/app/api/cms-preview/exit/route.ts");
    return GET(new Request(`https://shop.example.test/api/cms-preview/exit${query}`));
  };

  it("draft mode off, the cookie expired on path /, back to the shop in the same language", async () => {
    const res = await exit("?to=bn");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/bn");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(draft.disable).toHaveBeenCalledTimes(1);
    expect(jar.set).toHaveBeenCalledWith(
      expect.objectContaining({ name: CMS_PREVIEW_COOKIE, value: "", path: "/", maxAge: 0 }),
    );
    // Only "/" or "/bn": never another site.
    expect((await exit("?to=https://evil.example")).headers.get("location")).toBe("/");
  });

  it("a theme preview in the same browser keeps draft mode", async () => {
    jar.has.mockImplementation((name: string) => name === PREVIEW_COOKIE);
    await exit();
    expect(draft.disable).not.toHaveBeenCalled();
    expect(jar.set).toHaveBeenCalledWith(expect.objectContaining({ name: CMS_PREVIEW_COOKIE }));
  });
});

describe("who the preview opens for", () => {
  const session = (over: Partial<PreviewClaims> = {}) =>
    signPreview(claims({ use: "session", ...over }), SECRET);
  const state = async () => (await import("../src/lib/cms/preview.ts")).cmsPreviewSession();

  it("a visitor (no draft mode): no preview, and the cookie is not even read", async () => {
    cmsOn();
    jar.get.mockReturnValue({ value: session() });
    expect(await state()).toBeNull();
    expect(jar.get).not.toHaveBeenCalled();
  });

  it("draft mode alone (a theme preview, a copied bypass cookie) is not enough", async () => {
    cmsOn();
    draft.isEnabled = true;
    expect(await state()).toBeNull();
  });

  it("draft mode with a valid session token: that document only", async () => {
    cmsOn();
    draft.isEnabled = true;
    jar.get.mockReturnValue({ value: session() });
    const got = await state();
    expect(got).toMatchObject({ collection: "posts", id: "12" });
    expect(opensDocument(got, "posts", "12")).toBe(true);
    expect(opensDocument(got, "posts", "13")).toBe(false);
    expect(opensDocument(got, "pages", "12")).toBe(false);
    expect(opensDocument(null, "posts", "12")).toBe(false);
  });

  it("an expired session, a link token in the cookie, or the CMS off: no preview", async () => {
    cmsOn();
    draft.isEnabled = true;
    jar.get.mockReturnValue({ value: session({ exp: Math.floor(NOW / 1000) }) });
    expect(await state()).toBeNull();
    vi.resetModules();
    jar.get.mockReturnValue({ value: signPreview(claims(), SECRET) });
    expect(await state()).toBeNull();
    vi.resetModules();
    vi.stubEnv("PAYLOAD_ENABLED", "off");
    jar.get.mockReturnValue({ value: session() });
    expect(await state()).toBeNull();
  });
});

describe("the preview page", () => {
  const open = async (collection: string, id: string, locale = "en") => {
    const { default: Page, metadata } =
      await import("../src/app/[locale]/cms-preview/[collection]/[id]/page.tsx");
    const html = renderToStaticMarkup(
      await Page({ params: Promise.resolve({ locale, collection, id }) }),
    );
    return { html, metadata };
  };
  const signedIn = (over: Partial<PreviewClaims> = {}) => {
    cmsOn();
    draft.isEnabled = true;
    jar.get.mockReturnValue({ value: signPreview(claims({ use: "session", ...over }), SECRET) });
  };

  it("a visitor without the cookies gets a 404, and no draft is read", async () => {
    cmsOn();
    await expect(open("posts", "12")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(drafts.article).not.toHaveBeenCalled();
  });

  it("an open preview of an account that was switched off is a 404 on the next request", async () => {
    signedIn();
    drafts.may.mockResolvedValue(false);
    await expect(open("posts", "12")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(drafts.may).toHaveBeenCalledWith(expect.anything(), "5");
    expect(drafts.article).not.toHaveBeenCalled();
  });

  it("a session for one document does not open another, or another collection", async () => {
    signedIn();
    await expect(open("posts", "13")).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(open("pages", "12")).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(open("users", "12")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(drafts.article).not.toHaveBeenCalled();
    expect(drafts.page).not.toHaveBeenCalled();
  });

  it("the draft article with a visible Preview bar and an exit link; noindex", async () => {
    signedIn();
    drafts.article.mockResolvedValue({ kind: "article" });
    const { html, metadata } = await open("posts", "12", "bn");
    expect(drafts.article).toHaveBeenCalledWith(expect.anything(), "12", "bn");
    expect(html).toContain("article:article");
    expect(html).toContain('role="status"');
    expect(html).toContain("cmsPreviewBar");
    expect(html).toContain('href="/api/cms-preview/exit?to=bn"');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("the draft page through the public page's component, with the bar", async () => {
    signedIn({ collection: "pages", id: "3" });
    const view = { title: "Privacy" };
    drafts.page.mockResolvedValue({ slug: "privacy", en: view, bn: null });
    const { html } = await open("pages", "3");
    expect(html).toContain("page:privacy");
    expect(html).toContain('href="/api/cms-preview/exit?to=en"');
    // A language with no text yet, or a document that is gone: the bar and a note, not a 500.
    for (const [locale, page] of [
      ["bn", { slug: "privacy", en: view, bn: null }],
      ["en", null],
    ] as const) {
      vi.resetModules();
      drafts.page.mockResolvedValue(page);
      const empty = (await open("pages", "3", locale)).html;
      expect(empty).toContain("cmsPreviewEmpty");
      expect(empty).toContain("/api/cms-preview/exit");
      expect(empty).not.toContain("page:privacy");
    }
  });
});

describe("proxy: a preview is never shared or indexed", () => {
  const run = async (path: string, cookie?: string) => {
    const { default: proxy } = await import("../src/proxy.ts");
    return proxy(
      new NextRequest(
        `https://${site.domains[0]}${path}`,
        cookie ? { headers: { cookie } } : undefined,
      ),
    );
  };
  const preview = `${BYPASS_COOKIE}=abc; ${CMS_PREVIEW_COOKIE}=x.y`;

  it("the preview routes: private, no-store and noindex, with or without cookies", async () => {
    for (const path of ["/api/cms-preview", "/api/cms-preview/exit"]) {
      for (const cookie of [undefined, preview]) {
        const res = await run(path, cookie);
        for (const [k, v] of Object.entries(PREVIEW_HEADERS)) expect(res.headers.get(k)).toBe(v);
      }
    }
  });

  it("every response to a browser in a preview: private, no-store and noindex", async () => {
    for (const cookie of [preview, `${CMS_PREVIEW_COOKIE}=x.y`]) {
      const res = await run("/api/health", cookie);
      for (const [k, v] of Object.entries(PREVIEW_HEADERS)) expect(res.headers.get(k)).toBe(v);
    }
  });

  it("a visitor is left alone: no header on shop paths, no cookie written on a preview path", async () => {
    expect((await run("/api/health", "cart=1")).headers.get("cache-control")).toBeNull();
    expect((await run("/api/cms-preview", "cart=1")).headers.get("set-cookie")).toBeNull();
  });

  it("draft mode is kept during a CMS preview, and ended once its session cookie is gone", async () => {
    expect((await run("/api/health", preview)).headers.get("set-cookie")).toBeNull();
    expect(
      (await run("/api/cms-preview", `${BYPASS_COOKIE}=abc`)).headers.get("set-cookie"),
    ).toBeNull();
    const stale = await run("/api/health", `${BYPASS_COOKIE}=abc`);
    expect(stale.headers.get("set-cookie")).toMatch(new RegExp(`${BYPASS_COOKIE}=;`));
  });
});
