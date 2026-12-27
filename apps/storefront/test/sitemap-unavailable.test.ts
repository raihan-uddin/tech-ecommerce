import { afterEach, beforeEach, expect, it, vi } from "vitest";

// A sitemap that cannot be made answers 503 and is not cached, so a search engine comes back
// later (issue 1891): never a 500, and never a list with pages that staff unpublished.

vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: (fn: unknown) => fn,
}));
const loadPageSnapshot = vi.fn();
vi.mock("../src/lib/cms/page-snapshot.ts", () => ({ loadPageSnapshot }));
vi.mock("payload", () => ({ getPayload: async () => ({}) }));
vi.mock("@payload-config", () => ({ default: {} }));
vi.mock("../src/lib/bangla-site.ts", () => ({ shownLocales: async () => ["en", "bn"] }));
const readBusinessSettings = vi.fn(async () => null);
const readPublishedTheme = vi.fn(async () => null);
vi.mock("../src/lib/data/settings.ts", async (original) => ({
  ...(await original<object>()),
  readBusinessSettings,
  readPublishedTheme,
}));
vi.mock("../src/lib/data/flash-deal.ts", () => ({ getFlashDeal: async () => null }));
vi.mock("../src/lib/data/comparisons.ts", () => ({ getComparisons: async () => [] }));
vi.mock("../src/lib/data/campaigns.ts", () => ({ getCampaigns: async () => [] }));
vi.mock("../src/lib/data/offers.ts", () => ({ getCoupons: async () => [] }));
vi.mock("../src/lib/data/cms.ts", () => ({ guideCatalogue: async () => null }));
vi.mock("../src/lib/builder/server.ts", () => ({ builderOn: async () => false }));
vi.mock("../src/lib/data/categories.ts", () => ({ listCategories: async () => [] }));
vi.mock("../src/lib/data/filter-pages.ts", () => ({ getFilterPages: async () => [] }));
vi.mock("../src/lib/data/redirects.ts", () => ({ getCachedRedirectRules: async () => [] }));
vi.mock("../src/lib/data/facets.ts", () => ({
  readBrands: async () => [],
  getCategoryMeta: async () => ({}),
}));
vi.mock("../src/lib/data/products.ts", () => ({
  listProductsForSitemap: async () => [],
  listPricedCategoryIds: async () => [],
}));

const { forgetCmsReads } = await import("../src/lib/data/cms-read.ts");
const { MedusaUnavailableError } = await import("../src/lib/data/store.ts");
const { dynamic, GET } = await import("../src/app/sitemaps/[file]/route.ts");

const sitemap = (file: string) =>
  GET(new Request("https://shop.test/"), { params: Promise.resolve({ file }) });
const unavailable = async (file: string) => {
  const res = await sitemap(file);
  expect(res.status).toBe(503);
  expect(res.headers.get("retry-after")).toBe("600");
  expect(res.headers.get("cache-control")).toBe("no-store");
};
const cmsDown = () => loadPageSnapshot.mockRejectedValue(new Error("connection refused"));

beforeEach(() => {
  vi.stubEnv("PAYLOAD_ENABLED", "");
  vi.stubEnv("CMS_SHOP_DATABASE_URL", "postgres://shop@db.invalid/payload");
  vi.spyOn(console, "error").mockImplementation(() => {});
  forgetCmsReads();
  loadPageSnapshot.mockResolvedValue({ status: { terms: "unpublished" }, pages: [] });
});
afterEach(() => vi.unstubAllEnvs());

// A stored route handler answers 500, not 503, while the backend is away (e2e: backend-away.spec.ts).
it("is made per request, also when the build had a backend", () => {
  expect(dynamic).toBe("force-dynamic");
});

it.each(["nope.xml", "pages", "pages.txt"])("%s is no sitemap: 404", async (file) => {
  expect((await sitemap(file)).status).toBe(404);
});

it.each(["pages.xml", "bn.xml"])("%s: 503 while the CMS cannot be read", async (file) => {
  cmsDown();
  await unavailable(file);
});

it.each(["pages.xml", "bn.xml"])("%s: 503 while the backend is away", async (file) => {
  readBusinessSettings.mockRejectedValueOnce(new MedusaUnavailableError("down"));
  await unavailable(file);
});

// Pages that are switched off (Bangla site, package builder) must not be listed (issue 1996).
it("503 while the shop's switches cannot be read", async () => {
  readPublishedTheme.mockRejectedValueOnce(new MedusaUnavailableError("down"));
  await unavailable("categories.xml");
});

it("a CMS that was read before: the last answer counts, unpublished pages stay out", async () => {
  await sitemap("pages.xml");
  cmsDown();
  const res = await sitemap("pages.xml");
  expect(res.status).toBe(200);
  const xml = await res.text();
  expect(xml).toMatch(/\/track-order<\/loc>/);
  expect(xml).not.toMatch(/\/terms<\/loc>/);
});

it("a sitemap without CMS pages does not need the CMS", async () => {
  cmsDown();
  expect((await sitemap("products.xml")).status).toBe(200);
});

it("another error is not hidden", async () => {
  readBusinessSettings.mockRejectedValueOnce(new Error("a bug"));
  await expect(sitemap("pages.xml")).rejects.toThrow("a bug");
});
