import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../lib/audit/actor";
import { recordAudit } from "../../../../lib/audit/record";
import { THEME_DRAFT_KEY, type ThemeDraft } from "../../../../lib/theme-history";
import {
  PREVIEW_LINK_TTL_MS,
  PreviewKeyMissingError,
  previewKey,
  previewStartUrl,
  signPreviewToken,
} from "../../../../lib/theme-preview";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";

/**
 * POST /admin/theme/preview (`theme.view` or `theme.edit`, issue 358) → `{url, expires_at}`: a
 * link that opens the shop with the saved draft applied, for this staff member's browser only.
 * The link works for 60 seconds (`expires_at`); opening it starts a 30-minute preview session in
 * that browser (lib/theme-preview.ts). 400 when no draft is saved; 503 when the installation has no COOKIE_SECRET or
 * STOREFRONT_URL. Audited as `settings.theme.preview` before the link is handed out (fail-closed).
 * The token itself is never stored or logged.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const actor = auditActor(req);
  const draft = await req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<ThemeDraft>(THEME_DRAFT_KEY);
  if (!draft) {
    res.status(400).json({
      type: "invalid_data",
      message: "Save a draft first: the preview shows the saved draft",
    });
    return;
  }
  let key: Buffer;
  try {
    key = previewKey(process.env, "link");
  } catch (err) {
    if (!(err instanceof PreviewKeyMissingError)) throw err;
    res
      .status(503)
      .json({ type: "unavailable", message: "Theme preview is not set up (COOKIE_SECRET)" });
    return;
  }
  if (!actor.user_id) {
    res.status(401).json({ type: "unauthorized", message: "Sign in first" });
    return;
  }
  // The link's own token: 60 seconds, its own key. Opening it starts the 30-minute session.
  const { token, expires_at } = signPreviewToken(
    actor.user_id,
    Date.now(),
    PREVIEW_LINK_TTL_MS,
    key,
  );
  const url = previewStartUrl(process.env.STOREFRONT_URL, token);
  if (!url) {
    res
      .status(503)
      .json({ type: "unavailable", message: "Theme preview is not set up (STOREFRONT_URL)" });
    return;
  }
  await recordAudit(req.scope, {
    actor,
    action: "settings.theme.preview",
    entity_type: "shop_setting",
    entity_id: "theme",
    after: { draft_updated_at: draft.updated_at, expires_at },
  });
  res.set("Cache-Control", "no-store");
  res.json({ url, expires_at });
}
