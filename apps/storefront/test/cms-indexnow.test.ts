import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { altRequired } from "../src/payload/collections/media.ts";
import { Pages } from "../src/payload/collections/pages.ts";
import { Posts } from "../src/payload/collections/posts.ts";
import { ENDPOINT, contentUrls, indexNowContent, indexNowSite } from "../src/payload/indexnow.ts";

// IndexNow on publish (issue 586) and the alt text rule (issue 583), without a database: the
// HTTP call and Payload's lookups are fakes. The real saves are in cms-local-api.test.ts.

const domain = (JSON.parse(process.env.TN_SITE ?? "{}") as { domains: string[] }).domains[0]!;
const origin = `https://${domain}`;
const key = "indexnow-test-key";

const body = (text: string) => ({
  root: { type: "root", children: [{ type: "paragraph", children: [{ type: "text", text }] }] },
});
const article = (bn: boolean) => ({
  id: 7,
  _status: "published",
  slug: "best-2mp-cameras",
  title: { en: "Best 2MP cameras", bn: bn ? "সেরা ২ মেগাপিক্সেল ক্যামেরা" : "" },
  body: { en: body("Words."), bn: bn ? body("লেখা।") : null },
});

describe("IndexNow for CMS content (issue 586)", () => {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => new Response(null, { status: 202 }),
  );
  const warn = vi.fn();
  const findByID = vi.fn();
  const run = (collection: string, doc: unknown, previousDoc?: unknown, context = {}) =>
    indexNowContent({
      collection: { slug: collection },
      context,
      doc,
      previousDoc,
      req: { payload: { findByID, logger: { warn } } },
    } as never);
  const sent = () =>
    fetchMock.mock.calls.map(([url, init]) => ({
      url,
      ...(JSON.parse(String(init.body)) as { urlList: string[] }),
    }));

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("INDEXNOW_KEY", key);
    vi.stubEnv("SITE_URL", origin);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("runs after a save of an article and of a page", () => {
    expect(Posts.hooks?.afterChange).toContain(indexNowContent);
    expect(Pages.hooks?.afterChange).toContain(indexNowContent);
  });

  it("a published article is sent once, with its English and /bn URLs", async () => {
    findByID.mockResolvedValue(article(true));
    const doc = { id: 7, _status: "published", slug: "best-2mp-cameras" };
    await expect(run("posts", doc)).resolves.toBe(doc);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(findByID).toHaveBeenCalledWith(
      expect.objectContaining({ collection: "posts", id: 7, locale: "all" }),
    );
    expect(sent()).toEqual([
      {
        url: ENDPOINT,
        host: domain,
        key,
        keyLocation: `${origin}/${key}.txt`,
        urlList: [`${origin}/guides/best-2mp-cameras`, `${origin}/bn/guides/best-2mp-cameras`],
      },
    ]);
  });

  it("leaves out /bn while Bangla is not written (that page is noindex)", async () => {
    findByID.mockResolvedValue(article(false));
    await run("posts", { id: 7, _status: "published" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent()[0]?.urlList).toEqual([`${origin}/guides/best-2mp-cameras`]);
  });

  it("a page is /{slug}; a slug change sends the new address only", async () => {
    findByID.mockResolvedValue({
      _status: "published",
      slug: "refund",
      title: { en: "Refund policy", bn: "রিফান্ড নীতি" },
    });
    await run("pages", { id: 3, _status: "published" }, { _status: "published", slug: "returns" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent()[0]?.urlList).toEqual([`${origin}/refund`, `${origin}/bn/refund`]);
  });

  it("sends nothing for a draft, an autosave, an unpublish or a seed", async () => {
    await run("posts", { id: 7, _status: "draft" });
    // Unpublish: the page is gone, and the backend does not send removed pages either.
    await run("posts", { id: 7, _status: "draft" }, { id: 7, _status: "published" });
    await run("pages", { id: 3, _status: "published" }, undefined, { disableRevalidate: true });
    expect(findByID).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is off without a valid key, without SITE_URL and on a host that is not production", () => {
    const on: NodeJS.ProcessEnv = { NODE_ENV: "test", INDEXNOW_KEY: key, SITE_URL: origin };
    expect(indexNowSite(on)).toEqual({ origin, host: domain, key });
    expect(indexNowSite({ ...on, SITE_URL: `https://www.${domain}` })?.host).toBe(`www.${domain}`);
    expect(indexNowSite({ ...on, INDEXNOW_KEY: "short" })).toBeNull();
    expect(indexNowSite({ ...on, INDEXNOW_KEY: undefined })).toBeNull();
    expect(indexNowSite({ ...on, SITE_URL: undefined })).toBeNull();
    expect(indexNowSite({ ...on, SITE_URL: `https://staging.${domain}` })).toBeNull();
    expect(indexNowSite({ ...on, SITE_URL: "http://localhost:3000" })).toBeNull();
  });

  it("does not look up or send anything on staging", async () => {
    vi.stubEnv("SITE_URL", `https://staging.${domain}`);
    await run("posts", { id: 7, _status: "published" });
    expect(findByID).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a failed ping or lookup is logged and the save goes on", async () => {
    findByID.mockResolvedValue(article(true));
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    const doc = { id: 7, _status: "published" };
    await expect(run("posts", doc)).resolves.toBe(doc);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith("[indexnow] failed: TypeError"));

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await run("posts", doc);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith("[indexnow] answered 403"));

    findByID.mockRejectedValueOnce(new Error("no connection"));
    await expect(run("posts", doc)).resolves.toBe(doc);
    expect(warn).toHaveBeenCalledWith("[indexnow] lookup failed: no connection");
  });

  it("drafts and other collections have no URL", () => {
    expect(contentUrls("posts", { ...article(true), _status: "draft" }, origin)).toEqual([]);
    expect(contentUrls("authors", article(true), origin)).toEqual([]);
    expect(contentUrls("posts", null, origin)).toEqual([]);
  });
});

describe("Image alt text (issue 583)", () => {
  const findByID = vi.fn();
  const check = (value: unknown, locale: string, id?: number) =>
    altRequired(value as never, { id, req: { locale, payload: { findByID } } } as never);

  afterEach(() => vi.clearAllMocks());

  it("is required in English, and blank text is not alt text", async () => {
    expect(await check("A dome camera", "en")).toBe(true);
    expect(await check("", "en", 1)).toBe("Alt text is required");
    expect(await check("   ", "en", 1)).toBe("Alt text is required");
    expect(await check(undefined, "en")).toBe("Alt text is required");
    expect(findByID).not.toHaveBeenCalled();
  });

  it("is optional in Bangla only when the image has English alt text", async () => {
    findByID.mockResolvedValueOnce({ alt: "A dome camera" });
    expect(await check("", "bn", 1)).toBe(true);
    expect(findByID).toHaveBeenCalledWith(
      expect.objectContaining({ collection: "media", id: 1, locale: "en" }),
    );
    findByID.mockResolvedValueOnce({ alt: null });
    expect(await check("", "bn", 1)).toBe("Alt text is required");
    // A first upload made in Bangla: there is no English alt to fall back to.
    expect(await check(undefined, "bn")).toBe("Alt text is required");
    expect(await check("ডোম ক্যামেরা", "bn")).toBe(true);
  });
});
