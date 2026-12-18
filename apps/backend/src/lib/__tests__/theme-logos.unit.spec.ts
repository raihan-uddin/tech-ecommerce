import { imageSize, logoProblem, markSizeProblem } from "../theme-logos";

// Theme logo slots (issue 357): pixel sizes read from the bytes, and the save-time URL checks.

function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

function jpeg(width: number, height: number): Buffer {
  // SOI, an APP0 segment, then SOF0 with height and width.
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, ...Buffer.alloc(14)]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0, 0, 0, 0, 0x03, ...Buffer.alloc(9)]);
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}

function webpVp8x(width: number, height: number): Buffer {
  const b = Buffer.alloc(30);
  b.write("RIFF", 0, "latin1");
  b.write("WEBP", 8, "latin1");
  b.write("VP8X", 12, "latin1");
  const w = width - 1;
  const h = height - 1;
  b[24] = w & 0xff;
  b[25] = (w >> 8) & 0xff;
  b[26] = (w >> 16) & 0xff;
  b[27] = h & 0xff;
  b[28] = (h >> 8) & 0xff;
  b[29] = (h >> 16) & 0xff;
  return b;
}

describe("imageSize", () => {
  it("reads PNG, JPEG and WebP (VP8X) headers", () => {
    expect(imageSize(png(400, 96), "image/png")).toEqual({ width: 400, height: 96 });
    expect(imageSize(jpeg(640, 160), "image/jpeg")).toEqual({ width: 640, height: 160 });
    expect(imageSize(webpVp8x(1000, 240), "image/webp")).toEqual({ width: 1000, height: 240 });
  });

  it("null for AVIF, truncated or zero-sized images", () => {
    expect(imageSize(png(1, 1), "image/avif")).toBeNull();
    expect(imageSize(png(400, 96).subarray(0, 18), "image/png")).toBeNull();
    expect(imageSize(png(0, 96), "image/png")).toBeNull();
    expect(imageSize(Buffer.from([0xff, 0xd8, 0x00]), "image/jpeg")).toBeNull();
  });
});

describe("logoProblem", () => {
  const MEDIA = "https://media.shop.example.test";
  const head = (type: string, size: number) =>
    jest.fn(
      async () =>
        new Response(null, {
          status: 200,
          headers: { "content-type": type, "content-length": String(size) },
        }),
    ) as unknown as typeof fetch;
  const logo = (url: string) => ({ url, width: 200, height: 48 });

  it("nothing to check without logos", async () => {
    expect(await logoProblem(undefined, MEDIA)).toBeNull();
    expect(await logoProblem({}, MEDIA)).toBeNull();
  });

  it("accepts an image on the media host", async () => {
    const fetchFn = head("image/png", 20_000);
    expect(await logoProblem({ dark: logo(`${MEDIA}/media-1.png`) }, MEDIA, fetchFn)).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("refuses another host before fetching anything, and names the slot", async () => {
    const fetchFn = head("image/png", 20_000);
    const problem = await logoProblem(
      { light: logo("https://evil.example.test/x.png") },
      MEDIA,
      fetchFn,
    );
    expect(problem).toMatch(/^logos\.light: only photos uploaded/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("refuses SVG, a file over 2 MB, and any upload without S3_FILE_URL", async () => {
    const value = { footer: logo(`${MEDIA}/media-1.svg`) };
    expect(await logoProblem(value, MEDIA, head("image/svg+xml", 500))).toMatch(/^logos\.footer/);
    expect(await logoProblem(value, MEDIA, head("image/png", 3 * 1024 * 1024))).toMatch(/2 MB/);
    expect(await logoProblem(value, undefined)).toMatch(/not set up/);
  });
});

describe("markSizeProblem (issue 1423)", () => {
  it("a square of at least 512 px is fine", () => {
    expect(markSizeProblem({ width: 512, height: 512 })).toBeNull();
    expect(markSizeProblem({ width: 4096, height: 4096 })).toBeNull();
  });

  it("refuses a wide image and a small square", () => {
    expect(markSizeProblem({ width: 1024, height: 512 })).toMatch(/square/);
    expect(markSizeProblem({ width: 511, height: 511 })).toMatch(/512 x 512/);
  });
});

describe("logoProblem checks the mark slot too", () => {
  it("refuses a mark off the media host", async () => {
    const problem = await logoProblem(
      { mark: { url: "https://evil.example.test/m.png", width: 512, height: 512 } },
      "https://media.shop.example.test",
    );
    expect(problem).toMatch(/^logos\.mark: only photos uploaded/);
  });
});
