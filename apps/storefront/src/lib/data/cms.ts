import "server-only";
import { cache } from "react";
import { mapCatalogue } from "../cms/map.ts";
import { knownGuidesOf, postTranslated } from "../cms/present.ts";
import type { CmsCatalogue } from "../cms/types.ts";
import type { LocaleCode } from "../cms/types.ts";
import { setKnownGuides } from "../known-slugs.ts";
import { cmsReader } from "./cms-read.ts";
import { tags } from "./tags.ts";

// Published guides for the shop (issue 519). Payload is imported only after the CMS
// switch is on, and the Local API is not allowed to skip access checks. A failure
// gives the last good answer (cms-read.ts), or null: the blog 404s and the footer link stays
// hidden, and the rest of the shop keeps rendering.

const CATALOGUE_LIMIT = 500;

const readCatalogue = cmsReader<CmsCatalogue>(tags.cmsPosts, async (payload) => {
  const [posts, authors] = await Promise.all([
    payload.find({
      collection: "posts",
      depth: 2,
      draft: false,
      overrideAccess: false,
      locale: "all",
      limit: CATALOGUE_LIMIT,
      pagination: false,
      sort: "-contentUpdatedAt",
    }),
    payload.find({
      collection: "authors",
      depth: 1,
      overrideAccess: false,
      locale: "all",
      limit: 200,
      pagination: false,
    }),
  ]);
  return mapCatalogue(posts.docs, authors.docs);
});

export const guideCatalogue = cache(async (): Promise<CmsCatalogue | null> => {
  // Null also when it could never be read: for this request only, the next one tries again.
  const catalogue = await readCatalogue().catch(() => null);
  if (catalogue) setKnownGuides(knownGuidesOf(catalogue));
  return catalogue;
});

/** True when this language has a published article. The footer link uses it. */
export async function hasPublishedGuides(locale: LocaleCode): Promise<boolean> {
  const catalogue = await guideCatalogue();
  if (!catalogue) return false;
  return catalogue.posts.some((post) => postTranslated(post, locale));
}
