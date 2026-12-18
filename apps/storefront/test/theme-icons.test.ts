import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { site } from "../src/lib/site.ts";
import { markImageSrc, markVersion } from "../src/lib/theme-icons.ts";

// public/brand/ is copied there before dev/build only: stand in for the built-in favicon.
vi.mock("../src/lib/brand-image.ts", () => ({
  brandDataUrl: (file: string) => `built-in:${file}`,
}));
const brandDataUrl = (file: string) => `built-in:${file}`;

// The square mark's icons (issue 1423): drawn from the upload, checked and resized on this
// server, or the built-in favicon when there is none or it cannot be used.
const mark = { src: `https://media.${site.domains[0]}/media-mark.png`, width: 600, height: 600 };
const png = (w: number, h: number) =>
  sharp({
    create: { width: w, height: h, channels: 4, background: { r: 18, g: 52, b: 86, alpha: 1 } },
  })
    .png()
    .toBuffer();
const answer = (body: Buffer) => vi.fn(async () => new Response(new Uint8Array(body)));

describe("markImageSrc", () => {
  it("no mark: the built-in favicon, nothing fetched", async () => {
    const fetchFn = answer(Buffer.from(""));
    expect(await markImageSrc(undefined, fetchFn)).toBe(brandDataUrl(site.logos.favicon));
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("an uploaded mark: re-encoded as a 512 px square PNG", async () => {
    const src = await markImageSrc(mark, answer(await png(600, 600)));
    expect(src).toMatch(/^data:image\/png;base64,/);
    const meta = await sharp(Buffer.from(src.split(",")[1]!, "base64")).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["png", 512, 512]);
  });

  it("a mark that is not square still makes a square icon (never stretched)", async () => {
    const src = await markImageSrc(mark, answer(await png(800, 600)));
    const meta = await sharp(Buffer.from(src.split(",")[1]!, "base64")).metadata();
    expect([meta.width, meta.height]).toEqual([512, 512]);
  });

  it("off the media host, not an image, or unreachable: the built-in favicon", async () => {
    const builtIn = brandDataUrl(site.logos.favicon);
    const other = { ...mark, src: "https://evil.example/m.png" };
    const fetchFn = answer(await png(600, 600));
    expect(await markImageSrc(other, fetchFn)).toBe(builtIn);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await markImageSrc(mark, answer(Buffer.from("<svg/>")))).toBe(builtIn);
    const down = vi.fn(async () => new Response(null, { status: 404 }));
    expect(await markImageSrc(mark, down)).toBe(builtIn);
  });
});

describe("markVersion", () => {
  it("null without a mark; a short stable hash that changes with the image", () => {
    expect(markVersion(undefined)).toBeNull();
    const v = markVersion(mark);
    expect(v).toMatch(/^[0-9a-f]{10}$/);
    expect(markVersion({ ...mark })).toBe(v);
    expect(markVersion({ ...mark, src: `${mark.src}?2` })).not.toBe(v);
  });
});
