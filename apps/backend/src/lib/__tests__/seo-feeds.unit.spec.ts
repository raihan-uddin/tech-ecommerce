import {
  feedReadBase,
  httpOrigin,
  loadFeedStatus,
  parseFeedStatus,
  publicSiteUrl,
  readFeedStatus,
} from "../seo-feeds";

const counts = {
  included: 2,
  excluded: { no_photo: 1, noindex: 0 },
  shipping: "shown" as const,
  inside: 60,
  outside: 0,
};

describe("feed status address", () => {
  it("keeps an http(s) origin and drops the path", () => {
    expect(httpOrigin("https://shop.example/en/")).toBe("https://shop.example");
    expect(httpOrigin("http://storefront:3000")).toBe("http://storefront:3000");
    expect(httpOrigin("javascript:alert(1)")).toBeNull();
    expect(httpOrigin("http://user:secret@storefront:3000/feeds")).toBeNull();
    expect(httpOrigin(undefined)).toBeNull();
  });

  it("reads the internal address and shows staff only the public one", () => {
    const env = {
      STOREFRONT_INTERNAL_URL: "http://storefront:3000/internal",
      STOREFRONT_URL: "https://shop.example/bn",
    };
    expect(feedReadBase(env)).toBe("http://storefront:3000");
    expect(publicSiteUrl(env)).toBe("https://shop.example");
    expect(feedReadBase({ STOREFRONT_URL: "https://shop.example" })).toBe("https://shop.example");
    expect(
      feedReadBase({ STOREFRONT_INTERNAL_URL: "http://user:secret@storefront:3000" }),
    ).toBeNull();
  });
});

describe("parseFeedStatus", () => {
  it("accepts counts, including a free zone and an empty feed", () => {
    expect(parseFeedStatus(counts)).toEqual(counts);
    expect(
      parseFeedStatus({
        included: 0,
        excluded: {},
        shipping: "missing",
        inside: null,
        outside: null,
      }),
    ).toEqual({
      included: 0,
      excluded: {},
      shipping: "missing",
      inside: null,
      outside: null,
    });
  });

  it("rejects a body that is not the counts", () => {
    expect(parseFeedStatus(null)).toBeNull();
    expect(
      parseFeedStatus({ ...counts, shipping: "shown", inside: null, outside: 120 }),
    ).toBeNull();
    expect(parseFeedStatus({ ...counts, excluded: { "no photo": 1 } })).toBeNull();
    expect(parseFeedStatus({ ...counts, included: -1 })).toBeNull();
  });

  it("drops fees when shipping was left out", () => {
    expect(
      parseFeedStatus({ ...counts, shipping: "missing", inside: 60, outside: 120 }),
    ).toMatchObject({ shipping: "missing", inside: null, outside: null });
  });
});

describe("loadFeedStatus", () => {
  const env = {
    STOREFRONT_URL: "https://shop.example",
    STOREFRONT_INTERNAL_URL: "http://storefront:3000",
  };

  it("reads /feeds/status on the internal origin and does not follow a redirect", async () => {
    const fetchFn = jest.fn(async () => Response.json(counts));
    const body = await loadFeedStatus(env, fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledWith(
      "http://storefront:3000/feeds/status",
      expect.objectContaining({ redirect: "error" }),
    );
    expect(body).toEqual({ available: true, site_url: "https://shop.example", ...counts });
  });

  it("is unavailable on 404, a bad body, a thrown fetch, or no address", async () => {
    const missing = jest.fn(async () => new Response("no", { status: 404 }));
    expect(
      await readFeedStatus("http://storefront:3000", missing as unknown as typeof fetch),
    ).toBeNull();
    expect((await loadFeedStatus(env, missing as unknown as typeof fetch)).available).toBe(false);

    const bad = jest.fn(async () => new Response("not json", { status: 200 }));
    expect((await loadFeedStatus(env, bad as unknown as typeof fetch)).available).toBe(false);

    const thrown = jest.fn(async () => {
      throw new Error("down");
    });
    expect(await loadFeedStatus(env, thrown as unknown as typeof fetch)).toEqual({
      available: false,
      site_url: "https://shop.example",
    });
    expect(await loadFeedStatus({}, fetch)).toEqual({ available: false, site_url: null });
  });
});
