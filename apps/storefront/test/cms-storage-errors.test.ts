import { randomBytes } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Payload } from "payload";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// What an editor is told when the image storage fails (issue 2030): with a small S3 stand-in that
// can answer 500, or never. Skipped unless PAYLOAD_TIMEOUT_DATABASE_URL points at an EMPTY,
// throwaway database.
const url = process.env.PAYLOAD_TIMEOUT_DATABASE_URL;

describe.skipIf(!url)("CMS images, a store that fails", () => {
  let payload: Payload;
  const files = new Map<string, Buffer>();
  /** When a file was stored, by name. A file without a date counts as new. */
  const dates = new Map<string, Date>();
  /** What the store does with a request; "ok" unless a test says otherwise. */
  let answer: (method: string, file: string) => "ok" | "500" | "silent" = () => "ok";
  /** Uploads since the test began, with the S3 client's own repeats. */
  let puts = 0;
  let lists = 0;
  /** One file a page, to see that every page is read. */
  const list = (res: ServerResponse, url: string) => {
    const from = Number(new URL(url, "http://store").searchParams.get("continuation-token"));
    const name = [...files.keys()][from];
    const more = from + 1 < files.size;
    const modified = (dates.get(name ?? "") ?? new Date("2100-01-01")).toISOString();
    lists++;
    res
      .writeHead(200, { "content-type": "application/xml" })
      .end(
        `<?xml version="1.0"?><ListBucketResult><IsTruncated>${more}</IsTruncated>${
          more ? `<NextContinuationToken>${from + 1}</NextContinuationToken>` : ""
        }${
          name
            ? `<Contents><Key>${name}</Key><LastModified>${modified}</LastModified></Contents>`
            : ""
        }</ListBucketResult>`,
      );
  };
  const store = createServer((req, res) => {
    const { pathname } = new URL(req.url!, "http://store");
    const file = decodeURIComponent(pathname.replace("/images/", ""));
    const body: Buffer[] = [];
    req.on("data", (chunk: Buffer) => body.push(chunk));
    req.on("end", () => {
      if (req.method === "PUT") puts++;
      const how = answer(req.method!, file);
      if (how === "silent") return;
      if (how === "500") return res.writeHead(500).end();
      if (req.method === "PUT") files.set(file, Buffer.concat(body));
      if (req.method === "DELETE") files.delete(file);
      if (req.method !== "GET") return res.writeHead(req.method === "PUT" ? 200 : 204).end();
      if (pathname === "/images" || pathname === "/images/") return list(res, req.url!);
      const found = files.get(file);
      return res.writeHead(found ? 200 : 404, { "content-type": "image/png" }).end(found);
    });
  });

  beforeAll(async () => {
    await new Promise<void>((resolve) => store.listen(0, "127.0.0.1", resolve));
    const { port } = store.address() as AddressInfo;
    const address = `http://127.0.0.1:${port}`;
    Object.assign(process.env, {
      PAYLOAD_DATABASE_URL: url,
      PAYLOAD_SECRET: randomBytes(32).toString("hex"),
      PAYLOAD_SEED_PAGES: "off",
      PAYLOAD_OWNER_EMAIL: "editor@example.test",
      PAYLOAD_S3_ENDPOINT: address,
      PAYLOAD_S3_BUCKET: "images",
      PAYLOAD_S3_ACCESS_KEY_ID: "x",
      PAYLOAD_S3_SECRET_ACCESS_KEY: "x",
      PAYLOAD_S3_FILE_URL: `${address}/images`,
    });
    const { getPayload } = await import("payload");
    const { default: config } = await import("../src/payload.config.ts");
    payload = await getPayload({ config });
    const { signalTimes } = await import("../src/payload/shop-signal.ts");
    Object.assign(signalTimes, { check: 20, checkLimit: 500, pause: 0, retry: [0], giveUp: 0 });
    await payload.db.migrate();
    // Payload reads an image back to crop it, and refuses a private address: allowed here only.
    payload.collections.media.config.upload.skipSafeFetch = [
      { protocol: "http", hostname: "127.0.0.1", port: String(port) },
    ];
  }, 120_000);

  beforeEach(() => {
    puts = 0;
  });

  afterEach(() => {
    answer = () => "ok";
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    store.closeAllConnections();
    store.close();
    await payload?.destroy();
  });

  const png = async (red: number) => {
    const data = await sharp({
      create: { width: 900, height: 600, channels: 3, background: { r: red, g: 0, b: 0 } },
    })
      .png()
      .toBuffer();
    return { data, mimetype: "image/png", name: "gate.png", size: data.length };
  };
  const upload = async (red = 10) =>
    payload.create({
      collection: "media",
      locale: "en",
      data: { alt: "Gate" },
      file: await png(red),
    });
  type Doc = Awaited<ReturnType<typeof upload>>;
  /** The original, the thumbnail and the card; the image is too small for "wide". */
  const namesOf = (doc: Doc) => [
    doc.filename!,
    ...Object.values(doc.sizes ?? {}).flatMap((size) => (size?.filename ? [size.filename] : [])),
  ];
  const kept = (doc: Doc) => new Map(namesOf(doc).map((name) => [name, files.get(name)]));
  const read = (id: number) =>
    payload.findByID({ collection: "media", id, locale: "en", disableErrors: true });
  const crop = (id: number, select?: { alt: true }) =>
    payload.update({
      collection: "media",
      id,
      locale: "en",
      data: {},
      ...((select ? { select } : {}) as object),
      req: {
        query: {
          uploadEdits: {
            crop: { x: 0, y: 0, width: 95, height: 95, unit: "%" },
            widthInPixels: 855,
            heightInPixels: 570,
          },
        },
      },
    });
  const logged = () => {
    const error = vi.spyOn(payload.logger, "error");
    return () =>
      error.mock.calls.map(([entry]) => (entry as { msg?: string }).msg ?? "").join("\n");
  };
  type Job = {
    id: number;
    waitUntil: string;
    processing: boolean;
    hasError: boolean;
    totalTried: number;
    input: { image: number; files: string[] };
  };
  const jobs = async (image: number) => {
    const { docs } = await payload.find({ collection: "payload-jobs", pagination: false });
    return (docs as unknown as Job[]).filter((job) => job.input.image === image);
  };
  const sql = (statement: string) =>
    (payload.db as unknown as { drizzle: { execute: (sql: string) => Promise<unknown> } }).drizzle //
      .execute(statement);
  /** As if the wait of every job were over. */
  const later = () => sql("UPDATE payload_jobs SET wait_until = now() - interval '1 minute'");
  const releaseImageJobs = async (cms: Payload) =>
    (await import("../src/payload/image-files.ts")).releaseImageJobs(cms);
  const run = (queue = "images") => payload.jobs.run({ queue, limit: 100 });
  /** A save fails with its first file; the client still tries the others. */
  const uploadsEnd = (count: number) => vi.waitFor(() => expect(puts).toBe(count), 10_000);
  const there = (names: string[]) => names.filter((name) => files.has(name));
  const notDeleted = "The image was not deleted. Try again later.";
  const notReplaced = "The image was not saved. The old image is still there. Try again later.";

  it("keeps the entry when one file cannot be deleted; trying again works", async () => {
    const doc = await upload();
    const names = namesOf(doc);
    expect(names).toHaveLength(3);
    const log = logged();
    answer = (method, file) => (method === "DELETE" && file === names[1] ? "500" : "ok");
    await expect(payload.delete({ collection: "media", id: doc.id })).rejects.toMatchObject({
      message: notDeleted,
      isPublic: true,
    });
    expect(await read(doc.id)).toMatchObject({ filename: doc.filename });
    expect(log()).toContain(`still in the storage: ${names[1]}`);

    answer = () => "ok";
    await payload.delete({ collection: "media", id: doc.id });
    expect(await read(doc.id)).toBeNull();
    expect(names.filter((name) => files.has(name))).toEqual([]);
  }, 60_000);

  it("deletes all files when the request asks for one field only", async () => {
    const doc = await upload();
    await payload.delete({ collection: "media", id: doc.id, select: { alt: true } });
    expect(namesOf(doc).filter((name) => files.has(name))).toEqual([]);
  }, 60_000);

  it("says it in Bangla to staff who use the CMS in Bangla", async () => {
    const doc = await upload();
    answer = (method) => (method === "DELETE" ? "500" : "ok");
    const { createLocalReq } = await import("payload");
    const req = await createLocalReq({}, payload);
    req.i18n = { ...req.i18n, language: "bn-BD" };
    await expect(payload.delete({ collection: "media", id: doc.id, req })).rejects.toThrow(
      "ছবিটি মোছা যায়নি। পরে আবার চেষ্টা করুন।",
    );
    answer = () => "ok";
    await payload.delete({ collection: "media", id: doc.id });
  }, 60_000);

  it("several at once: only the one that fails stays", async () => {
    const [one, two] = [await upload(), await upload()];
    answer = (method, file) => (method === "DELETE" && file === two.filename ? "500" : "ok");
    const where = { id: { in: [one.id, two.id] } };
    const result = await payload.delete({ collection: "media", where });
    expect(result.docs.map((doc) => doc.id)).toEqual([one.id]);
    expect(result.errors).toEqual([{ id: two.id, isPublic: true, message: notDeleted }]);
    expect(await read(one.id)).toBeNull();
    expect(await read(two.id)).not.toBeNull();

    answer = () => "ok";
    await payload.delete({ collection: "media", where });
    expect(await read(two.id)).toBeNull();
    expect(namesOf(two).filter((name) => files.has(name))).toEqual([]);
  }, 60_000);

  it("leaves the files of an image that somebody else is editing", async () => {
    const doc = await upload();
    const user = await payload.create({
      collection: "users",
      data: {
        email: "editor@example.test",
        password: randomBytes(12).toString("hex"),
        role: "content_seo",
        name: "Editor",
      } as never,
    });
    await payload.create({
      collection: "payload-locked-documents",
      data: {
        document: { relationTo: "media", value: doc.id },
        user: { relationTo: "users", value: user.id },
      } as never,
    });
    const before = kept(doc);
    const locked = { collection: "media", overrideLock: false } as const;
    await expect(payload.delete({ ...locked, id: doc.id })).rejects.toThrow(/locked/);
    const bulk = await payload.delete({ ...locked, where: { id: { equals: doc.id } } });
    expect(bulk.errors[0]?.message).toMatch(/locked/);
    expect(kept(doc)).toEqual(before);
    expect(await read(doc.id)).not.toBeNull();
  }, 60_000);

  it.each(["crop", "replacement"])(
    "a failed %s leaves the old image as it was",
    async (what) => {
      const doc = await upload();
      const before = kept(doc);
      const entry = await read(doc.id);
      const log = logged();
      // The new original is taken; one of its sizes is not.
      answer = (method, file) => (method === "PUT" && file.includes("400x") ? "500" : "ok");
      const save =
        what === "crop"
          ? crop(doc.id)
          : payload.update({ collection: "media", id: doc.id, data: {}, file: await png(200) });
      await expect(save).rejects.toMatchObject({ message: notReplaced, isPublic: true });
      expect(kept(doc)).toEqual(before);
      expect(await read(doc.id)).toEqual(entry);
      // 3 for the first upload; now 2 that work and 3 tries of the one that fails.
      await uploadsEnd(3 + 5);
      expect(log()).toMatch(/some may be in the storage: gate.*\.\w+, gate.*400x/);

      // The new files that were stored go; the image keeps its own.
      const [job] = await jobs(doc.id);
      expect(there(job!.input.files)).toHaveLength(2);
      const minutes = (Date.parse(job!.waitUntil) - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(3);
      expect(minutes).toBeLessThanOrEqual(5);
      answer = () => "ok";
      await later();
      await run();
      expect(there(job!.input.files)).toEqual([]);
      expect(kept(doc)).toEqual(before);
      expect(await jobs(doc.id)).toEqual([]);
    },
    60_000,
  );

  it.each(["crop", "replacement"])(
    "a %s keeps the old files for an hour, for pages that still show them",
    async (what) => {
      const doc = await upload();
      const old = namesOf(doc);
      const saved =
        what === "crop"
          ? await crop(doc.id)
          : await payload.update({
              collection: "media",
              id: doc.id,
              locale: "en",
              data: {},
              file: await png(200),
            });
      const now = namesOf(saved);
      expect(now).toHaveLength(3);
      expect(now.filter((name) => old.includes(name))).toEqual([]);
      expect(saved.url).toContain(saved.filename!);
      const [job] = await jobs(doc.id);
      expect(job!.input.files).toEqual(old);
      const minutes = (Date.parse(job!.waitUntil) - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(58);
      expect(minutes).toBeLessThanOrEqual(60);

      await run();
      expect(there(old)).toEqual(old);
      await later();
      // An earlier release runs this queue only, and does not know the job.
      await run("default");
      expect(await jobs(doc.id)).toMatchObject([{ hasError: false, totalTried: 0 }]);
      await run();
      expect(there(old)).toEqual([]);
      expect(there(now)).toEqual(now);
      expect(await jobs(doc.id)).toEqual([]);
    },
    60_000,
  );

  it("the job is tried again, and names the files each time; deleting the image deletes them too", async () => {
    const doc = await upload();
    const old = namesOf(doc);
    const now = namesOf(await crop(doc.id));
    const log = logged();
    answer = (method, file) => (method === "DELETE" && file === old[1] ? "500" : "ok");
    await later();
    await run();
    expect(log()).toContain(`still in the storage: ${old[1]}`);
    const [failed] = await jobs(doc.id);
    expect(failed).toMatchObject({ hasError: false, processing: false, totalTried: 1 });
    expect(Date.parse(failed!.waitUntil)).toBeGreaterThan(Date.now() + 4 * 60_000);
    for (let i = 0; i < 5; i++) {
      await later();
      await run();
    }
    expect(await jobs(doc.id)).toMatchObject([{ hasError: true, totalTried: 6 }]);

    // Given up: once more a day later, not before.
    await releaseImageJobs(payload);
    expect(await jobs(doc.id)).toMatchObject([{ hasError: true }]);
    await sql("UPDATE payload_jobs SET updated_at = now() - interval '25 hours'");
    await releaseImageJobs(payload);
    expect(await jobs(doc.id)).toMatchObject([{ hasError: false }]);
    await run();
    expect(await jobs(doc.id)).toMatchObject([{ hasError: true, totalTried: 7 }]);

    // The entry stays while an old file is there, and goes with it.
    const remove = () => payload.delete({ collection: "media", id: doc.id });
    await expect(remove()).rejects.toThrow(notDeleted);
    expect(await read(doc.id)).not.toBeNull();
    expect(await jobs(doc.id)).toHaveLength(1);
    answer = () => "ok";
    await remove();
    expect(there([...old, ...now])).toEqual([]);
    expect(await jobs(doc.id)).toEqual([]);
  }, 60_000);

  it("several deleted at once: their old files go too", async () => {
    const doc = await upload();
    const old = namesOf(doc);
    await crop(doc.id);
    await payload.delete({ collection: "media", where: { id: { equals: doc.id } } });
    expect(there(old)).toEqual([]);
    expect(await jobs(doc.id)).toEqual([]);
  }, 60_000);

  it("the job may run twice, also after a restart, and never deletes a file in use", async () => {
    const [doc, other] = [await upload(), await upload(50)];
    const old = namesOf(doc);
    await crop(doc.id);
    const [{ input }] = (await jobs(doc.id)) as [Job];
    // The same work again, with another image's size among the files.
    await payload.jobs.queue({
      task: "deleteOldImageFiles",
      queue: "images",
      input: { ...input, files: [...old, namesOf(other)[2]!] },
    });
    await later();
    await sql("UPDATE payload_jobs SET processing = true, updated_at = now()");
    await releaseImageJobs(payload);
    expect((await jobs(doc.id)).map((job) => job.processing)).toEqual([true, true]);
    await sql("UPDATE payload_jobs SET updated_at = now() - interval '11 minutes'");
    await releaseImageJobs(payload);
    await run();
    expect(await jobs(doc.id)).toEqual([]);
    expect(there(old)).toEqual([]);
    expect(there(namesOf(other))).toEqual(namesOf(other));
  }, 60_000);

  describe("files that nothing knows (issue 2170)", () => {
    const HOUR = 60 * 60_000;
    /** The check of one CMS process: called again with a later time, it remembers. */
    const newProcess = async () => {
      const { imageFiles } = await import("../src/payload/image-files.ts");
      const { dailyCheck } = imageFiles("images", {
        endpoint: process.env.PAYLOAD_S3_ENDPOINT!,
        region: "auto",
        forcePathStyle: true,
        credentials: { accessKeyId: "x", secretAccessKey: "x" },
      });
      return (hours: number) => dailyCheck(payload, Date.now() + hours * HOUR);
    };
    const put = (name: string, hoursAgo = 48) => {
      files.set(name, Buffer.from("x"));
      dates.set(name, new Date(Date.now() - hoursAgo * HOUR));
    };
    const drop = (names: string[]) => names.forEach((name) => files.delete(name));
    const warned = () => {
      const warn = vi.spyOn(payload.logger, "warn");
      return () => warn.mock.calls.map(([entry]) => (entry as { msg?: string }).msg).join("\n");
    };

    it("names them first and deletes them a day later, never a file of an image or a job", async () => {
      const [doc, cropped] = [await upload(), await upload(60)];
      const old = namesOf(cropped);
      const inUse = [...namesOf(doc), ...old, ...namesOf(await crop(cropped.id))];
      for (const name of inUse) dates.set(name, new Date(Date.now() - 48 * HOUR));
      const left = ["left-v0a1b2c.webp", "folder/left-v0a1b2c.webp"];
      for (const name of left) put(name, 25);
      put("new-v0a1b2c.webp", 23);
      const [check, log] = [await newProcess(), warned()];
      await check(0);
      expect(there(left)).toEqual(left);
      expect(log()).toMatch(/a day deletes them: left-v0a1b2c\.webp, folder\/left-v0a1b2c\.webp$/);
      await check(23);
      expect(there(left)).toEqual(left);
      await check(24.1);
      expect(there(left)).toEqual([]);
      expect(log()).toMatch(/no image used them: left-v0a1b2c\.webp, folder\/left-v0a1b2c\.webp$/m);
      // Old enough by now, but seen for the first time.
      expect(there(["new-v0a1b2c.webp"])).toHaveLength(1);
      expect(there(inUse)).toEqual(inUse);
      drop(["new-v0a1b2c.webp"]);
    }, 60_000);

    it("a file that an image has by the second check stays", async () => {
      const name = "late-v0a1b2c.webp";
      put(name);
      const check = await newProcess();
      await check(0);
      const { id, filename } = await upload(70);
      await sql(`UPDATE media SET filename = '${name}' WHERE id = ${id}`);
      await check(25);
      expect(there([name])).toEqual([name]);
      await sql(`UPDATE media SET filename = '${filename}' WHERE id = ${id}`);
      drop([name]);
    }, 60_000);

    it("another installation's bucket: many images in the database, none of the files", async () => {
      await upload();
      const own = new Map(files);
      files.clear();
      const names = ["a-v000001.webp", "b-v000002.webp"];
      for (const name of names) put(name);
      const [check, errors] = [await newProcess(), logged()];
      await check(0);
      await check(25);
      expect(there(names)).toEqual(names);
      expect(errors()).toMatch(/2 files .* only 0 have one.*bucket\? Nothing was deleted\./);
      files.clear();
      for (const [name, data] of own) files.set(name, data);
    }, 60_000);

    it("more than 20 at once: nothing is deleted", async () => {
      for (let i = 0; i < 8; i++) await upload();
      const names = Array.from({ length: 21 }, (_, i) => `many-${i}-v0a1b2c.webp`);
      for (const name of names) put(name);
      const [check, errors] = [await newProcess(), logged()];
      await check(0);
      await check(25);
      expect(there(names)).toEqual(names);
      expect(errors()).toMatch(/21 files .* more than 20 at once.*Nothing was deleted\./);
      drop(names);
    }, 60_000);

    it("nothing is deleted while the old database of a restore is there", async () => {
      const name = "left-v0a1b2c.webp";
      put(name);
      const [check, errors] = [await newProcess(), logged()];
      await check(0);
      // The check asks this first.
      const { drizzle } = payload.db as unknown as { drizzle: { execute: () => Promise<object> } };
      const asked = vi
        .spyOn(drizzle, "execute")
        .mockResolvedValueOnce({ rows: [{ datname: "payload_before_20261227" }] });
      await check(25);
      expect(asked).toHaveBeenCalledTimes(1);
      expect(errors()).toContain(
        "the database payload_before_20261227 of a restore is still there",
      );
      // Then it starts again: named once more, and deleted a day later.
      await check(50);
      expect(there([name])).toEqual([name]);
      await check(75);
      expect(there([name])).toEqual([]);
    }, 60_000);

    it("runs with the CMS's other jobs, once a day, and does not hold them up", async () => {
      put("left-v0a1b2c.webp");
      const tick = () => payload.config.jobs.shouldAutoRun!(payload);
      const log = warned();
      expect(await tick()).toBe(true);
      await vi.waitFor(() => expect(log()).toContain("left-v0a1b2c.webp"), 10_000);
      const read = lists;
      await tick();
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(lists).toBe(read);
      const later = Date.now() + 25 * HOUR;
      vi.spyOn(Date, "now").mockReturnValue(later);
      await tick();
      await vi.waitFor(() => expect(there(["left-v0a1b2c.webp"])).toEqual([]), 10_000);
    }, 60_000);
  });

  it("a new image never takes the name of an old file that waits", async () => {
    const doc = await upload();
    await crop(doc.id);
    expect(namesOf(doc)).not.toContain((await upload()).filename);
  }, 60_000);

  it("the migration can go down with a job waiting, and up again", async () => {
    const doc = await upload();
    await crop(doc.id);
    const migration =
      await import("../src/payload/migrations/20261224_192028_old_image_files_job.ts");
    const { drizzle: db } = payload.db as unknown as { drizzle: never };
    await migration.down({ db } as never);
    expect(await jobs(doc.id)).toHaveLength(1);
    await migration.up({ db } as never);
    await migration.up({ db } as never);
    await later();
    await run();
    expect(await jobs(doc.id)).toEqual([]);
  }, 60_000);

  it("a new image that cannot be stored leaves no entry", async () => {
    const { totalDocs } = await payload.count({ collection: "media" });
    const before = new Set(files.keys());
    answer = (method, file) => (method === "PUT" && file.includes("400x") ? "500" : "ok");
    await expect(upload()).rejects.toMatchObject({
      message: "The image was not saved. Try again later.",
      isPublic: true,
    });
    expect((await payload.count({ collection: "media" })).totalDocs).toBe(totalDocs);
    await uploadsEnd(2 + 3);
    // Two of its files were stored: the job deletes them.
    const stored = [...files.keys()].filter((name) => !before.has(name));
    expect(stored).toHaveLength(2);
    answer = () => "ok";
    await later();
    await run();
    expect(there(stored)).toEqual([]);
  }, 60_000);

  it("many saves that fail at once do not stop the CMS: it has five database connections", async () => {
    const doc = await upload();
    const entry = await read(doc.id);
    answer = (method, file) => (method === "PUT" && file.includes("400x") ? "500" : "ok");
    const failed = await Promise.allSettled(Array.from({ length: 12 }, () => upload()));
    expect(failed.map(({ status }) => status)).toEqual(Array(12).fill("rejected"));
    expect(await read(doc.id)).toEqual(entry);
    await uploadsEnd(3 + 12 * 5);
  }, 60_000);

  it("changes that wait for one image go on when the first one fails", async () => {
    const doc = await upload();
    // The first save is refused; the others wait for the image until then.
    let first: string | undefined;
    answer = (method, file) => {
      if (method !== "PUT") return "ok";
      first ??= file.match(/-v[0-9a-f]{6}/)![0];
      return file.includes(first) ? "500" : "ok";
    };
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => crop(doc.id)));
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(there(namesOf((await read(doc.id))!))).toHaveLength(3);
  }, 60_000);

  it("stores the files also when the request asks for one field only", async () => {
    const select = { alt: true } as const;
    const { id } = await payload.create({
      collection: "media",
      locale: "en",
      data: { alt: "Gate" },
      file: await png(10),
      select,
    });
    const old = namesOf((await read(id))!);
    expect(there(old)).toHaveLength(3);
    await payload.update({ collection: "media", id, data: {}, file: await png(200), select });
    const now = namesOf((await read(id))!);
    expect(now.filter((name) => old.includes(name))).toEqual([]);
    expect(there(now)).toHaveLength(3);
    expect((await jobs(id))[0]!.input.files).toEqual(old);
  }, 60_000);

  it("a crop stores its files also when the request asks for one field only", async () => {
    const doc = await upload();
    await crop(doc.id, { alt: true });
    const now = namesOf((await read(doc.id))!);
    expect(now.filter((name) => namesOf(doc).includes(name))).toEqual([]);
    expect(there(now)).toHaveLength(3);
    expect((await jobs(doc.id))[0]!.input.files).toEqual(namesOf(doc));
  }, 60_000);

  it("a copy stores its files also when the request asks for one field only", async () => {
    const doc = await upload();
    const before = kept(doc);
    const select = { alt: true } as const;
    const { id } = await payload.duplicate({ collection: "media", id: doc.id, select });
    const copy = namesOf((await read(id))!);
    expect(copy.filter((name) => namesOf(doc).includes(name))).toEqual([]);
    expect(there(copy)).toHaveLength(3);
    await later();
    await run();
    expect(kept(doc)).toEqual(before);
    expect(there(namesOf(doc))).toHaveLength(3);
  }, 60_000);

  it("two people crop the same image at once: every file has an entry or a job", async () => {
    const doc = await upload();
    const before = new Set(files.keys());
    await Promise.all([crop(doc.id), crop(doc.id)]);
    const added = [...files.keys()].filter((name) => !before.has(name));
    const waiting = (await jobs(doc.id)).flatMap((job) => job.input.files);
    expect(waiting).toHaveLength(6);
    expect([...namesOf(doc), ...added].sort()).toEqual(
      [...namesOf((await read(doc.id))!), ...waiting].sort(),
    );
  }, 60_000);

  it("a delete during somebody's crop deletes the new files too", async () => {
    const doc = await upload();
    const before = new Set(files.keys());
    // The delete comes in while the crop is storing its files.
    let deleting: Promise<unknown> | undefined;
    answer = (method) => {
      if (method === "PUT") deleting ??= payload.delete({ collection: "media", id: doc.id });
      return "ok";
    };
    await crop(doc.id);
    await deleting;
    expect(await read(doc.id)).toBeNull();
    expect([...files.keys()].filter((name) => !before.has(name))).toEqual([]);
    expect(namesOf(doc).filter((name) => files.has(name))).toEqual([]);
  }, 60_000);

  it("an image in a folder of the storage: its files are found there", async () => {
    const doc = await upload();
    const move = (name: string) => {
      files.set(`team/k1/${name}`, files.get(name)!);
      files.delete(name);
      return `team/k1/${name}`;
    };
    const old = namesOf(doc).map(move);
    await sql(`UPDATE media SET prefix = 'team', _objectkey = 'k1' WHERE id = ${doc.id}`);
    const saved = await payload.update({
      collection: "media",
      id: doc.id,
      locale: "en",
      data: {},
      file: await png(200),
    });
    const now = namesOf(saved).map((name) => `team/k1/${name}`);
    expect(there(now)).toEqual(now);
    expect((await jobs(doc.id))[0]!.input.files).toEqual(old);
    await later();
    await run();
    expect(there(old)).toEqual([]);
    await payload.delete({ collection: "media", id: doc.id });
    expect(there(now)).toEqual([]);
  }, 60_000);

  it("a request cannot say which files belong to an image", async () => {
    const other = await upload(50);
    const sent = {
      filename: other.filename,
      sizes: other.sizes,
      prefix: "team",
      _objectKey: "k1",
    };
    const doc = await payload.create({
      collection: "media",
      locale: "en",
      data: { alt: "Gate", ...sent },
      file: await png(10),
    });
    const names = namesOf(doc);
    expect(there(names)).toEqual(names);
    expect(names.filter((name) => namesOf(other).includes(name))).toEqual([]);

    const changed = { alt: "Door", ...sent };
    const one = await payload.update({ collection: "media", id: doc.id, data: changed });
    expect(one.alt).toBe("Door");
    await payload.update({ collection: "media", where: { id: { equals: doc.id } }, data: changed });
    const saved = await read(doc.id);
    expect(namesOf(saved!)).toEqual(names);
    expect(saved!.prefix || null).toBeNull();
    expect(saved!._objectKey ?? null).toBeNull();

    await payload.delete({ collection: "media", id: doc.id });
    expect(there(names)).toEqual([]);
    expect(there(namesOf(other))).toEqual(namesOf(other));
  }, 60_000);

  it("staff can edit one image in a request, not several", async () => {
    const doc = await upload();
    const user = await payload.create({
      collection: "users",
      data: {
        email: "publisher@example.test",
        password: randomBytes(12).toString("hex"),
        role: "content_seo",
        name: "Publisher",
      } as never,
    });
    const asStaff = {
      collection: "media",
      locale: "en",
      data: { alt: "Door" },
      overrideAccess: false,
      user: { ...user, collection: "users" },
    } as const;
    expect((await payload.update({ ...asStaff, id: doc.id })).alt).toBe("Door");
    const several = payload.update({ ...asStaff, where: { id: { equals: doc.id } } });
    await expect(several).rejects.toMatchObject({ status: 403 });
  }, 60_000);

  it("several replaced at once, during somebody's crop: every file has an entry or a job", async () => {
    const doc = await upload();
    const before = new Set(files.keys());
    // Comes in while the crop is storing its files, and reads the image before the crop is saved.
    let replacing: Promise<{ errors: unknown[] }> | undefined;
    const file = await png(200);
    answer = (method) => {
      if (method === "PUT")
        replacing ??= payload.update({
          collection: "media",
          where: { id: { equals: doc.id } },
          data: {},
          file,
        });
      return "ok";
    };
    await crop(doc.id);
    expect((await replacing)!.errors).toEqual([]);
    const added = [...files.keys()].filter((name) => !before.has(name));
    const waiting = (await jobs(doc.id)).flatMap((job) => job.input.files);
    expect([...namesOf(doc), ...added].sort()).toEqual(
      [...namesOf((await read(doc.id))!), ...waiting].sort(),
    );
    expect(waiting).toHaveLength(6);
  }, 60_000);

  it("a store that never answers: the delete ends within a minute, with the message", async () => {
    const doc = await upload();
    answer = () => "silent";
    const started = Date.now();
    await expect(payload.delete({ collection: "media", id: doc.id })).rejects.toThrow(notDeleted);
    const seconds = (Date.now() - started) / 1000;
    console.log(`delete ended after ${seconds.toFixed(1)} s`);
    expect(seconds).toBeLessThan(60);
    answer = () => "ok";
    expect(await read(doc.id)).not.toBeNull();
    await payload.delete({ collection: "media", id: doc.id });
    expect(await read(doc.id)).toBeNull();
  }, 90_000);
});
