import { randomBytes } from "node:crypto";
import { type AddressInfo, createServer, type Socket } from "node:net";
import type { Payload } from "payload";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Object storage that accepts a connection and never answers: deleting an image must end, because
// it holds a transaction and one of the few database connections. Skipped unless
// PAYLOAD_TIMEOUT_DATABASE_URL points at an EMPTY, throwaway database.
const url = process.env.PAYLOAD_TIMEOUT_DATABASE_URL;

describe.skipIf(!url)("CMS images, a store that never answers", () => {
  let payload: Payload;
  const sockets = new Set<Socket>();
  const silent = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
  });

  beforeAll(async () => {
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const address = `http://127.0.0.1:${(silent.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      PAYLOAD_DATABASE_URL: url,
      PAYLOAD_SECRET: randomBytes(32).toString("hex"),
      PAYLOAD_SEED_PAGES: "off",
      PAYLOAD_S3_ENDPOINT: address,
      PAYLOAD_S3_BUCKET: "silent",
      PAYLOAD_S3_ACCESS_KEY_ID: "x",
      PAYLOAD_S3_SECRET_ACCESS_KEY: "x",
      PAYLOAD_S3_FILE_URL: `${address}/silent`,
    });
    const { getPayload } = await import("payload");
    const { default: config } = await import("../src/payload.config.ts");
    payload = await getPayload({ config });
    const { signalTimes } = await import("../src/payload/shop-signal.ts");
    Object.assign(signalTimes, { check: 20, checkLimit: 500, pause: 0, retry: [0], giveUp: 0 });
    await payload.db.migrate();
  }, 120_000);

  afterAll(async () => {
    for (const socket of sockets) socket.destroy();
    silent.close();
    await payload?.destroy();
  });

  it("a delete ends within a minute", async () => {
    const doc = await payload.db.create({
      collection: "media",
      data: { filename: "silent.png", mimeType: "image/png" },
    });
    const started = Date.now();
    await payload.delete({ collection: "media", id: doc.id });
    const seconds = (Date.now() - started) / 1000;
    console.log(`delete ended after ${seconds.toFixed(1)} s, ${sockets.size} connection(s)`);
    expect(sockets.size).toBeGreaterThan(0);
    expect(seconds).toBeLessThan(60);
    expect((await payload.count({ collection: "media" })).totalDocs).toBe(0);
  }, 90_000);
});
