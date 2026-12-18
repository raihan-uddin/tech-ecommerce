import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../lib/audit/actor";
import {
  checkTheme,
  orThemeBusy,
  staffEmail,
  THEME_DRAFT_KEY,
  type ThemeDraft,
} from "../../../../lib/theme-history";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";
import { runThemeDraftSave } from "../../../../workflows/settings/theme-history";

const readDraft = (req: MedusaRequest) =>
  req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<ThemeDraft>(THEME_DRAFT_KEY);

/** GET /admin/theme/draft (`theme.view`, issue 354) → {draft}: the saved, unpublished theme or null. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ draft: await readDraft(req) });
}

/**
 * POST /admin/theme/draft {value} (`theme.edit`): saves the draft. The live shop does not change;
 * the value is checked like a publish (curated options, this shop's palettes). Audited. Saving and
 * discarding take the theme lock like a publish; `409` when another one runs for over 10 s.
 */
export async function POST(req: MedusaRequest<{ value?: unknown }>, res: MedusaResponse) {
  const check = await checkTheme(req.body?.value);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const actor = auditActor(req);
  const draft: ThemeDraft = {
    value: check.value,
    updated_by: actor.user_id,
    updated_by_email: await staffEmail(req.scope, actor.user_id),
    updated_at: new Date().toISOString(),
  };
  if (!(await orThemeBusy(res, runThemeDraftSave(req.scope, { draft, actor })))) return;
  res.json({ draft });
}

/** DELETE /admin/theme/draft (`theme.edit`): discards the draft. Audited when there was one. */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  if (await readDraft(req)) {
    const done = await orThemeBusy(
      res,
      runThemeDraftSave(req.scope, { draft: null, actor: auditActor(req) }),
    );
    if (!done) return;
  }
  res.json({ draft: null });
}
