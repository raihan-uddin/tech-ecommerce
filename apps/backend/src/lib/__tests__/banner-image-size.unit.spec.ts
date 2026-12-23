import { bannerImageBytes, WARN_BYTES } from "../banner-image-size";

const hosts = { mediaUrl: "https://media.shop.example", siteUrl: "https://shop.example" };
const head = (status: number, size: number | null) =>
  jest.fn<Promise<Response>, Parameters<typeof fetch>>(
    async () =>
      new Response(null, {
        status,
        headers: size === null ? {} : { "content-length": String(size) },
      }),
  );

describe("banner photo size (issue 329)", () => {
  it("warns above 200 KB", () => {
    expect(WARN_BYTES).toBe(204_800);
  });

  it("asks an uploaded photo for its size with a HEAD request, without following redirects", async () => {
    const fetchFn = head(200, 350_000);
    expect(
      await bannerImageBytes("https://media.shop.example/banners/a.webp", hosts, fetchFn),
    ).toBe(350_000);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(String(url)).toBe("https://media.shop.example/banners/a.webp");
    expect(init).toMatchObject({ method: "HEAD", redirect: "error" });
  });

  it("asks the shop for one of the client's own files", async () => {
    const fetchFn = head(200, 90_000);
    expect(await bannerImageBytes("/brand/banners/hero.webp", hosts, fetchFn)).toBe(90_000);
    expect(String(fetchFn.mock.calls[0]![0])).toBe("https://shop.example/brand/banners/hero.webp");
  });

  it("never asks another host, a plain http address or another path", async () => {
    const fetchFn = head(200, 350_000);
    for (const image of [
      "https://elsewhere.example/a.webp",
      "http://media.shop.example/a.webp",
      "https://media.shop.example.evil.example/a.webp",
      "/admin/secret",
      "/brand/banners/../../admin/secret.png",
      "//elsewhere.example/a.webp",
      "not a url",
    ]) {
      expect(await bannerImageBytes(image, hosts, fetchFn)).toBeNull();
    }
    expect(
      await bannerImageBytes(
        "https://media.shop.example/a.webp",
        { ...hosts, mediaUrl: "" },
        fetchFn,
      ),
    ).toBeNull();
    expect(
      await bannerImageBytes("/brand/banners/hero.webp", { ...hosts, siteUrl: undefined }, fetchFn),
    ).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("is unknown when the file does not answer with a size", async () => {
    const image = "https://media.shop.example/banners/a.webp";
    expect(await bannerImageBytes(image, hosts, head(404, 350_000))).toBeNull();
    expect(await bannerImageBytes(image, hosts, head(200, null))).toBeNull();
    expect(await bannerImageBytes(image, hosts, head(200, 0))).toBeNull();
    const down = jest.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await bannerImageBytes(image, hosts, down)).toBeNull();
  });
});
