import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../lib/audit/actor";
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import {
  checkTheme,
  orThemeBusy,
  readVersions,
  staffEmail,
  THEME_VERSIONS_KEY,
} from "../../../../../lib/theme-history";
import { themeTags } from "../../../../../lib/theme-flags";
import { SHOP_SETTINGS_MODULE } from "../../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../../modules/shop-settings/service";
import { runThemePublish } from "../../../../../workflows/settings/theme-history";

/**
 * POST /admin/theme/rollback/:version (`theme.edit` + `theme.publish`, issue 354): publishes that
 * version's theme again as a new version with the note "Rollback to vN". The old value is checked
 * again first (a palette since removed is refused, never published). A draft is left alone.
 * Audited as `settings.theme.rollback`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const n = Number(req.params.version);
  const raw = await req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting(THEME_VERSIONS_KEY);
  const target = Number.isInteger(n)
    ? readVersions(raw).items.find((v) => v.version === n)
    : undefined;
  if (!target) {
    res.status(404).json({ type: "not_found", message: "Theme version not found" });
    return;
  }
  const check = await checkTheme(target.value);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const actor = auditActor(req);
  const result = await orThemeBusy(
    res,
    runThemePublish(req.scope, {
      value: check.value,
      note: `Rollback to v${n}`,
      actor,
      actorEmail: await staffEmail(req.scope, actor.user_id),
      action: "settings.theme.rollback",
      rollbackOf: n,
      clearDraftIfUpdatedAt: null,
    }),
  );
  if (!result) return;
  // Its own tags (`themeTags`); the whole host is purged.
  void revalidateStorefront(
    themeTags(result.previous, result.value),
    req.scope.resolve(ContainerRegistrationKeys.LOGGER),
  );
  res.json({ value: result.value, version: result.version });
}
