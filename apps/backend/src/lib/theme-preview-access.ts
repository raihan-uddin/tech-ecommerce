import type { MedusaRequest } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../modules/staff-rbac";
import type StaffRbacModuleService from "../modules/staff-rbac/service";
import { can } from "./rbac/guard";
import { THEME_DRAFT_KEY, type ThemeDraft } from "./theme-history";
import { PREVIEW_TOKEN_HEADER, PreviewKeyMissingError, verifyPreviewToken } from "./theme-preview";

/**
 * Whether the staff member a preview token was issued to may still preview (issue 358): the
 * account exists, is switched on, has a role, and that role has theme.view or theme.edit. Checked
 * on every use of a link or session token, so removing someone's access ends their preview at once.
 */
export async function mayPreview(scope: MedusaRequest["scope"], userId: string): Promise<boolean> {
  const [user] = await scope
    .resolve(Modules.USER)
    .listUsers({ id: userId }, { select: ["id"], take: 1 });
  if (!user) return false;
  const access = await scope.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE).getAccess(userId);
  if (access.disabled || !access.role) return false;
  return can(access, "theme.view") || can(access, "theme.edit");
}

export type PreviewDraftResult =
  | { ok: true; theme: unknown; exp: number }
  /** `unavailable`: the installation has no COOKIE_SECRET; `invalid`: no usable session token. */
  | { ok: false; reason: "unavailable" | "invalid" };

/**
 * The saved theme draft for the request's preview SESSION token (`x-theme-preview-token`): the
 * signature, expiry and the staff member's access are checked on every call (issue 358). `theme`
 * is null when no draft is saved.
 */
export async function previewDraft(req: MedusaRequest): Promise<PreviewDraftResult> {
  let payload: ReturnType<typeof verifyPreviewToken>;
  try {
    payload = verifyPreviewToken(req.get(PREVIEW_TOKEN_HEADER));
  } catch (err) {
    if (err instanceof PreviewKeyMissingError) return { ok: false, reason: "unavailable" };
    throw err;
  }
  if (!payload || !(await mayPreview(req.scope, payload.u))) {
    return { ok: false, reason: "invalid" };
  }
  const draft = await req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<ThemeDraft>(THEME_DRAFT_KEY);
  return { ok: true, theme: draft?.value ?? null, exp: payload.exp };
}
