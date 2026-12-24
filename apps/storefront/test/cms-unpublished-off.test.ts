import { beforeEach, describe, expect, it, vi } from "vitest";

// While the shop does not read the CMS, the pages that staff unpublished there stay 404 (issue
// 1893): deploy.sh names them in CMS_UNPUBLISHED_PAGES.

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: vi.fn() }));

const page = (title: string) => ({ title, status: "approved", body: "Text", returnFormNote: "n" });
vi.stubEnv(
  "TN_CONTENT",
  JSON.stringify(
    Object.fromEntries(
      ["terms", "refund", "warranty", "track-order"].map((s) => [s, { en: page(s), bn: page(s) }]),
    ),
  ),
);
const { getContentDoc, hasContentPage, returnFormNote } = await import("../src/lib/content.ts");
const { contentNav, resolveContentPage, sitemapContentDocs } =
  await import("../src/lib/data/cms-pages.ts");

beforeEach(() => {
  vi.stubEnv("PAYLOAD_ENABLED", "");
  vi.stubEnv("CMS_SHOP_DATABASE_URL", "");
  vi.stubEnv("CMS_UNPUBLISHED_PAGES", "terms,warranty,track-order");
});

describe("a page unpublished in the CMS, with CMS reading off", () => {
  it.each(["en", "bn"] as const)("is 404 and in no menu (%s)", async (locale) => {
    expect((await resolveContentPage("terms", locale)).outcome).toBe("not-found");
    expect((await resolveContentPage("refund", locale)).outcome).toBe("markdown");
    expect(await contentNav(locale, ["terms", "refund"])).toEqual([
      { slug: "refund", title: "refund" },
    ]);
    // Header, footer, checkout and the "page not found" links all ask this.
    expect([hasContentPage("terms", locale), hasContentPage("refund", locale)]).toEqual([
      false,
      true,
    ]);
    expect(returnFormNote(locale)).toBeUndefined();
  });

  it("is not in the sitemap: that lists the release's texts", async () => {
    expect(await sitemapContentDocs("terms")).toBe("fallback");
    expect(getContentDoc("terms", "en")).toBeUndefined();
    expect(getContentDoc("refund", "en")).toBeDefined();
  });

  it("the order lookup keeps its page and text, as with the CMS on", async () => {
    expect((await resolveContentPage("track-order", "en")).outcome).toBe("markdown");
  });

  it("the list counts only while the shop does not read the CMS, and may be empty", () => {
    vi.stubEnv("CMS_SHOP_DATABASE_URL", "postgres://shop@db/payload");
    expect(hasContentPage("terms", "en")).toBe(true);
    vi.stubEnv("CMS_SHOP_DATABASE_URL", "");
    vi.stubEnv("CMS_UNPUBLISHED_PAGES", "");
    expect(hasContentPage("terms", "en")).toBe(true);
  });
});
