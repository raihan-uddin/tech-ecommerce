import { randomBytes } from "node:crypto";
import { S3, type S3ClientConfig } from "@aws-sdk/client-s3";
import { type PostgresAdapter, sql } from "@payloadcms/db-postgres";
import {
  APIError,
  type CollectionAfterChangeHook,
  type CollectionAfterDeleteHook,
  type CollectionBeforeChangeHook,
  type CollectionBeforeDeleteHook,
  type CollectionBeforeOperationHook,
  type PayloadRequest,
  type Plugin,
} from "payload";
import { bilingual, say, type AdminText } from "../lib/cms/admin-text.ts";

// What an editor is told about an image is true for its files too (issue 2030). Payload's storage
// plugin only logs a failed delete, so the entry went and the file kept its public address; and a
// crop wrote over the old file, so one that failed half-way lost the old image. The plugin still
// uploads. The rest is here:
// - Delete: the entry goes only when its files are gone.
// - Replace or crop: new files get new names; the old ones go last, when the save has worked. One
//   that cannot be deleted then does not undo the save: its name is logged.
// - Two changes to one image wait for each other. Otherwise the second would work with the old
//   names, and the first one's files would stay in the storage without an entry.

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
  sizes?: Record<string, { filename?: string | null } | null | undefined> | null;
};

/** The original and every size, as they are called in the bucket. */
const filesOf = (image: Image | null | undefined): string[] =>
  [image?.filename, ...Object.values(image?.sizes ?? {}).map((size) => size?.filename)]
    .filter((name): name is string => !!name)
    .map((name) => (image?.prefix ? `${image.prefix}/${name}` : name));

/** Until this request's transaction ends, other changes to the image wait. */
async function lockImage(req: PayloadRequest, id: number) {
  const transaction = await req.transactionID;
  const db = req.payload.db as unknown as PostgresAdapter;
  const session = transaction ? db.sessions[transaction] : undefined;
  if (!session) throw new Error("CMS: changing an image needs a transaction");
  await session.db.execute(sql`SELECT id FROM media WHERE id = ${id} FOR UPDATE`);
}

const publicError = (req: PayloadRequest, text: AdminText) =>
  new APIError(say(req, text), 503, undefined, true);

/** `storage`: Payload's storage plugin, with the same bucket and client settings. */
export function imageStorage(storage: Plugin, bucket: string, config: S3ClientConfig): Plugin {
  let client: S3 | undefined;

  /** Tries every file, and returns those that are still there. One already gone counts as deleted. */
  async function remove(req: PayloadRequest, files: string[]): Promise<string[]> {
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
      req.payload.logger.error({
        err: (failed as PromiseRejectedResult).reason,
        msg: `CMS images: not deleted, still in the storage: ${left.join(", ")}`,
      });
    }
    return left;
  }

  async function removeOrFail(req: PayloadRequest, files: string[]) {
    if ((await remove(req, files)).length) throw publicError(req, notDeleted);
  }

  // One image: its files go last (afterDelete), when Payload has checked that nobody else is
  // editing it; an error undoes the rest. Several at once: Payload has checked that already, and
  // keeps what it removed from the database when one image fails, so there the files go first.
  const begin: CollectionBeforeOperationHook = async ({ args, operation, overrideAccess, req }) => {
    const { id } = args as { id?: number | string };
    if (operation === "delete") req.context.imagesInBulk = id === undefined;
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
    const files = filesOf(
      await req.payload.db.findOne<Image & { id: number }>({
        collection: "media",
        where: { id: { equals: id } },
        req,
      }),
    );
    if (req.context.imagesInBulk) await removeOrFail(req, files);
    else req.context.imageFiles = { id, files };
  };
  const afterDelete: CollectionAfterDeleteHook = async ({ id, req }) => {
    const noted = req.context.imageFiles as { id: unknown; files: string[] } | undefined;
    if (noted && noted.id === id) await removeOrFail(req, noted.files);
  };

  // A crop keeps the image's file name, and so would write over the old files.
  const newNames: CollectionBeforeChangeHook = ({ data, operation, originalDoc, req }) => {
    const old: unknown = originalDoc?.filename;
    if (operation !== "update" || !req.file || req.context.skipCloudStorage) return data;
    if (typeof old !== "string" || data.filename !== old) return data;
    const stem = old.replace(/\.[^.]*$/, "");
    const renamed = `${stem.replace(/-v[0-9a-f]{6}$/, "")}-v${randomBytes(3).toString("hex")}`;
    const rename = (name: string) =>
      name.startsWith(stem) ? renamed + name.slice(stem.length) : `${renamed}-${name}`;
    data.filename = rename(old);
    for (const size of Object.values((data as Image).sizes ?? {}))
      if (size?.filename) size.filename = rename(size.filename);
    return data;
  };

  /** The plugin's own step after a save: it uploads. */
  const save =
    (upload: CollectionAfterChangeHook): CollectionAfterChangeHook =>
    async (args) => {
      const { doc, operation, previousDoc, req } = args;
      // The plugin's save inside the save, or no new file.
      if (req.context.skipCloudStorage || !req.file) return upload(args);
      let saved: unknown;
      try {
        // Without the previous document the plugin leaves the old files alone.
        saved = await upload({ ...args, previousDoc: undefined });
      } catch (err) {
        const files = filesOf(doc).join(", ");
        req.payload.logger.error({
          err,
          msg: `CMS images: not saved, may be left in the storage: ${files}`,
        });
        throw publicError(req, operation === "update" ? notReplaced : notSaved);
      }
      if (operation === "update") {
        const current = new Set(filesOf(doc));
        await remove(
          req,
          filesOf(previousDoc).filter((file) => !current.has(file)),
        );
      }
      return saved;
    };

  return async (incoming) => {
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
            beforeChange: [newNames, ...(hooks?.beforeChange ?? [])],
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
}
