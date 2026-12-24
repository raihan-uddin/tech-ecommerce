import "server-only";
import { cookies, draftMode } from "next/headers";
import { cache } from "react";
import { cmsEnabled } from "../../payload/enabled.ts";
import type { ArticleView } from "./article.ts";
import type { MappedPage } from "./page-map.ts";
import { CMS_PREVIEW_COOKIE, readPreview, type PreviewClaims } from "./preview-core.ts";
import { draftArticle, draftPage } from "./preview-draft.ts";
import type { LocaleCode } from "./types.ts";

// A staff member's draft preview (issue 580); the rules are in preview-core.ts. Nothing here is
// cached, and nothing here is called by a public page.

/**
 * This request's preview session, or null: only in draft mode (every visitor and every cached
 * render: no, without reading a cookie) and only with a valid session token. Once per request.
 */
export const cmsPreviewSession = cache(async (): Promise<PreviewClaims | null> => {
  if (!cmsEnabled()) return null;
  // Outside a request draftMode() throws: never a preview.
  const enabled = await (async () => (await draftMode()).isEnabled)().catch(() => false);
  if (!enabled) return null;
  return readPreview(
    (await cookies()).get(CMS_PREVIEW_COOKIE)?.value,
    "session",
    process.env.PAYLOAD_SECRET,
  );
});

async function cms() {
  const { getPayload } = await import("payload");
  const { default: config } = await import("@payload-config");
  return getPayload({ config });
}

export async function previewArticle(id: string, locale: LocaleCode): Promise<ArticleView> {
  return draftArticle(await cms(), id, locale);
}

export async function previewPage(id: string): Promise<MappedPage | null> {
  return draftPage(await cms(), id);
}
