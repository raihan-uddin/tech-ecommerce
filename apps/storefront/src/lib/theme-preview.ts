import "server-only";
import { cookies, draftMode } from "next/headers";
import { cache } from "react";
import { getPublishedTheme } from "./data/settings.ts";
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

/**
 * Exchanges the start link's token (60 seconds) for a session token (30 minutes) with
 * `POST /store/theme/preview/session`, or null when the link is malformed, expired, forged or
 * revoked, or the backend is unreachable. The session token goes only into the HttpOnly cookie.
 */
export async function exchangePreviewLink(
  linkToken: unknown,
): Promise<{ token: string; expires_at: string } | null> {
  if (!isPreviewTokenShape(linkToken)) return null;
  try {
    const res = await medusa().client.fetch<{ token: string; expires_at: string }>(
      "/store/theme/preview/session",
      { method: "POST", headers: { [PREVIEW_TOKEN_HEADER]: linkToken }, cache: "no-store" },
    );
    return res && isPreviewTokenShape(res.token) && typeof res.expires_at === "string" ? res : null;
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
  // Draft mode without our cookie is another preview (a CMS draft, issue 580): the live theme,
  // and no theme bar.
  if (!token) return { active: false };
  const draft = await fetchPreviewDraft(token);
  return { active: true, theme: draft?.theme ?? null };
});

/**
 * The theme this request shows: the admin's draft while previewing, else the published one
 * (`getPublishedTheme`, its own `theme` cache tag, issue 1454).
 */
export async function currentTheme(): Promise<SiteTheme> {
  const preview = await themePreview();
  if (preview.active && preview.theme) return siteTheme(preview.theme);
  return siteTheme(await getPublishedTheme());
}

/**
 * The preview session token as a header for backend calls whose answer depends on the draft
 * (issue 1423: the Package Builder's Store API while a draft switches it on), or {} outside a
 * preview. The backend checks the token again on every call.
 */
export async function previewTokenHeaders(): Promise<Record<string, string>> {
  const enabled = await (async () => (await draftMode()).isEnabled)().catch(() => false);
  if (!enabled) return {};
  const token = (await cookies()).get(PREVIEW_COOKIE)?.value;
  return isPreviewTokenShape(token) ? { [PREVIEW_TOKEN_HEADER]: token } : {};
}

/** The feature switches this request shows (the draft's while previewing), e.g. `wishlist`. */
export async function themeFlags(): Promise<SiteTheme["flags"]> {
  return (await currentTheme()).flags;
}
