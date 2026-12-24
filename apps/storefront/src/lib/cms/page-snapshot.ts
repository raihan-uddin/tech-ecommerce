import type { Payload } from "payload";
import { mapPublishedPages, type MappedPage } from "./page-map.ts";
import { pageStatuses } from "./page-source.ts";

// Published info pages and each slug's status (issue 530). No server-only import, so the CMS
// smoke test can call it with its own Payload. The status lists are ids and slugs only, so a
// draft's text is never cached. overrideAccess is on for those lists alone: anonymous read
// cannot see a draft, and "never published" must stay different from "unpublished" (the
// Markdown file is the fallback until a page is first published). Published text uses the
// normal access check.

export interface CmsPageSnapshot {
  status: Record<string, "unpublished" | "published">;
  pages: MappedPage[];
}

export async function loadPageSnapshot(payload: Payload): Promise<CmsPageSnapshot> {
  const [published, all, history] = await Promise.all([
    payload.find({
      collection: "pages",
      depth: 0,
      draft: false,
      overrideAccess: false,
      locale: "all",
      limit: 100,
      pagination: false,
    }),
    payload.find({
      collection: "pages",
      depth: 0,
      draft: true,
      overrideAccess: true,
      locale: "en",
      limit: 100,
      pagination: false,
      select: { slug: true },
    }),
    // Any published version in the history: the page was live once.
    payload.findVersions({
      collection: "pages",
      depth: 0,
      overrideAccess: true,
      pagination: false,
      where: { "version._status": { equals: "published" } },
      // `version` is named, or Payload reads every version's blocks too: slow, and the shop's role
      // may not read them (infra/postgres/payload-shop.sql).
      select: { parent: true, version: { _status: true } },
    }),
  ]);
  const pages = mapPublishedPages(published.docs);
  const everPublished = new Set(
    history.docs.flatMap((v) => {
      const parent = v.parent as unknown;
      if (typeof parent === "string" || typeof parent === "number") return [parent];
      if (parent && typeof parent === "object" && "id" in parent) {
        return [(parent as { id: string | number }).id];
      }
      return [];
    }),
  );
  const rows = all.docs.flatMap((doc) =>
    typeof doc.slug === "string" && doc.slug ? [{ id: doc.id, slug: doc.slug }] : [],
  );
  return {
    status: pageStatuses(rows, new Set(pages.map((page) => page.slug)), everPublished),
    pages,
  };
}
