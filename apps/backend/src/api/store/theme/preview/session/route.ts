import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  PREVIEW_TOKEN_HEADER,
  PreviewKeyMissingError,
  previewKey,
  signPreviewToken,
  verifyPreviewToken,
} from "../../../../../lib/theme-preview";
import { mayPreview } from "../../../../../lib/theme-preview-access";

/**
 * POST /store/theme/preview/session (issue 358), header `x-theme-preview-token` = the start
 * link's token (60 seconds, link key) → `{token, expires_at}`: a SESSION token (30 minutes,
 * session key) for the storefront's HttpOnly cookie. The storefront's start route calls it the
 * moment the link is opened, so a link copied from a log or history is dead within a minute.
 * 401 for a missing, forged, expired or session token, or when the staff member may no longer
 * preview; 503 without COOKIE_SECRET. Storefront only (Caddy closes it on api.<domain>).
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.set("Cache-Control", "private, no-store");
  res.set("X-Robots-Tag", "noindex, nofollow");
  let session: ReturnType<typeof signPreviewToken> | null = null;
  try {
    const link = verifyPreviewToken(
      req.get(PREVIEW_TOKEN_HEADER),
      Date.now(),
      previewKey(process.env, "link"),
    );
    if (link && (await mayPreview(req.scope, link.u))) session = signPreviewToken(link.u);
  } catch (err) {
    if (err instanceof PreviewKeyMissingError) {
      res.status(503).json({ type: "unavailable", message: "Theme preview is not set up" });
      return;
    }
    throw err;
  }
  if (!session) {
    res.status(401).json({ type: "unauthorized", message: "Preview link expired or not valid" });
    return;
  }
  res.json(session);
}
