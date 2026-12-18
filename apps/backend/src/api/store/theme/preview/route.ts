import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { can } from "../../../../lib/rbac/guard";
import { THEME_DRAFT_KEY, type ThemeDraft } from "../../../../lib/theme-history";
import {
  PREVIEW_TOKEN_HEADER,
  PreviewKeyMissingError,
  verifyPreviewToken,
} from "../../../../lib/theme-preview";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../../../../modules/staff-rbac";
import type StaffRbacModuleService from "../../../../modules/staff-rbac/service";

/**
 * Whether the staff member a preview token was issued to may still preview: the account exists,
 * is switched on, has a role, and that role has theme.view or theme.edit. Checked on every use, so
 * removing someone's access ends their preview at once (not after the 30 minutes).
 */
async function mayPreview(scope: MedusaRequest["scope"], userId: string): Promise<boolean> {
  const [user] = await scope
    .resolve(Modules.USER)
    .listUsers({ id: userId }, { select: ["id"], take: 1 });
  if (!user) return false;
  const access = await scope.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE).getAccess(userId);
  if (access.disabled || !access.role) return false;
  return can(access, "theme.view") || can(access, "theme.edit");
}

/**
 * GET /store/theme/preview (issue 358), header `x-theme-preview-token`: the saved theme draft for
 * the storefront's admin-only preview → `{theme, expires_at}`; `theme` is null when no draft is
 * saved. 401 for a missing, forged or expired token or when its staff member may no longer
 * preview; 503 when the installation has no COOKIE_SECRET. Never cached anywhere, never indexed.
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
    res.status(401).json({ type: "unauthorized", message: "Preview link expired or not valid" });
    return;
  }
  const draft = await req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<ThemeDraft>(THEME_DRAFT_KEY);
  res.json({ theme: draft?.value ?? null, expires_at: new Date(payload.exp).toISOString() });
}
