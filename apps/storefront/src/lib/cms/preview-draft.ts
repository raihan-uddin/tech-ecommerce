import type { Payload } from "payload";
import { can } from "../../payload/access.ts";
import { articleView, type ArticleView } from "./article.ts";
import { mapCatalogue } from "./map.ts";
import { mapPublishedPages, type MappedPage } from "./page-map.ts";
import type { PreviewCollection } from "./preview-core.ts";
import type { LocaleCode } from "./types.ts";

// The newest saved version of one document for the staff draft preview (issue 580), mapped by
// the public pages' own mappers. No server-only import, so the CMS smoke test can call it with
// its own Payload. Access checks are skipped: the caller (lib/cms/preview.ts) has already checked
// the session token for this very document. Never called by a public page, and never cached.

/**
 * Whether the account a preview was made for may still see drafts: read on every use, so
 * switching it off, deleting it or taking its role away ends its links and open previews.
 */
export async function mayPreview(payload: Payload, by: string): Promise<boolean> {
  const user = await payload
    .findByID({ collection: "users", id: by, depth: 0, overrideAccess: true, disableErrors: true })
    .catch(() => null);
  return can(user, "content.view");
}

async function readDraft(
  payload: Payload,
  collection: PreviewCollection,
  id: string,
): Promise<Record<string, unknown> | null> {
  const doc: unknown = await payload
    .findByID({
      collection,
      id,
      draft: true,
      depth: 2,
      locale: "all",
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null);
  return doc && typeof doc === "object" ? (doc as Record<string, unknown>) : null;
}

/** The draft article as the public article page shows one; `missing` when it cannot be shown yet. */
export async function draftArticle(
  payload: Payload,
  id: string,
  locale: LocaleCode,
): Promise<ArticleView> {
  const doc = await readDraft(payload, "posts", id);
  const slug = typeof doc?.slug === "string" ? doc.slug : "";
  if (!doc || !slug) return { kind: "missing" };
  // The mapper keeps published documents only: this one is shown as it would be once published.
  const catalogue = mapCatalogue(
    [{ ...doc, _status: "published" }],
    doc.author ? [doc.author] : [],
  );
  return articleView(catalogue, slug, locale);
}

/** The draft info page in both languages, or null. */
export async function draftPage(payload: Payload, id: string): Promise<MappedPage | null> {
  const doc = await readDraft(payload, "pages", id);
  return (doc && mapPublishedPages([doc])[0]) ?? null;
}
