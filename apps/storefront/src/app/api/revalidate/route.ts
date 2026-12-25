import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { routing } from "../../../i18n/routing.ts";
import { serverEnv } from "../../../lib/env.ts";
import {
  CMS_TAGS,
  cmsSecret,
  cmsSignalAllowed,
  purgeUrls,
  revalidateBody,
  tagRevalidations,
  verifySignature,
} from "../../../lib/revalidate.ts";
import { siteUrl } from "../../../lib/site.ts";
import { tags as cacheTags } from "../../../lib/data/tags.ts";
import { saveDroppedTagsSoon } from "../../../lib/data/dropped-tags.ts";
import { markCatalogMemoryStale } from "../../../lib/data/catalog-memory.ts";
import { forgetBanglaSite } from "../../../lib/bangla-site-proxy.ts";
import { forgetTopCategories } from "../../../lib/top-categories.ts";

const MAX_BODY_BYTES = 16 * 1024;

export async function POST(request: Request) {
  const env = serverEnv();
  const secret = env.REVALIDATE_SECRET;
  const fromCms = cmsSecret(env);
  if (!secret && !fromCms) {
    return NextResponse.json({ error: "revalidation is not configured" }, { status: 503 });
  }

  // Size check before reading anything: 100 tags fit easily in 16 KB.
  const length = Number(request.headers.get("content-length"));
  if (!Number.isInteger(length) || length <= 0) {
    return NextResponse.json({ error: "Content-Length required" }, { status: 411 });
  }
  if (length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "body too large" }, { status: 413 });
  }

  const body = await request.text();
  const signedWith = (key: string | undefined) =>
    key !== undefined &&
    verifySignature(
      key,
      request.headers.get("x-revalidate-timestamp"),
      body,
      request.headers.get("x-revalidate-signature"),
    );
  const byBackend = signedWith(secret);
  if (!byBackend && !signedWith(fromCms))
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "body is not JSON" }, { status: 400 });
  }
  const parsed = revalidateBody.safeParse(json);
  if (!parsed.success)
    return NextResponse.json({ error: "expected {tags: string[]}" }, { status: 400 });

  const { tags } = parsed.data;
  // The CMS container (issue 586): its own tags only, no paths, and only so often.
  if (!byBackend) {
    if (!tags.every((tag) => CMS_TAGS.includes(tag)))
      return NextResponse.json({ error: "tag not allowed" }, { status: 403 });
    if (!cmsSignalAllowed())
      return NextResponse.json({ error: "too many signals" }, { status: 429 });
  }
  const paths = byBackend ? parsed.data.paths : undefined;
  // expire: 0 = never serve the stale price (ADR 0006: a price change must show within 60 s).
  // "max" = serve stale while refreshing, for the price-free shared catalogue only (#1098).
  for (const { tag, stale } of tagRevalidations(tags)) {
    revalidateTag(tag, stale ? "max" : { expire: 0 });
  }
  saveDroppedTagsSoon();
  // The proxy's top-level category list (product vs listing URLs, issue 1274).
  // And the mega menu's catalogue in memory (issue 1455), reloaded in the background.
  if (tags.includes(cacheTags.listing) || tags.includes(cacheTags.catalog)) {
    forgetTopCategories();
    markCatalogMemoryStale();
  }
  // The proxy's Bangla site switch (issue 1435): a theme publish sends `theme`.
  if (tags.includes(cacheTags.theme) || tags.includes(cacheTags.settings)) forgetBanglaSite();

  return NextResponse.json({
    revalidated: tags,
    purge: purgeUrls(tags, siteUrl(), routing.locales, paths),
  });
}
