import { createHmac, timingSafeEqual } from "node:crypto";

// Draft preview of a CMS article or page on the shop (issue 580): the rules shared by the CMS's
// link, the start/exit routes, the proxy and the preview page. No Next.js server APIs here.
//
// How it works: the CMS's Preview button opens /cms/api/<collection>/<id>/preview-link on the
// admin host. That checks the signed-in staff member, signs a link token (60 seconds, this one
// document) and sends the browser to the shop's /api/cms-preview?token=…. The shop checks the
// token, switches on Next.js draft mode (rendered per request, never from or into a cache) and
// keeps a session token (30 minutes, the same one document) in an HttpOnly cookie, then goes to
// /cms-preview/<collection>/<id>. That page shows the draft only in draft mode and only with a
// valid session token for that very document, while the staff member it was made for may still see
// drafts (a switched-off account's links and open previews stop at once). Visitors have neither cookie: the page is a 404 for
// them, and the public pages (/guides/…, /privacy) never read a draft.

/** Our cookie: the signed session token. */
export const CMS_PREVIEW_COOKIE = "tn_cms_preview";
export const CMS_PREVIEW_START = "/api/cms-preview";
export const CMS_PREVIEW_EXIT = "/api/cms-preview/exit";
/** The first path segment of the preview page (after the locale). */
export const CMS_PREVIEW_SEGMENT = "cms-preview";

/** The link from the CMS is used at once; the session lasts one sitting. */
export const LINK_SECONDS = 60;
export const SESSION_SECONDS = 30 * 60;

export const PREVIEW_COLLECTIONS = ["posts", "pages"] as const;
export type PreviewCollection = (typeof PREVIEW_COLLECTIONS)[number];

export interface PreviewClaims {
  /** A link token cannot be used as a session cookie, or the other way round. */
  use: "link" | "session";
  collection: PreviewCollection;
  id: string;
  locale: "en" | "bn";
  /** The CMS account the link was made for. Each use checks that it may still see drafts. */
  by: string;
  /** Unix seconds. */
  exp: number;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function isPreviewCollection(value: unknown): value is PreviewCollection {
  return (PREVIEW_COLLECTIONS as readonly unknown[]).includes(value);
}

/**
 * A key for this one purpose, derived from the CMS secret (the shop and the CMS container share
 * it), so a preview token is good for nothing else and nothing else is good as a preview token.
 * Null when the secret is missing or short: no token is signed or accepted.
 */
function key(secret: string | undefined): Buffer | null {
  if (!secret || secret.length < 32) return null;
  return createHmac("sha256", secret).update("cms-preview:v1").digest();
}

const mac = (k: Buffer, payload: string) => createHmac("sha256", k).update(payload).digest();

/** base64url(claims) "." base64url(HMAC-SHA256), or null without a usable secret. */
export function signPreview(claims: PreviewClaims, secret: string | undefined): string | null {
  const k = key(secret);
  if (!k) return null;
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${payload}.${mac(k, payload).toString("base64url")}`;
}

/** The claims of a token that is ours, of this use, well-formed and not expired; else null. */
export function readPreview(
  token: unknown,
  use: PreviewClaims["use"],
  secret: string | undefined,
  now = Date.now(),
): PreviewClaims | null {
  const k = key(secret);
  if (!k || typeof token !== "string" || token.length > 512) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const given = Buffer.from(signature, "base64url");
  const expected = mac(k, payload);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let claims: Partial<PreviewClaims>;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as typeof claims;
  } catch {
    return null;
  }
  if (
    !claims ||
    claims.use !== use ||
    !isPreviewCollection(claims.collection) ||
    typeof claims.id !== "string" ||
    !ID.test(claims.id) ||
    (claims.locale !== "en" && claims.locale !== "bn") ||
    typeof claims.by !== "string" ||
    !ID.test(claims.by) ||
    typeof claims.exp !== "number" ||
    claims.exp * 1000 <= now
  ) {
    return null;
  }
  return {
    use,
    collection: claims.collection,
    id: claims.id,
    locale: claims.locale,
    by: claims.by,
    exp: claims.exp,
  };
}

/** The preview page of one document: /cms-preview/posts/12, /bn/cms-preview/pages/3. */
export function previewPath(target: Pick<PreviewClaims, "collection" | "id" | "locale">): string {
  return `${target.locale === "bn" ? "/bn" : ""}/${CMS_PREVIEW_SEGMENT}/${target.collection}/${target.id}`;
}

/** A preview route or page: its answer is never shared or indexed, with or without a cookie. */
export function isCmsPreviewPath(pathname: string): boolean {
  return /^\/(?:api\/cms-preview(?:\/|$)|(?:[a-z]{2}\/)?cms-preview(?:\/|$))/.test(pathname);
}

/** Whether this session token opens that document. */
export function opensDocument(
  session: PreviewClaims | null,
  collection: string,
  id: string,
): session is PreviewClaims {
  return !!session && session.collection === collection && session.id === id;
}
