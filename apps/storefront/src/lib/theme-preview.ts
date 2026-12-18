import "server-only";
import { cookies, draftMode } from "next/headers";
import { cache } from "react";
import { medusa } from "./medusa.ts";
import { isPreviewTokenShape, PREVIEW_COOKIE, PREVIEW_TOKEN_HEADER } from "./theme-preview-core.ts";
import { siteTheme, type SiteTheme } from "./theme.ts";

// Admin-only theme preview (issue 358); the rules are in theme-preview-core.ts.

/** What the backend answers for a valid token: the saved draft (null when none) and the expiry. */
export type PreviewDraft = { theme: unknown; expires_at: string };

/**
 * The draft for `token` from `GET /store/theme/preview`, or null when the token is malformed,
 * expired, revoked, or the backend is unreachable. Never cached: a plain request, no tags.
 */
export async function fetchPreviewDraft(token: unknown): Promise<PreviewDraft | null> {
  if (!isPreviewTokenShape(token)) return null;
  try {
    const res = await medusa().client.fetch<PreviewDraft>("/store/theme/preview", {
      method: "GET",
      headers: { [PREVIEW_TOKEN_HEADER]: token },
      cache: "no-store",
    });
    return res && typeof res.expires_at === "string" ? res : null;
  } catch {
    return null;
  }
}

export type PreviewState =
  | { active: false }
  /** `theme` null = the link expired or no draft is saved: the page shows the live look. */
  | { active: true; theme: unknown };

/**
 * Whether this request is an admin's theme preview, and its draft. Only in draft mode (the static
 * build and every customer request: no, without reading cookies, so cached pages stay cached).
 * Once per request.
 */
export const themePreview = cache(async (): Promise<PreviewState> => {
  // Outside a request (build-time helpers) draftMode() throws: never a preview.
  const enabled = await (async () => (await draftMode()).isEnabled)().catch(() => false);
  if (!enabled) return { active: false };
  const token = (await cookies()).get(PREVIEW_COOKIE)?.value;
  const draft = await fetchPreviewDraft(token);
  return { active: true, theme: draft?.theme ?? null };
});

/**
 * The theme this request shows: the admin's draft while previewing, else the published one
 * (`storefront.theme` from the Store API). Use instead of `siteTheme(storefront?.theme)`.
 */
export async function currentTheme(published: unknown): Promise<SiteTheme> {
  const preview = await themePreview();
  return siteTheme(preview.active && preview.theme ? preview.theme : published);
}
