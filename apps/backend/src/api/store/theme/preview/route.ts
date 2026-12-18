import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { THEME_DRAFT_KEY, type ThemeDraft } from "../../../../lib/theme-history";
import {
  PREVIEW_TOKEN_HEADER,
  PreviewKeyMissingError,
  verifyPreviewToken,
} from "../../../../lib/theme-preview";
import { mayPreview } from "../../../../lib/theme-preview-access";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";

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
  let payload: ReturnType<typeof verifyPreviewToken>;
  try {
    payload = verifyPreviewToken(req.get(PREVIEW_TOKEN_HEADER));
  } catch (err) {
    if (err instanceof PreviewKeyMissingError) {
      res.status(503).json({ type: "unavailable", message: "Theme preview is not set up" });
      return;
    }
    throw err;
  }
  if (!payload || !(await mayPreview(req.scope, payload.u))) {
    res.status(401).json({ type: "unauthorized", message: "Preview expired or not valid" });
    return;
  }
  const draft = await req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<ThemeDraft>(THEME_DRAFT_KEY);
  res.json({ theme: draft?.value ?? null, expires_at: new Date(payload.exp).toISOString() });
}
