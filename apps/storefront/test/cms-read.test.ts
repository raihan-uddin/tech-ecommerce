import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shop reads the CMS with its own read-only access (issue 586): "off" and "cannot be read" are
// different answers, and an outage never brings an unpublished page back from the release's files.

const unstable_cache = vi.fn((fn: () => unknown) => fn);
vi.mock("next/cache", () => ({ unstable_cache }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: (fn: unknown) => fn,
}));
const loadPageSnapshot = vi.fn();
vi.mock("../src/lib/cms/page-snapshot.ts", () => ({ loadPageSnapshot }));
const findGlobal = vi.fn();
const getPayload = vi.fn(async () => ({ findGlobal, find: async () => ({ docs: [] }) }));
vi.mock("payload", () => ({ getPayload }));
vi.mock("@payload-config", () => ({ default: {} }));

const { CmsUnreadable, forgetCmsReads } = await import("../src/lib/data/cms-read.ts");
const { cmsPages, quotedContentPage, resolveContentPage, sitemapContentDocs } =
  await import("../src/lib/data/cms-pages.ts");
const { cmsMenuDocument } = await import("../src/lib/data/cms-menus.ts");
const { guideCatalogue } = await import("../src/lib/data/cms.ts");
const { cmsEnabled, shopReadsCms } = await import("../src/payload/enabled.ts");

const down = () => Promise.reject(new Error("connection refused"));

beforeEach(() => {
  vi.stubEnv("PAYLOAD_ENABLED", "");
  vi.stubEnv("CMS_SHOP_DATABASE_URL", "postgres://shop@db.invalid/payload");
  vi.spyOn(console, "error").mockImplementation(() => {});
  forgetCmsReads();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("the shop's switch", () => {
  it("lets the readers read, and nothing else: the preview and the admin stay off", async () => {
    expect(shopReadsCms()).toBe(true);
    expect(cmsEnabled()).toBe(false);
    const { GET } = await import("../src/app/api/cms-preview/route.ts");
    const res = await GET(new Request("https://shop.test/api/cms-preview?token=x") as never);
    expect(res.status).toBe(404);
    // Never in the CMS's own container.
    expect(shopReadsCms({ CMS_SHOP_DATABASE_URL: "x", PAYLOAD_ADMIN: "on" })).toBe(false);
  });

  it("off: the files of the release, and no Payload", async () => {
    vi.stubEnv("CMS_SHOP_DATABASE_URL", "");
    expect(await cmsPages()).toBeNull();
    expect((await resolveContentPage("privacy", "en")).outcome).toBe("markdown");
    expect(await cmsMenuDocument()).toBeNull();
    expect(getPayload).not.toHaveBeenCalled();
  });

  it("a release's pages carry the CMS tags, so the first signal after a deploy drops them", async () => {
    vi.stubEnv("CMS_SHOP_DATABASE_URL", "");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    vi.resetModules();
    unstable_cache.mockClear();
    const read = vi.fn(async () => null);
    unstable_cache.mockImplementation(() => read);
    const { cmsReader } = await import("../src/lib/data/cms-read.ts");
    expect(await cmsReader("cms:pages", async () => null)()).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
    for (const [, , options] of unstable_cache.mock.calls as unknown as [
      unknown,
      unknown,
      object,
    ][])
      expect(options).toMatchObject({ tags: ["cms:pages"] });
    unstable_cache.mockImplementation((fn) => fn);
  });
});

describe("the CMS database cannot be read", () => {
  it("an unpublished page stays a 404, a published one keeps its text", async () => {
    const privacy = { slug: "privacy", en: { title: "From the CMS" }, bn: null };
    loadPageSnapshot.mockResolvedValueOnce({
      status: { terms: "unpublished", privacy: "published" },
      pages: [privacy],
    });
    await cmsPages();
    loadPageSnapshot.mockImplementation(down);
    expect((await resolveContentPage("terms", "en")).outcome).toBe("not-found");
    expect(await sitemapContentDocs("terms")).toBe("hide");
    expect(await resolveContentPage("privacy", "en")).toMatchObject({
      outcome: "cms",
      view: { title: "From the CMS" },
    });
  });

  it("nothing in memory: an info page fails (Next keeps its last copy), never the file", async () => {
    loadPageSnapshot.mockImplementation(down);
    await expect(resolveContentPage("terms", "en")).rejects.toThrow(CmsUnreadable);
    await expect(sitemapContentDocs("terms")).rejects.toThrow(CmsUnreadable);
    // The home page only quotes "about" and the FAQ: it goes on without them.
    expect((await quotedContentPage("about", "en")).outcome).toBe("not-found");
  });

  it("the header and footer use the last menus, else the generated ones", async () => {
    findGlobal.mockImplementation(down);
    expect(await cmsMenuDocument()).toBeNull();
    expect(await guideCatalogue()).toEqual(expect.anything());
    findGlobal.mockResolvedValueOnce({ id: 1 });
    expect(await cmsMenuDocument()).toEqual({ id: 1 });
    findGlobal.mockImplementation(down);
    expect(await cmsMenuDocument()).toEqual({ id: 1 });
  });
});

it("Payload in the shop's container never migrates, seeds, runs jobs or gets the CMS's secret", () => {
  const config = readFileSync(new URL("../src/payload.config.ts", import.meta.url), "utf8");
  expect(config).toContain("...(!readOnly && { prodMigrations: migrations })");
  expect(config).toContain("disableCreateDatabase: readOnly");
  expect(config).toMatch(/onInit: async \(payload\) => \{\s*if \(readOnly\) \{/);
  expect(config).toMatch(/autoRun: env.PAYLOAD_ADMIN === "on" \?/);
  expect(config).toMatch(/secret: readOnly \? randomBytes/);
});

it("an image's address in the shop comes from the public address alone, without storage keys", async () => {
  vi.doUnmock("@payload-config");
  vi.doUnmock("payload");
  vi.stubEnv("PAYLOAD_S3_FILE_URL", "https://cms-media.shop.test");
  vi.resetModules();
  const config = await (await import("../src/payload.config.ts")).default;
  const media = config.collections.find(({ slug }) => slug === "media")!;
  const url = media.fields.find((field) => "name" in field && field.name === "url") as {
    hooks: { afterRead: ((args: object) => unknown)[] };
  };
  let value: unknown = "/cms/api/media/file/camera.webp";
  for (const hook of url.hooks.afterRead)
    value = await hook({ value, data: { filename: "camera.webp" }, req: { payload: { config } } });
  expect(value).toBe("https://cms-media.shop.test/camera.webp");
}, 30_000);
