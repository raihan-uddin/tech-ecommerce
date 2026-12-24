import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionBeforeOperationHook,
  GlobalAfterChangeHook,
} from "payload";
import { authorPath, guidePath } from "../lib/cms/paths.ts";
import { tags } from "../lib/data/tags.ts";
import { sign } from "../lib/revalidate.ts";

// Drop the guides cache after a save (issue 519). `revalidateTag` helps when the CMS
// and the shop are the same process. The shop container is not on the CMS Docker
// network, so production refresh is the 10-minute ISR unless STOREFRONT_INTERNAL_URL
// and REVALIDATE_SECRET are both set. A failed ping never fails the save.

const HOOK_TIMEOUT_MS = 1500;

async function dropCmsCache(paths: string[]): Promise<void> {
  try {
    const { revalidateTag } = await import("next/cache");
    revalidateTag(tags.cmsPosts, { expire: 0 });
  } catch {
    // Collection tests load this file outside a Next server.
  }
  const base = process.env.STOREFRONT_INTERNAL_URL;
  const secret = process.env.REVALIDATE_SECRET;
  if (!base || !secret || secret.length < 32) return;
  const body = JSON.stringify({ tags: [tags.cmsPosts], paths: ["/guides", ...paths] });
  const timestamp = String(Math.floor(Date.now() / 1000));
  try {
    await fetch(new URL("/api/revalidate", base), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-revalidate-timestamp": timestamp,
        "x-revalidate-signature": sign(secret, timestamp, body),
      },
      body,
      signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
    });
  } catch {
    // The shop may be unreachable. The page revalidate is the safety net.
  }
}

/**
 * The saved article's or author's own page (old and new slug), so an edit, a correction or an
 * unpublish is purged at the edge in every language, not only the /guides hub.
 */
export function changedPaths(collection: string, doc: unknown, previousDoc?: unknown): string[] {
  const path = collection === "posts" ? guidePath : collection === "authors" ? authorPath : null;
  if (!path) return [];
  const slugOf = (d: unknown) =>
    d && typeof d === "object" && "slug" in d && typeof d.slug === "string" && d.slug
      ? d.slug
      : null;
  const slugs = new Set([slugOf(doc), slugOf(previousDoc)].filter((s): s is string => !!s));
  return [...slugs].map(path);
}

function schedule(context: unknown, paths: string[]): void {
  if (
    context &&
    typeof context === "object" &&
    "disableRevalidate" in context &&
    context.disableRevalidate
  ) {
    return;
  }
  void dropCmsCache(paths);
}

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

export const revalidateContent: CollectionAfterChangeHook = ({
  context,
  collection,
  doc,
  previousDoc,
}) => {
  if (onlyDraft(context, doc)) return;
  schedule(context, changedPaths(collection.slug, doc, previousDoc));
};

export const revalidateContentDelete: CollectionAfterDeleteHook = ({
  context,
  collection,
  doc,
}) => {
  schedule(context, changedPaths(collection.slug, doc));
};

function pagePaths(doc: unknown, previousDoc?: unknown): string[] {
  const slugOf = (d: unknown) =>
    d && typeof d === "object" && "slug" in d && typeof d.slug === "string" && d.slug
      ? d.slug
      : null;
  return [...new Set([slugOf(doc), slugOf(previousDoc)].filter((s): s is string => !!s))].map(
    (slug) => `/${slug}`,
  );
}

/** Info pages (issue 530). Same rules as the guides cache: in-process tag, then a signed ping. */
async function dropPageCache(paths: string[]): Promise<void> {
  try {
    const { revalidateTag } = await import("next/cache");
    revalidateTag(tags.cmsPages, { expire: 0 });
  } catch {
    // Collection tests load this file outside a Next server.
  }
  const base = process.env.STOREFRONT_INTERNAL_URL;
  const secret = process.env.REVALIDATE_SECRET;
  if (!base || !secret || secret.length < 32) return;
  const body = JSON.stringify({ tags: [tags.cmsPages], paths });
  const timestamp = String(Math.floor(Date.now() / 1000));
  try {
    await fetch(new URL("/api/revalidate", base), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-revalidate-timestamp": timestamp,
        "x-revalidate-signature": sign(secret, timestamp, body),
      },
      body,
      signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
    });
  } catch {
    // The shop may be unreachable. The 10-minute revalidate is the safety net.
  }
}

const statusOf = (d: unknown) =>
  d && typeof d === "object" && "_status" in d ? (d as { _status?: unknown })._status : undefined;

/**
 * True when a save changes what visitors see: a publish (the new state is published) or an
 * unpublish (the old one was). A draft save or autosave changes nothing public (review M1).
 */
export function changesPublicState(doc: unknown, previousDoc?: unknown): boolean {
  return statusOf(doc) === "published" || statusOf(previousDoc) === "published";
}

export const revalidatePages: CollectionAfterChangeHook = ({ context, doc, previousDoc }) => {
  if (
    context &&
    typeof context === "object" &&
    "disableRevalidate" in context &&
    context.disableRevalidate
  ) {
    return;
  }
  if (onlyDraft(context, doc)) return;
  void dropPageCache(pagePaths(doc, previousDoc));
};

export const revalidatePagesDelete: CollectionAfterDeleteHook = ({ context, doc }) => {
  if (
    context &&
    typeof context === "object" &&
    "disableRevalidate" in context &&
    context.disableRevalidate
  ) {
    return;
  }
  void dropPageCache(pagePaths(doc));
};

/** The menu is on every page (issue 533). Same ping rules as the info pages. */
async function dropMenuCache(): Promise<void> {
  try {
    const { revalidateTag } = await import("next/cache");
    revalidateTag(tags.cmsMenus, { expire: 0 });
  } catch {
    // Global tests load this file outside a Next server.
  }
  const base = process.env.STOREFRONT_INTERNAL_URL;
  const secret = process.env.REVALIDATE_SECRET;
  if (!base || !secret || secret.length < 32) return;
  const body = JSON.stringify({ tags: [tags.cmsMenus], paths: ["/"] });
  const timestamp = String(Math.floor(Date.now() / 1000));
  try {
    await fetch(new URL("/api/revalidate", base), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-revalidate-timestamp": timestamp,
        "x-revalidate-signature": sign(secret, timestamp, body),
      },
      body,
      signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
    });
  } catch {
    // The shop may be unreachable. The 10-minute revalidate is the safety net.
  }
}

export const revalidateMenus: GlobalAfterChangeHook = ({ context, doc, previousDoc }) => {
  if (
    context &&
    typeof context === "object" &&
    "disableRevalidate" in context &&
    context.disableRevalidate
  ) {
    return;
  }
  // Publish or unpublish only: a draft save or autosave changes nothing on the shop (review M1).
  if (!changesPublicState(doc, previousDoc)) return;
  void dropMenuCache();
};
