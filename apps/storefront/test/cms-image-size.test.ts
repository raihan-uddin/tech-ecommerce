import type { PayloadRequest } from "payload";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  MAX_AVIF_MEGAPIXELS,
  MAX_MEGAPIXELS,
  MAX_SIDE,
  shrinkImage,
} from "../src/payload/shrink-image.ts";

// What happens to an upload before Payload sees it (issue 2028). No database needed.

const plain = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 128, g: 128, b: 128 } } });

async function upload(
  data: Buffer,
  { name = "gate.jpg", query = {}, language = "en", role = "content_seo" } = {},
) {
  const req = {
    file: { data, name, size: data.length, mimetype: "image/jpeg" },
    query,
    user: role ? { id: 1, role } : null,
    i18n: { language },
    t: (key: string) => key,
    payload: { logger: { error: () => {} } },
  } as unknown as PayloadRequest;
  await shrinkImage({ operation: "create", overrideAccess: false, req } as never);
  return { ...req.file!, query: req.query, meta: await sharp(req.file!.data).metadata() };
}

describe("CMS images are made smaller first", () => {
  it("takes a 50 megapixel phone photo, upright, as WebP without its GPS data", async () => {
    const photo = await plain(8160, 6120)
      .withExif({ IFD0: { Copyright: "secret-gps" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const { meta, mimetype, name, size, data } = await upload(photo);
    expect([meta.format, meta.width, meta.height]).toEqual(["webp", MAX_SIDE * 0.75, MAX_SIDE]);
    expect([mimetype, name, size]).toEqual(["image/webp", "gate.webp", data.length]);
    expect(meta.exif).toBeUndefined();
  }, 30_000);

  it("keeps a transparent logo transparent, and a small image its size", async () => {
    const logo = await sharp({
      create: { width: 120, height: 40, channels: 4, background: { r: 200, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const { meta, data } = await upload(logo, { name: "logo.v2.png" });
    expect([meta.width, meta.height, meta.hasAlpha]).toEqual([120, 40, true]);
    const { data: pixel } = await sharp(data).raw().toBuffer({ resolveWithObject: true });
    expect(pixel[3]).toBe(0);
  });

  it("takes AVIF and stores WebP", async () => {
    const { meta } = await upload(await plain(300, 200).avif({ effort: 0 }).toBuffer());
    expect([meta.format, meta.width]).toEqual(["webp", 300]);
  });

  it("scales the crop that comes with an upload", async () => {
    const query = {
      uploadEdits: { crop: { x: 50, y: 0 }, widthInPixels: "2560", heightInPixels: "1000" },
    };
    const { query: scaled } = await upload(await plain(5120, 2000).jpeg().toBuffer(), { query });
    expect(scaled).toEqual({
      uploadEdits: { crop: { x: 50, y: 0 }, widthInPixels: 1280, heightInPixels: 500 },
    });
  });

  it("keeps the whole image when the dialog sends no crop, also for a sideways photo", async () => {
    for (const [orientation, width, height] of [
      [1, 8160, 6120],
      [6, 6120, 8160],
      [1, 4001, 2999],
    ] as const) {
      const [w, h] = orientation === 6 ? [height, width] : [width, height];
      const photo = await plain(w, h).withMetadata({ orientation }).jpeg().toBuffer();
      const crop = { x: 0, y: 0, width: 100, height: 100, unit: "%" };
      const { meta, query } = await upload(photo, {
        query: { uploadEdits: { crop, widthInPixels: width, heightInPixels: height } },
      });
      const { widthInPixels, heightInPixels } = (query as { uploadEdits: Record<string, number> })
        .uploadEdits;
      expect([widthInPixels, heightInPixels]).toEqual([meta.width, meta.height]);
    }
  }, 60_000);

  it("refuses more pixels than that, and says the limit", async () => {
    const big = await plain(9000, 6000).jpeg().toBuffer();
    await expect(upload(big)).rejects.toThrow(
      `The image is too large: at most ${MAX_MEGAPIXELS} megapixels.`,
    );
    await expect(upload(big, { language: "bn-BD" })).rejects.toThrow(
      `ছবিটি বেশি বড়: সর্বোচ্চ ${MAX_MEGAPIXELS} মেগাপিক্সেল।`,
    );
    const avif = await plain(5000, 4000).avif({ effort: 0 }).toBuffer();
    await expect(upload(avif)).rejects.toThrow(
      `This image is too large for an AVIF file: at most ${MAX_AVIF_MEGAPIXELS} megapixels.`,
    );
  }, 60_000);

  it("refuses a broken picture, and goes on with the next one", async () => {
    const photo = await plain(3000, 2000).jpeg().toBuffer();
    const broken = upload(photo.subarray(0, photo.length / 2));
    const next = upload(photo);
    await expect(broken).rejects.toThrow("problemUploadingFile");
    expect((await next).meta.width).toBe(MAX_SIDE);
  }, 30_000);

  it("leaves other files, and people who may not add images, to Payload's own checks", async () => {
    const gif = await plain(10, 10).gif().toBuffer();
    expect((await upload(gif)).data).toBe(gif);
    const jpeg = await plain(10, 10).jpeg().toBuffer();
    for (const role of ["", "support_readonly"])
      expect((await upload(jpeg, { role })).data).toBe(jpeg);
  });
});
