import { bannerImageProblem, bannerImageUrls, MAX_BYTES } from "../home-banners";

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
