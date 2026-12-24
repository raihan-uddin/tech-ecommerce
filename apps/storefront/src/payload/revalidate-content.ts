import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionBeforeOperationHook,
  GlobalAfterChangeHook,
  Payload,
} from "payload";
import { tags } from "../lib/data/tags.ts";
import { signalShop } from "./shop-signal.ts";

// Refresh the shop after a save that changes what visitors see (issues 519, 586): this process's
// own cache, which is enough when the CMS and the shop are the same server (development), and a
// signal to the shop's container when it is another one (shop-signal.ts).

async function dropOwnCache(tag: string): Promise<void> {
  try {
    const { revalidateTag } = await import("next/cache");
    revalidateTag(tag, { expire: 0 });
  } catch {
    // Collection tests load this file outside a Next server.
  }
}

/** `readUpdatedAt`: the live document's `updatedAt`, read outside the save's transaction. */
function refresh(
  payload: Payload,
  tag: string,
  doc: { updatedAt?: string },
  readUpdatedAt: () => Promise<string | null | undefined>,
): void {
  void dropOwnCache(tag);
  // Or newer: another save may follow within the second.
  void signalShop(
    payload,
    tag,
    async () => Date.parse((await readUpdatedAt()) ?? "") >= Date.parse(doc.updatedAt ?? ""),
  );
}

type Collection = "posts" | "authors" | "media" | "pages";

// No `req` on purpose: with it, the read would be inside the save's transaction.
const liveDocument = async (payload: Payload, collection: Collection, id: number) =>
  payload.findByID({ collection, id, depth: 0, disableErrors: true });

const disabled = (context: unknown) =>
  !!context &&
  typeof context === "object" &&
  "disableRevalidate" in context &&
  !!context.disableRevalidate;

/**
 * Articles and pages `beforeOperation`: remember whether this save is a draft save (autosave, a
 * draft made ready for a scheduled publish), which leaves the live document alone. The hooks
 * below cannot tell from `previousDoc`: it is the newest version, so for an unpublish with a
 * newer draft both states are "draft" although a live document goes away.
 */
export const noteDraftSave: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if (operation === "create" || operation === "update" || operation === "restoreVersion")
    req.context.draftSave = (args as { draft?: boolean }).draft === true;
};

/** A draft save changes nothing on the shop; a publish or an unpublish (also by a job) does. */
const onlyDraft = (context: unknown, doc: unknown) =>
  !!context &&
  typeof context === "object" &&
  "draftSave" in context &&
  context.draftSave === true &&
  statusOf(doc) !== "published";

const changed =
  (tag: string): CollectionAfterChangeHook =>
  ({ context, collection, doc, req }) => {
    if (disabled(context) || onlyDraft(context, doc)) return;
    const slug = collection.slug as Collection;
    refresh(
      req.payload,
      tag,
      doc,
      async () => (await liveDocument(req.payload, slug, doc.id))?.updatedAt,
    );
  };

const deleted =
  (tag: string): CollectionAfterDeleteHook =>
  ({ context, collection, id, req }) => {
    if (disabled(context)) return;
    void dropOwnCache(tag);
    const slug = collection.slug as Collection;
    void signalShop(
      req.payload,
      tag,
      async () => (await liveDocument(req.payload, slug, Number(id))) === null,
    );
  };

export const revalidateContent = changed(tags.cmsPosts);
export const revalidateContentDelete = deleted(tags.cmsPosts);
export const revalidatePages = changed(tags.cmsPages);
export const revalidatePagesDelete = deleted(tags.cmsPages);

const statusOf = (d: unknown) =>
  d && typeof d === "object" && "_status" in d ? (d as { _status?: unknown })._status : undefined;

/**
 * True when a save changes what visitors see: a publish (the new state is published) or an
 * unpublish (the old one was). A draft save or autosave changes nothing public (review M1).
 */
export function changesPublicState(doc: unknown, previousDoc?: unknown): boolean {
  return statusOf(doc) === "published" || statusOf(previousDoc) === "published";
}

/** The menu is on every page (issue 533). Same rules as the info pages. */
export const revalidateMenus: GlobalAfterChangeHook = ({ context, doc, previousDoc, req }) => {
  // Publish or unpublish only: a draft save or autosave changes nothing on the shop (review M1).
  // One over a live menu passes here, but its text never becomes the live one: no signal.
  if (disabled(context) || !changesPublicState(doc, previousDoc)) return;
  refresh(
    req.payload,
    tags.cmsMenus,
    doc,
    async () => (await req.payload.findGlobal({ slug: "menus", depth: 0 })).updatedAt,
  );
};
