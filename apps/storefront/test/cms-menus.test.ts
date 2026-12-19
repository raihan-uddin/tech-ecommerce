import { describe, expect, it } from "vitest";
import {
  CATALOGUE_UNREACHABLE,
  checkMenuTarget,
  emptyCatalogue,
  linkNeedsCatalogue,
  normalizeInternalPath,
} from "../src/lib/cms/menu-target.ts";
import { presentMenu } from "../src/lib/cms/menu-view.ts";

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
      message: expect.stringMatching(/not published/),
    });
    expect(checkMenuTarget({ type: "page", value: "not-a-page" }, pages)).toMatchObject({
      message: expect.stringMatching(/shop's pages/),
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
      message: expect.stringMatching(/starts with/),
    });
    expect(normalizeInternalPath("/../admin")).toMatchObject({
      error: expect.stringMatching(/not a public page/),
    });
    expect(checkMenuTarget({ type: "path", value: "/no-such-page" }, pages)).toMatchObject({
      message: expect.stringMatching(/not a page/),
    });
    expect(checkMenuTarget({ type: "category", value: "missing" }, pages)).toMatchObject({
      message: expect.stringMatching(/no category/),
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
