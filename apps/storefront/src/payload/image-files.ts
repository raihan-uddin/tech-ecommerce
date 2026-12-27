import { randomBytes } from "node:crypto";
import { S3, type S3ClientConfig } from "@aws-sdk/client-s3";
import { type PostgresAdapter, sql } from "@payloadcms/db-postgres";
import { buildStoragePathData, sanitizePrefix } from "@payloadcms/plugin-cloud-storage/utilities";
import {
  APIError,
  killTransaction,
  NotFound,
  type CollectionAfterChangeHook,
  type CollectionAfterDeleteHook,
  type CollectionBeforeChangeHook,
  type CollectionBeforeDeleteHook,
  type CollectionBeforeOperationHook,
  type Payload,
  type PayloadRequest,
  type Plugin,
  type TaskConfig,
} from "payload";
import { bilingual, say, type AdminText } from "../lib/cms/admin-text.ts";

// What an editor is told about an image is true for its files too (issue 2030). Payload's storage
// plugin only logs a failed delete, so the entry went and the file kept its public address; and a
// crop wrote over the old file, so one that failed half-way lost the old image. The plugin still
// uploads. The rest is here:
// - Delete: the entry goes only when its files are gone.
// - Replace or crop: new files get new names; the old ones are deleted an hour later, by a job,
//   because pages with their addresses can be at Cloudflare for some more minutes.
// - A save that fails: the same job deletes the new files that were already stored.
// - Two changes to one image wait for each other. Otherwise the second would work with the old
//   names, and the first one's files would stay in the storage without an entry.
// - Which files belong to an image is never taken from a request.
// - A CMS that is stopped in the middle of a save leaves files that nothing knows. Once a day they
//   are looked for and deleted (issue 2170).

const notDeleted = bilingual(
  "The image was not deleted. Try again later.",
  "ছবিটি মোছা যায়নি। পরে আবার চেষ্টা করুন।",
);
const notReplaced = bilingual(
  "The image was not saved. The old image is still there. Try again later.",
  "ছবিটি সেভ করা যায়নি। আগের ছবিটিই আছে। পরে আবার চেষ্টা করুন।",
);
const notSaved = bilingual(
  "The image was not saved. Try again later.",
  "ছবিটি সেভ করা যায়নি। পরে আবার চেষ্টা করুন।",
);

type Image = {
  filename?: string | null;
  prefix?: string | null;
  _objectKey?: string | null;
  sizes?: Record<string, { filename?: string | null } | null | undefined> | null;
};

/** The original and every size, as the storage plugin calls them in the bucket. */
const filesOf = (image: Image | null | undefined): string[] => {
  const docPrefix = [image?.prefix, image?._objectKey]
    .map((folder) => sanitizePrefix(folder ?? ""))
    .filter(Boolean)
    .join("/");
  return [image?.filename, ...Object.values(image?.sizes ?? {}).map((size) => size?.filename)]
    .filter((name): name is string => !!name)
    .map((filename) => buildStoragePathData({ docPrefix, filename }).storageFilePath);
};

/** Longer than any page can show an old address: 10 minutes in the shop, 10 at Cloudflare. */
const OLD_FILES_WAIT_MS = 60 * 60_000;
/** After a save that failed. The client may still be sending the other files, for up to 47 s. */
const FAILED_FILES_WAIT_MS = 5 * 60_000;
/** Files that nothing knows are left alone for this long: a save may still be going on. */
const UNKNOWN_FILES_WAIT_MS = 24 * 60 * 60_000;
/** An upload that was cut off leaves up to four. More than this at once needs a person to look. */
const MAX_UNKNOWN_FILES = 20;
const JOB = "deleteOldImageFiles";
/** Not "default": a release from before this job marks a job it does not know as failed. */
export const IMAGE_QUEUE = "images";

/** Runs SQL in this request's own transaction. */
async function inTransaction(req: PayloadRequest, statement: ReturnType<typeof sql>) {
  const id = await req.transactionID;
  const session = id ? (req.payload.db as unknown as PostgresAdapter).sessions[id] : undefined;
  if (!session) throw new Error("CMS: changing an image needs a transaction");
  return session.db.execute(statement);
}

/** Until this request's transaction ends, other changes to the image wait. */
const lockImage = (req: PayloadRequest, id: number) =>
  inTransaction(req, sql`SELECT id FROM media WHERE id = ${id} FOR UPDATE`);

/** As it is in the database, in this request's transaction. */
const readImage = (req: PayloadRequest, id: number) =>
  req.payload.db.findOne<Image & { id: number }>({
    collection: "media",
    where: { id: { equals: id } },
    req,
  });

/** Old files of an image that wait for their job, or whose job has given up. */
async function waitingFiles(req: PayloadRequest, id: number): Promise<string[]> {
  const { rows } = await inTransaction(
    req,
    sql`SELECT input FROM payload_jobs WHERE task_slug = ${JOB} AND input->>'image' = ${String(id)}`,
  );
  return (rows as { input: { files: string[] } }[]).flatMap((job) => job.input.files);
}

/**
 * Before each check of the queue: give back the jobs of a CMS process that stopped in the middle
 * of one (they may run twice), and try those that gave up once more every day.
 */
export async function releaseImageJobs(payload: Payload): Promise<void> {
  await (payload.db as unknown as PostgresAdapter).drizzle.execute(
    sql`UPDATE payload_jobs SET processing = false, has_error = false, updated_at = now()
        WHERE task_slug = ${JOB} AND (
          (processing AND updated_at < now() - interval '10 minutes') OR
          (has_error AND updated_at < now() - interval '1 day')
        )`,
  );
}

const publicError = (req: PayloadRequest, text: AdminText) =>
  new APIError(say(req, text), 503, undefined, true);

/**
 * `strict` goes around Payload's storage plugin, which has the same bucket and client settings.
 * `task` is in the config with or without object storage: its name is part of the tables.
 */
export function imageFiles(bucket: string, config: S3ClientConfig) {
  let client: S3 | undefined;

  /** Tries every file, and returns those that are still there. One already gone counts as deleted. */
  async function remove(payload: Payload, files: string[]): Promise<string[]> {
    client ??= new S3(config);
    const s3 = client;
    const results = await Promise.allSettled(
      files.map((Key) => s3.deleteObject({ Bucket: bucket, Key })),
    );
    const left = files.filter((_, i) => {
      const result = results[i]!;
      return result.status === "rejected" && (result.reason as Error)?.name !== "NoSuchKey";
    });
    if (left.length) {
      const failed = results.find((r) => r.status === "rejected" && r.reason?.name !== "NoSuchKey");
      payload.logger.error({
        err: (failed as PromiseRejectedResult).reason,
        msg: `CMS images: not deleted, still in the storage: ${left.join(", ")}`,
      });
    }
    return left;
  }

  /** An image's files, and older ones that still wait for their job. */
  async function removeOrFail(req: PayloadRequest, id: number, files: string[]) {
    if ((await remove(req.payload, files)).length) throw publicError(req, notDeleted);
    // A job that is running right now ends by itself.
    await inTransaction(
      req,
      sql`DELETE FROM payload_jobs
          WHERE task_slug = ${JOB} AND input->>'image' = ${String(id)} AND NOT processing`,
    );
  }

  const task: TaskConfig<{ input: { image: number; files: string[] }; output: object }> = {
    slug: JOB,
    inputSchema: [
      { name: "image", type: "number", required: true },
      { name: "files", type: "text", hasMany: true, required: true },
    ],
    // Tried again after 5, 10, 20, 40 and 80 minutes. Each failure logs the names. Then
    // once a day (releaseImageJobs), and when the image is deleted.
    retries: { attempts: 5, backoff: { type: "exponential", delay: 5 * 60_000 } },
    handler: async ({ input, req: { payload } }) => {
      const { files } = input;
      // Never a file that an entry uses, for example after a backup was put back.
      const names = files.map((file) => file.split("/").pop()!);
      const { imageSizes = [] } = payload.collections.media.config.upload;
      const { docs } = await payload.find({
        collection: "media",
        depth: 0,
        pagination: false,
        where: {
          or: ["filename", ...imageSizes.map(({ name }) => `sizes.${name}.filename`)].map(
            (field) => ({ [field]: { in: names } }),
          ),
        },
      });
      const used = new Set(docs.flatMap((doc) => filesOf(doc as Image)));
      const left = await remove(
        payload,
        files.filter((file) => !used.has(file)),
      );
      if (left.length) throw new Error(`Old image files not deleted: ${left.join(", ")}`);
      return { output: {} };
    },
  };

  /** What the last check found and did not delete. In memory: a restart only delays a delete. */
  let seen = new Set<string>();
  /**
   * Finds the files in the bucket that no image and no waiting job has, and logs their names. The
   * next check, a day later, deletes those that still have none.
   */
  async function deleteUnknownFiles(payload: Payload, now: number) {
    const before = seen;
    seen = new Set();
    const { drizzle } = payload.db as unknown as PostgresAdapter;
    // After a restore the old database stays for some days, and may be put back (restore.sh).
    const { rows: copies } = await drizzle.execute(
      sql`SELECT datname FROM pg_database
          WHERE starts_with(datname::text, current_database() || '_before_')
             OR starts_with(datname::text, current_database() || '_restore_')`,
    );
    if (copies.length)
      return payload.logger.error({
        msg: `CMS images: the database ${String(copies[0]!.datname)} of a restore is still there. Nothing was deleted.`,
      });

    client ??= new S3(config);
    const files: { name: string; old: boolean }[] = [];
    let ContinuationToken: string | undefined;
    do {
      const page = await client.listObjectsV2({ Bucket: bucket, ContinuationToken });
      for (const { Key, LastModified } of page.Contents ?? [])
        if (Key && LastModified)
          files.push({ name: Key, old: now - LastModified.getTime() > UNKNOWN_FILES_WAIT_MS });
      ContinuationToken = page.NextContinuationToken;
    } while (ContinuationToken);
    // The images before the jobs: a crop saves its new names and the job for the old files at the
    // same moment, so the old names are always in one of the two.
    const { docs } = await payload.find({ collection: "media", depth: 0, pagination: false });
    const { rows } = await drizzle.execute(
      sql`SELECT input FROM payload_jobs WHERE task_slug = ${JOB}`,
    );
    const known = new Set([
      ...docs.flatMap((doc) => filesOf(doc as Image)),
      ...(rows as { input: { files: string[] } }[]).flatMap((job) => job.input.files),
    ]);
    const unknown = files.filter(({ name, old }) => old && !known.has(name)).map((f) => f.name);
    if (!unknown.length) return;
    // Counted in the bucket: with another installation's bucket or database, none is known.
    const knownHere = files.filter(({ name }) => known.has(name)).length;
    if (unknown.length > knownHere)
      return payload.logger.error({
        msg: `CMS images: ${unknown.length} files in the storage have no image, and only ${knownHere} have one. Is this the right database and bucket? Nothing was deleted.`,
      });
    if (unknown.length > MAX_UNKNOWN_FILES)
      return payload.logger.error({
        msg: `CMS images: ${unknown.length} files in the storage have no image, more than ${MAX_UNKNOWN_FILES} at once: ${unknown.join(", ")}. Nothing was deleted.`,
      });

    const due = unknown.filter((file) => before.has(file));
    const left = new Set(await remove(payload, due));
    seen = new Set(unknown.filter((file) => !before.has(file) || left.has(file)));
    const gone = due.filter((file) => !left.has(file));
    if (gone.length)
      payload.logger.warn({ msg: `CMS images: deleted, no image used them: ${gone.join(", ")}` });
    const found = unknown.filter((file) => !before.has(file));
    if (found.length)
      payload.logger.warn({
        msg: `CMS images: no image uses these files, the check in a day deletes them: ${found.join(", ")}`,
      });
  }

  let nextCheck = 0;
  /** Called before each check of the queue, every minute: looks at the start, then once a day. */
  async function dailyCheck(payload: Payload, now = Date.now()): Promise<void> {
    if (now < nextCheck) return;
    nextCheck = now + 24 * 60 * 60_000;
    await deleteUnknownFiles(payload, now).catch((err: unknown) =>
      payload.logger.error({ err, msg: "CMS images: not checked for files without an image" }),
    );
  }

  // One image: its files go last (afterDelete), when Payload has checked that nobody else is
  // editing it; an error undoes the rest. Several at once: Payload has checked that already, and
  // keeps what it removed from the database when one image fails, so there the files go first.
  const begin: CollectionBeforeOperationHook = async ({ args, operation, overrideAccess, req }) => {
    const { id } = args as { id?: number | string };
    if (operation === "delete") req.context.imagesInBulk = id === undefined;
    // The plugin uploads the files that the saved document names: it must have all fields. Also
    // without a file here: for a crop or a copy Payload reads the stored image after this step.
    if (operation === "create" || operation === "update")
      delete (args as { select?: unknown }).select;
    // Before Payload reads the entry. Its access check comes later: visitors lock nothing.
    if (
      operation === "update" &&
      Number.isInteger(Number(id ?? NaN)) &&
      (req.user || overrideAccess)
    )
      await lockImage(req, Number(id));
  };
  const beforeDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
    await lockImage(req, Number(id));
    // Read here: the document of afterDelete has only the fields the request asked for.
    const image = await readImage(req, Number(id));
    const files = [...new Set([...filesOf(image), ...(await waitingFiles(req, Number(id)))])];
    if (req.context.imagesInBulk) await removeOrFail(req, Number(id), files);
    else req.context.imageFiles = { id, files };
  };
  const afterDelete: CollectionAfterDeleteHook = async ({ id, req }) => {
    const noted = req.context.imageFiles as { id: unknown; files: string[] } | undefined;
    if (noted && noted.id === id) await removeOrFail(req, Number(id), noted.files);
  };

  /** Files an image had when its save began, by its id. */
  const oldFiles = (req: PayloadRequest) =>
    (req.context.oldImageFiles ??= new Map()) as Map<number, string[]>;

  // Every upload gets a name that was never used: a crop would write over the old file (Payload
  // keeps the name), and a new image could take the name of an old file that waits for its job.
  // The folder, and the names when there is no new file, stay as they are in the database.
  const setNames: CollectionBeforeChangeHook = async ({ data, operation, originalDoc, req }) => {
    if (req.context.skipCloudStorage) return data;
    let stored: Image | null = null;
    if (operation === "update") {
      const id = Number(originalDoc.id);
      // Several at once: Payload read them before anything was locked.
      await lockImage(req, id);
      stored = await readImage(req, id);
      if (!stored) throw new NotFound(req.t);
      oldFiles(req).set(id, filesOf(stored));
    }
    data.prefix = stored?.prefix;
    data._objectKey = stored?._objectKey;
    if (!req.file) {
      data.filename = stored?.filename;
      data.sizes = stored?.sizes;
      return data;
    }
    if (typeof data.filename !== "string") return data;
    const stem = data.filename.replace(/\.[^.]*$/, "");
    const renamed = `${stem.replace(/-v[0-9a-f]{6}$/, "")}-v${randomBytes(3).toString("hex")}`;
    const rename = (name: string) =>
      name.startsWith(stem) ? renamed + name.slice(stem.length) : `${renamed}-${name}`;
    data.filename = rename(data.filename);
    for (const size of Object.values((data as Image).sizes ?? {}))
      if (size?.filename) size.filename = rename(size.filename);
    return data;
  };

  /** The plugin's own step after a save: it uploads. */
  const save =
    (upload: CollectionAfterChangeHook): CollectionAfterChangeHook =>
    async (args) => {
      const { doc, operation, req } = args;
      // The plugin's save inside the save, or no new file.
      if (req.context.skipCloudStorage || !req.file) return upload(args);
      try {
        // Without the previous document the plugin leaves the old files alone.
        const saved: unknown = await upload({ ...args, previousDoc: undefined });
        const old = (operation === "update" && oldFiles(req).get(Number(doc.id))) || [];
        // Saved together with the image, or not at all.
        if (old.length)
          await req.payload.jobs.queue({
            task: JOB,
            queue: IMAGE_QUEUE,
            input: { image: Number(doc.id), files: old },
            waitUntil: new Date(Date.now() + OLD_FILES_WAIT_MS),
            req,
          });
        return saved;
      } catch (err) {
        const files = filesOf(doc);
        req.payload.logger.error({
          err,
          msg: `CMS images: not saved, some may be in the storage: ${files.join(", ")}`,
        });
        // Undone now, not by Payload later: the job needs a database connection of its own, and
        // the CMS has five. Saves that fail together would each hold one and wait for another.
        await killTransaction(req);
        // No entry has these names, now or later.
        await req.payload.jobs
          .queue({
            task: JOB,
            queue: IMAGE_QUEUE,
            input: { image: Number(doc.id), files },
            waitUntil: new Date(Date.now() + FAILED_FILES_WAIT_MS),
          })
          .catch((error: unknown) =>
            req.payload.logger.error({ err: error, msg: "CMS images: these files stay there" }),
          );
        throw publicError(req, operation === "update" ? notReplaced : notSaved);
      }
    };

  const strict =
    (storage: Plugin): Plugin =>
    async (incoming) => {
      const own = incoming.collections?.find((c) => c.slug === "media")?.hooks?.afterChange ?? [];
      const result = await storage(incoming);
      return {
        ...result,
        collections: result.collections?.map((collection) => {
          if (collection.slug !== "media") return collection;
          const { hooks } = collection;
          return {
            ...collection,
            hooks: {
              ...hooks,
              beforeOperation: [begin, ...(hooks?.beforeOperation ?? [])],
              beforeChange: [setNames, ...(hooks?.beforeChange ?? [])],
              beforeDelete: [...(hooks?.beforeDelete ?? []), beforeDelete],
              // Before the shop is told, and before the plugin's own delete, which finds nothing left.
              afterDelete: [afterDelete, ...(hooks?.afterDelete ?? [])],
              afterChange: hooks?.afterChange?.map((hook) =>
                own.includes(hook) ? hook : save(hook),
              ),
            },
          };
        }),
      };
    };

  return { strict, task, dailyCheck };
}
