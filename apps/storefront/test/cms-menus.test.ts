import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CATALOGUE_UNREACHABLE,
  checkMenuTarget,
  emptyCatalogue,
  linkNeedsCatalogue,
  normalizeInternalPath,
} from "../src/lib/cms/menu-target.ts";
import { presentMenu } from "../src/lib/cms/menu-view.ts";
import { CATALOGUE_PAGE_SIZE, everyRow } from "../src/payload/menu-catalogue.ts";
import { noteDraftMenus, revalidateMenus } from "../src/payload/revalidate-content.ts";
import { signalTimes } from "../src/payload/shop-signal.ts";

const pages = emptyCatalogue({
  publishedPages: new Set(["privacy", "terms"]),
  draftPages: new Set(["returns"]),
  markdownPages: new Set(["warranty"]),
  guides: new Set(["nvr-vs-xvr"]),
  authors: new Set(["rafiq"]),
  stores: new Set(["dhaka"]),
  catalogue: true,
  categories: new Map([
    ["cctv", "/cctv"],
    ["ip-camera", "/cctv/ip-camera"],
  ]),
  categoryPaths: new Set(["/cctv", "/cctv/ip-camera"]),
  brands: new Set(["hikvision"]),
});

describe("menu links", () => {
  it("accepts a published page, a markdown page and the order form", () => {
    expect(checkMenuTarget({ type: "page", value: "privacy" }, pages)).toEqual({
      ok: true,
      path: "/privacy",
    });
    expect(checkMenuTarget({ type: "page", value: "/warranty" }, pages).ok).toBe(true);
    expect(checkMenuTarget({ type: "path", value: "/track-order" }, pages)).toEqual({
      ok: true,
      path: "/track-order",
    });
  });

  it("refuses a draft page and an unknown slug", () => {
    expect(checkMenuTarget({ type: "page", value: "returns" }, pages).ok).toBe(false);
    expect(checkMenuTarget({ type: "page", value: "returns" }, pages)).toMatchObject({
      message: { en: expect.stringMatching(/not published/) },
    });
    expect(checkMenuTarget({ type: "page", value: "not-a-page" }, pages)).toMatchObject({
      message: { en: expect.stringMatching(/shop's pages/) },
    });
  });

  it("refuses a category or brand when the catalogue cannot be read", () => {
    const offline = emptyCatalogue({ catalogue: false });
    expect(checkMenuTarget({ type: "category", value: "cctv" }, offline).ok).toBe(false);
    expect(checkMenuTarget({ type: "category", value: "cctv" }, offline)).toMatchObject({
      message: CATALOGUE_UNREACHABLE,
    });
    expect(linkNeedsCatalogue({ type: "category", value: "cctv" })).toBe(true);
    expect(linkNeedsCatalogue({ type: "page", value: "privacy" })).toBe(false);
    expect(linkNeedsCatalogue({ type: "path", value: "/contact" })).toBe(false);
  });

  it("resolves category, brand and internal paths, and rejects the rest", () => {
    expect(checkMenuTarget({ type: "category", value: "ip-camera" }, pages)).toEqual({
      ok: true,
      path: "/cctv/ip-camera",
    });
    expect(checkMenuTarget({ type: "brand", value: "hikvision" }, pages)).toEqual({
      ok: true,
      path: "/brand/hikvision",
    });
    expect(checkMenuTarget({ type: "path", value: "/bn/privacy/" }, pages)).toEqual({
      ok: true,
      path: "/privacy",
    });
    expect(checkMenuTarget({ type: "path", value: "/guides/nvr-vs-xvr" }, pages).ok).toBe(true);
    expect(checkMenuTarget({ type: "path", value: "/author/rafiq" }, pages).ok).toBe(true);
    expect(checkMenuTarget({ type: "path", value: "/stores/dhaka" }, pages).ok).toBe(true);
    expect(checkMenuTarget({ type: "path", value: "https://example.com" }, pages)).toMatchObject({
      message: { en: expect.stringMatching(/starts with/) },
    });
    expect(normalizeInternalPath("/../admin")).toMatchObject({
      error: { en: expect.stringMatching(/not a public page/) },
    });
    expect(checkMenuTarget({ type: "path", value: "/no-such-page" }, pages)).toMatchObject({
      message: { en: expect.stringMatching(/not a page/) },
    });
    expect(checkMenuTarget({ type: "category", value: "missing" }, pages)).toMatchObject({
      message: { en: expect.stringMatching(/no category/) },
    });
  });
});

describe("published menu", () => {
  const doc = {
    _status: "published" as const,
    megaItems: [
      {
        label: { en: "Help", bn: "" },
        link: { type: "page", value: "privacy" },
        columns: [
          {
            heading: { en: "Policies", bn: "" },
            links: [{ label: { en: "Terms", bn: "" }, link: { type: "page", value: "terms" } }],
          },
        ],
      },
    ],
    footerColumns: [
      {
        heading: { en: "Company", bn: "কোম্পানি" },
        links: [
          { label: { en: "Privacy", bn: "গোপনীয়তা" }, link: { type: "page", value: "privacy" } },
        ],
      },
    ],
  };

  it("maps English onto the category bar and leaves an empty Bangla label on the generated menu", () => {
    const en = presentMenu(doc, "en", pages, (path) => `/en${path}`);
    expect(en?.nav?.categories).toEqual([
      expect.objectContaining({
        name: "Help",
        path: "/privacy",
        children: [expect.objectContaining({ name: "Terms", path: "/terms" })],
      }),
    ]);
    expect(en?.nav?.megaMenus["cms-menu-0"]?.columns[0]?.links[0]).toEqual({
      label: "Terms",
      href: "/en/terms",
    });
    expect(en?.footer).toEqual([
      { title: "Company", links: [{ label: "Privacy", href: "/privacy" }] },
    ]);
    expect(presentMenu(doc, "bn", pages, (path) => path)?.nav).toBeNull();
    expect(presentMenu(doc, "bn", pages, (path) => path)?.footer?.[0]?.title).toBe("কোম্পানি");
  });

  it("hides a draft and drops a link whose target has gone", () => {
    expect(presentMenu({ ...doc, _status: "draft" }, "en", pages, (path) => path)).toBeNull();
    const gone = presentMenu(
      {
        _status: "published",
        megaItems: [{ label: { en: "Cameras" }, link: { type: "category", value: "gone" } }],
      },
      "en",
      pages,
      (path) => path,
    );
    expect(gone).toBeNull();
  });
});

describe("catalogue lists are read to the end (review L1)", () => {
  const pager = (total: number, key: string) => {
    const calls: string[] = [];
    const get = async (path: string) => {
      calls.push(path);
      const url = new URL(path, "http://x");
      const limit = Number(url.searchParams.get("limit"));
      const offset = Number(url.searchParams.get("offset"));
      const rows = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => ({
        handle: `b${offset + i}`,
      }));
      return new Response(JSON.stringify({ [key]: rows, count: total }));
    };
    return { get, calls };
  };

  it("pages past 200 brands and 500 categories", async () => {
    const brands = pager(450, "brands");
    const rows = await everyRow<{ handle: string }>(brands.get, "/store/brands?", "brands");
    expect(rows).toHaveLength(450);
    expect(rows?.at(-1)?.handle).toBe("b449");
    expect(brands.calls).toEqual([
      `/store/brands?limit=${CATALOGUE_PAGE_SIZE}&offset=0`,
      `/store/brands?limit=${CATALOGUE_PAGE_SIZE}&offset=200`,
      `/store/brands?limit=${CATALOGUE_PAGE_SIZE}&offset=400`,
    ]);
    const categories = pager(1201, "product_categories");
    const all = await everyRow(
      categories.get,
      "/store/product-categories?fields=id,handle",
      "product_categories",
    );
    expect(all).toHaveLength(1201);
    expect(categories.calls[1]).toBe(
      `/store/product-categories?fields=id,handle&limit=${CATALOGUE_PAGE_SIZE}&offset=200`,
    );
  });

  it("gives up (null) when a page fails, so links are refused rather than wrongly accepted", async () => {
    let n = 0;
    const get = async () =>
      ++n === 2
        ? new Response("down", { status: 503 })
        : new Response(JSON.stringify({ brands: [{ handle: "a" }], count: 5 }));
    expect(await everyRow(get, "/store/brands?", "brands")).toBeNull();
  });
});

describe("menu cache refresh only on publish or unpublish (review M1)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("pings the shop on publish and unpublish, never on a draft autosave", async () => {
    vi.stubEnv("STOREFRONT_INTERNAL_URL", "http://shop.internal");
    vi.stubEnv("CMS_REVALIDATE_SECRET", "x".repeat(32));
    signalTimes.pause = 0;
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const updatedAt = new Date().toISOString();
    const findGlobal = vi.fn(async () => ({ updatedAt }));
    // As a real save runs: beforeOperation notes the kind of save, afterChange reads it.
    const run = async (_status: string, args: object, operation = "update") => {
      const req = { context: {}, payload: { findGlobal } };
      await noteDraftMenus({ args, operation, req } as never);
      return revalidateMenus({ context: req.context, doc: { _status, updatedAt }, req } as never);
    };

    await run("draft", { draft: true, autosave: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(findGlobal).not.toHaveBeenCalled(); // nothing waits for an autosave

    await run("published", {});
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await run("draft", {}); // an unpublish
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    // An old version put back as a draft replaces the live menus.
    await run("draft", { draft: true }, "restoreVersion");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const [, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ tags: ["cms:menus"] });
  });
});
