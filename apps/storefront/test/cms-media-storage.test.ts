import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Payload } from "payload";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
