import {
  bannerImageProblem,
  bannerImageUrls,
  CHECKS_AT_ONCE,
  isActiveBanner,
  MAX_BYTES,
  publicHomeBanners,
  slideProductProblem,
} from "../home-banners";

const MEDIA = "https://media.shop.example";
const head = (status: number, type: string, size: number | null) =>
  jest.fn(
    async () =>
      new Response(null, {
        status,
        headers: {
          "content-type": type,
          ...(size === null ? {} : { "content-length": String(size) }),
        },
      }),
  );

describe("home banner photos (issue 1081)", () => {
  const value = (image: string) => ({
    heroSlides: [{ image, imageMobile: "/brand/banners/m.webp" }],
  });

  it("lists only uploaded (https) photos, with where they are", () => {
    expect(bannerImageUrls(value(`${MEDIA}/banners/a.webp`))).toEqual([
      { where: "heroSlides.0.image", url: `${MEDIA}/banners/a.webp` },
    ]);
  });

  it("checks the Bangla artwork photos too", () => {
    expect(
      bannerImageUrls({
        heroSlides: [
          { imageBn: `${MEDIA}/banners/bn.webp`, imageMobileBn: `${MEDIA}/banners/bn-m.webp` },
        ],
        heroBanners: [{ imageBn: `${MEDIA}/banners/side-bn.webp` }],
      }).map((u) => u.where),
    ).toEqual(["heroSlides.0.imageBn", "heroSlides.0.imageMobileBn", "heroBanners.0.imageBn"]);
  });

  it("checks the photos of the first slide's B version too (issue 139)", () => {
    expect(
      bannerImageUrls({
        heroSlides: [
          {
            image: "/brand/banners/a.webp",
            alternative: {
              image: `${MEDIA}/banners/b.webp`,
              imageMobile: "/brand/banners/b-m.webp",
            },
          },
        ],
      }),
    ).toEqual([{ where: "heroSlides.0.alternative.image", url: `${MEDIA}/banners/b.webp` }]);
  });

  it("needs nothing for the client's own /brand/banners files", async () => {
    const fetchFn = head(200, "image/webp", 1000);
    expect(
      await bannerImageProblem(
        { heroBanners: [{ image: "/brand/banners/x.webp" }] },
        undefined,
        fetchFn as never,
      ),
    ).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("accepts an image on the media host up to 2 MB", async () => {
    const fetchFn = head(200, "image/webp", MAX_BYTES);
    expect(
      await bannerImageProblem(value(`${MEDIA}/banners/a.webp`), MEDIA, fetchFn as never),
    ).toBeNull();
    expect(fetchFn).toHaveBeenCalledWith(
      `${MEDIA}/banners/a.webp`,
      expect.objectContaining({ method: "HEAD", redirect: "error" }),
    );
  });

  it("refuses another host, a missing S3_FILE_URL, a bad type, a large file or a dead link", async () => {
    const ok = head(200, "image/webp", 1000);
    expect(
      await bannerImageProblem(value("https://evil.example/a.webp"), MEDIA, ok as never),
    ).toMatch(/media storage/);
    expect(ok).not.toHaveBeenCalled();
    expect(await bannerImageProblem(value(`${MEDIA}/a.webp`), undefined, ok as never)).toMatch(
      /S3_FILE_URL/,
    );
    expect(
      await bannerImageProblem(
        value(`${MEDIA}/a.svg`),
        MEDIA,
        head(200, "image/svg+xml", 10) as never,
      ),
    ).toMatch(/not a WebP/);
    expect(
      await bannerImageProblem(
        value(`${MEDIA}/a.webp`),
        MEDIA,
        head(200, "image/webp", MAX_BYTES + 1) as never,
      ),
    ).toMatch(/2 MB/);
    expect(
      await bannerImageProblem(
        value(`${MEDIA}/a.webp`),
        MEDIA,
        head(200, "image/webp", null) as never,
      ),
    ).toMatch(/size is unknown/);
    expect(
      await bannerImageProblem(
        value(`${MEDIA}/a.webp`),
        MEDIA,
        head(404, "text/html", 10) as never,
      ),
    ).toMatch(/answered 404/);
    const down = jest.fn(async () => {
      throw new Error("offline");
    });
    expect(await bannerImageProblem(value(`${MEDIA}/a.webp`), MEDIA, down as never)).toMatch(
      /could not be reached/,
    );
  });
});

describe("home banners on the Store API (issue 1081)", () => {
  const NOW = Date.parse("2026-12-14T06:00:00Z");

  it("publishes only the entries shown now; lists stay lists", () => {
    const value = {
      heroSlides: [
        { category: "on" },
        { category: "off", enabled: false },
        { category: "later", startsAt: "2026-12-20T00:00:00Z" },
        { category: "over", endsAt: "2026-12-01T00:00:00Z" },
      ],
      promoBanners: [{ category: "draft", enabled: false }],
    };
    expect(publicHomeBanners(value, NOW)).toEqual({
      heroSlides: [{ category: "on" }],
      promoBanners: [],
    });
    expect(publicHomeBanners(null, NOW)).toBeNull();
    expect(publicHomeBanners({}, NOW)).toEqual({});
  });

  it("matches the shared isActive rule", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const shared = require("@technova/clients/home-banners" as string) as {
      isActive(b: object, now: number): boolean;
    };
    for (const b of [
      {},
      { enabled: false },
      { startsAt: "2026-12-15T00:00:00Z" },
      { endsAt: "2026-12-14T06:00:00Z" },
      { startsAt: "2026-12-01T00:00:00Z", endsAt: "2026-12-31T00:00:00Z" },
    ]) {
      expect([b, isActiveBanner(b, NOW)]).toEqual([b, shared.isActive(b, NOW)]);
    }
  });
});

describe("photo checks run in parallel groups (issue 1081)", () => {
  it(`checks each address once, at most ${CHECKS_AT_ONCE} at a time`, async () => {
    let open = 0;
    let peak = 0;
    const fetchFn = jest.fn(async () => {
      open++;
      peak = Math.max(peak, open);
      await new Promise((r) => setTimeout(r, 5));
      open--;
      return new Response(null, {
        status: 200,
        headers: { "content-type": "image/webp", "content-length": "1000" },
      });
    });
    const slides = Array.from({ length: 8 }, (_, i) => ({ image: `${MEDIA}/b/${i}.webp` }));
    slides.push({ image: `${MEDIA}/b/0.webp` }); // the same photo twice
    expect(await bannerImageProblem({ heroSlides: slides }, MEDIA, fetchFn as never)).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(8);
    expect(peak).toBeLessThanOrEqual(CHECKS_AT_ONCE);
  });
});

describe("a hero slide's linked product (issue 330)", () => {
  const value = { heroSlides: [{}, { product: "cam-1" }, { product: "cam-typo" }] };

  it("names the first slide whose product is not one the shop sells", () => {
    expect(slideProductProblem(value, new Set(["cam-1"]))).toBe(
      'heroSlides.2.product: no published product in the shop\'s sales channel has the handle "cam-typo"',
    );
  });

  it("accepts published products and slides without one", () => {
    expect(slideProductProblem(value, new Set(["cam-1", "cam-typo"]))).toBeNull();
    expect(slideProductProblem({}, new Set())).toBeNull();
  });

  it("keeps a slide's audience and B version on the public value, for the browser's rules", () => {
    const slide = {
      category: "ip-camera",
      audience: { segment: "returning", category: "nvr" },
      alternative: { link: "/deals" },
    };
    const later = { category: "nvr", audience: { segment: "new" }, enabled: false };
    expect(publicHomeBanners({ heroSlides: [slide, later] }, Date.now())).toEqual({
      heroSlides: [slide],
    });
  });

  it("keeps the linked product on the public value, for the storefront's stock rule", () => {
    const slide = { category: "ip-camera", product: "cam-1" };
    expect(publicHomeBanners({ heroSlides: [slide] }, Date.now())).toEqual({
      heroSlides: [slide],
    });
  });
});
