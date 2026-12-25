import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Payload } from "payload";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Every test here talks to a real database: on a busy machine one can take longer than Vitest's
// 5 s without anything being wrong (issue 2084). Tests with their own limit keep it.
vi.setConfig({ testTimeout: 30_000 });

// Images in the CMS with files on the local disk, or in an S3-compatible store when PAYLOAD_S3_*
// are set (as on a server, where it is R2). CI runs this file once each way. Skipped unless
// PAYLOAD_MEDIA_DATABASE_URL points at an EMPTY, throwaway database. See apps/storefront/README.md.
const url = process.env.PAYLOAD_MEDIA_DATABASE_URL;
const publicUrl = process.env.PAYLOAD_S3_FILE_URL;

describe.skipIf(!url)(`CMS images, ${publicUrl ? "object storage" : "local disk"}`, () => {
  let payload: Payload;
  const run = Date.now().toString(36);

  beforeAll(async () => {
    process.env.PAYLOAD_DATABASE_URL = url;
    process.env.PAYLOAD_SECRET ??= randomBytes(32).toString("hex");
    // onInit runs before migrate(): no seed without tables.
    process.env.PAYLOAD_SEED_PAGES = "off";
    const { getPayload } = await import("payload");
    const { default: config } = await import("../src/payload.config.ts");
    payload = await getPayload({ config });
    const { signalTimes } = await import("../src/payload/shop-signal.ts");
    Object.assign(signalTimes, { check: 20, checkLimit: 500, pause: 0, retry: [0], giveUp: 0 });
    await payload.db.migrate();
    // To crop or copy, Payload reads the file back from its public address, and refuses a private
    // one. This test's store is on this machine, so allow that one address, here only.
    if (publicUrl) {
      const { protocol, hostname, port } = new URL(publicUrl);
      payload.collections.media.config.upload.skipSafeFetch = [
        { protocol: protocol.slice(0, -1) as "http" | "https", hostname, port },
      ];
    }
  }, 120_000);

  afterAll(async () => {
    await payload?.destroy();
  });

  /** The stored file itself, or null when there is none. */
  async function stored(filename: string) {
    if (publicUrl) {
      const res = await fetch(`${publicUrl}/${filename}`);
      if (res.status === 404) return null;
      expect(res.status).toBe(200);
      return Buffer.from(await res.arrayBuffer());
    }
    const path = join(String(payload.collections.media.config.upload.staticDir), filename);
    return existsSync(path) ? readFileSync(path) : null;
  }

  async function size(filename: string) {
    const { width, height } = await sharp((await stored(filename))!).metadata();
    return [width, height];
  }

  const upload = async (name: string) => {
    const data = await sharp({
      create: { width: 60, height: 40, channels: 3, background: { r: 128, g: 128, b: 128 } },
    })
      .png()
      .toBuffer();
    return payload.create({
      collection: "media",
      locale: "en",
      data: { alt: name },
      file: { data, mimetype: "image/png", name: `${name}-${run}.png`, size: data.length },
    });
  };

  it("uploads, crops, duplicates and deletes an image", async () => {
    const doc = await upload("crop");
    expect(await size(doc.filename!)).toEqual([60, 40]);

    const cropped = await payload.update({
      collection: "media",
      id: doc.id,
      locale: "en",
      data: {},
      // What the admin's crop dialog sends with the save.
      req: {
        query: {
          uploadEdits: {
            crop: { x: 0, y: 0, width: 50, height: 50, unit: "%" },
            widthInPixels: 30,
            heightInPixels: 20,
          },
        },
      },
    });
    expect([cropped.width, cropped.height]).toEqual([30, 20]);
    expect(await size(cropped.filename!)).toEqual([30, 20]);

    const copy = await payload.duplicate({ collection: "media", id: doc.id, locale: "en" });
    expect(copy.filename).not.toBe(cropped.filename);
    expect(await size(copy.filename!)).toEqual([30, 20]);

    await payload.delete({ collection: "media", id: doc.id });
    expect(await stored(cropped.filename!)).toBeNull();
    expect(await size(copy.filename!)).toEqual([30, 20]);
    await payload.delete({ collection: "media", id: copy.id });
    expect(await stored(copy.filename!)).toBeNull();
  }, 60_000);

  describe("every stored picture is re-encoded, without metadata", () => {
    /** The crop dialog sends this with every upload, also when only the focal point is set. */
    const noCrop = (widthInPixels: number, heightInPixels: number) => ({
      query: {
        uploadEdits: {
          crop: { x: 0, y: 0, width: 100, height: 100, unit: "%" },
          focalPoint: { x: 30, y: 60 },
          widthInPixels,
          heightInPixels,
        },
      },
    });
    const photo = (red = 128) =>
      sharp({
        create: { width: 60, height: 40, channels: 3, background: { r: red, g: 60, b: 40 } },
      });
    const file = (data: Buffer, name = `photo-${run}.jpg`, mimetype = "image/jpeg") => ({
      data,
      mimetype,
      name,
      size: data.length,
    });
    const gps = { IFD0: { Copyright: "secret-owner" }, IFD3: { GPSLatitude: "23/1 48/1 0/1" } };
    const expectClean = async (filename: string) => {
      const data = (await stored(filename))!;
      const { exif, icc, orientation } = await sharp(data).metadata();
      expect([exif, icc, orientation]).toEqual([undefined, undefined, undefined]);
      expect(data.includes("secret-owner")).toBe(false);
    };
    const create = (data: Buffer, req?: object, name?: string, type?: string) =>
      payload.create({
        collection: "media",
        locale: "en",
        data: { alt: "Photo" },
        file: file(data, name, type),
        ...(req && { req }),
      });

    it("a photo with a place in it, on upload and when it replaces another", async () => {
      const data = await photo().withExif(gps).jpeg().toBuffer();
      expect(data.includes("secret-owner")).toBe(true);
      const doc = await create(data, noCrop(60, 40));
      await expectClean(doc.filename!);
      const next = await photo(200).withExif(gps).jpeg().toBuffer();
      const replaced = await payload.update({
        collection: "media",
        id: doc.id,
        locale: "en",
        data: {},
        file: file(next, `next-${run}.jpg`),
        req: noCrop(60, 40),
      });
      await expectClean(replaced.filename!);
      expect(replaced.filesize).toBe((await stored(replaced.filename!))!.length);
      await payload.delete({ collection: "media", id: doc.id });
    }, 60_000);

    it("a photo taken with the phone on its side is stored upright", async () => {
      const data = await photo().withMetadata({ orientation: 6 }).jpeg().toBuffer();
      for (const req of [undefined, noCrop(40, 60)]) {
        const doc = await create(data, req);
        expect([doc.width, doc.height]).toEqual([40, 60]);
        expect(await size(doc.filename!)).toEqual([40, 60]);
        await expectClean(doc.filename!);
        await payload.delete({ collection: "media", id: doc.id });
      }
    }, 60_000);

    it("a photo in a wider colour space keeps its colours", async () => {
      const data = await photo(200).withIccProfile("p3").jpeg({ quality: 100 }).toBuffer();
      expect((await sharp(data).metadata()).icc).toBeDefined();
      const raw = (image: Buffer) => sharp(image).extract({ left: 9, top: 9, width: 1, height: 1 });
      const doc = await create(data, noCrop(60, 40));
      await expectClean(doc.filename!);
      const [r, g, b] = await raw((await stored(doc.filename!))!)
        .raw()
        .toBuffer();
      for (const [value, wanted] of [
        [r, 200],
        [g, 60],
        [b, 40],
      ])
        expect(Math.abs(value! - wanted!)).toBeLessThanOrEqual(4);
      await payload.delete({ collection: "media", id: doc.id });
    }, 60_000);

    it("a drawing (SVG) that is called .png is still refused", async () => {
      const svg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40"/></svg>',
      );
      for (const req of [undefined, noCrop(60, 40)])
        await expect(create(svg, req, `drawing-${run}.png`, "image/png")).rejects.toThrow();
    });

    it("too many pixels are refused, whatever the dialog sends", async () => {
      const big = await sharp({
        create: { width: 8000, height: 6000, channels: 3, background: "grey" },
      })
        .png()
        .toBuffer();
      await expect(create(big, noCrop(8000, 6000), `big-${run}.png`, "image/png")).rejects.toThrow(
        /problem while uploading/i,
      );
    }, 60_000);
  });

  it("takes an image as a file only, never from a web address", async () => {
    await expect(
      payload.create({
        collection: "media",
        locale: "en",
        data: { alt: "Linked", filename: "a.png", url: "https://images.example.test/a.png" },
        // As staff do it: through the access rules, unlike the trusted calls above.
        user: { id: 1, collection: "users", role: "content_seo" } as never,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/URLs is disabled/);
  });

  it("keeps existing images when the storage columns go down and up again", async () => {
    const migration =
      await import("../src/payload/migrations/20261224_175850_media_storage_fields.ts");
    const { drizzle } = payload.db as unknown as { drizzle: never };
    const { id } = await upload("keep");
    const read = () => payload.findByID({ collection: "media", id, locale: "en" });
    const before = await read();
    await migration.down({ db: drizzle } as never);
    await migration.up({ db: drizzle } as never);
    expect(await read()).toEqual({ ...before, prefix: "", _objectKey: null });
    expect(await size(before.filename!)).toEqual([60, 40]);
    await payload.delete({ collection: "media", id });
  }, 60_000);
});
