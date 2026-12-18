import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { previewDraft } from "../../../../lib/theme-preview-access";

/**
 * GET /store/theme/preview (issue 358), header `x-theme-preview-token` = a SESSION token (from
 * `POST /store/theme/preview/session`; a start-link token is refused): the saved theme draft for
 * the storefront's admin-only preview → `{theme, expires_at}`; `theme` is null when no draft is
 * saved. 401 for a missing, forged or expired token or when its staff member may no longer
 * preview; 503 when the installation has no COOKIE_SECRET. Never cached, never indexed. Called by
 * the storefront over the Docker network only (Caddy closes it on api.<domain>).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.set("Cache-Control", "private, no-store");
  res.set("X-Robots-Tag", "noindex, nofollow");
  const draft = await previewDraft(req);
  if (!draft.ok) {
    if (draft.reason === "unavailable") {
      res.status(503).json({ type: "unavailable", message: "Theme preview is not set up" });
    } else {
      res.status(401).json({ type: "unauthorized", message: "Preview expired or not valid" });
    }
    return;
  }
  res.json({ theme: draft.theme, expires_at: new Date(draft.exp).toISOString() });
}
