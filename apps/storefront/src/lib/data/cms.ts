import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { mapCatalogue } from "../cms/map.ts";
import { knownGuidesOf, postTranslated } from "../cms/present.ts";
import type { CmsCatalogue } from "../cms/types.ts";
import type { LocaleCode } from "../cms/types.ts";
import { cmsEnabled } from "../../payload/enabled.ts";
import { setKnownGuides } from "../known-slugs.ts";
import { tags } from "./tags.ts";

// Published guides for the shop (issue 519). Payload is imported only after the CMS
// switch is on, and the Local API is not allowed to skip access checks. A failure
// returns null: the blog 404s and the footer link stays hidden, and the rest of the
// shop keeps rendering.

const CATALOGUE_LIMIT = 500;

async function readCatalogue(): Promise<CmsCatalogue | null> {
  try {
    const { getPayload } = await import("payload");
    const { default: config } = await import("@payload-config");
    const payload = await getPayload({ config });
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
  } catch (err) {
    // Thrown, not returned: unstable_cache never stores an error, so a short Payload or
    // database outage is not kept as "no guides" (404s, no sitemap entries) for 10 minutes.
    console.error("CMS catalogue read failed", err);
    throw err;
  }
}

const readCached = unstable_cache(readCatalogue, ["cms-catalogue"], {
  tags: [tags.cmsPosts],
  revalidate: 600,
});

export const guideCatalogue = cache(async (): Promise<CmsCatalogue | null> => {
  if (!cmsEnabled()) return null;
  // A failed read is null for this request only; the next request tries again (and the proxy
  // keeps the last known guides).
  const catalogue = await readCached().catch(() => null);
  if (catalogue) setKnownGuides(knownGuidesOf(catalogue));
  return catalogue;
});

/** True when this language has a published article. The footer link uses it. */
export async function hasPublishedGuides(locale: LocaleCode): Promise<boolean> {
  const catalogue = await guideCatalogue();
  if (!catalogue) return false;
  return catalogue.posts.some((post) => postTranslated(post, locale));
}
