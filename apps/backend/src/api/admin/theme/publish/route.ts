import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { auditActor } from "../../../../lib/audit/actor";
import { revalidateStorefront } from "../../../../lib/settings/revalidate";
import {
  checkTheme,
  readNote,
  staffEmail,
  THEME_DRAFT_KEY,
  type ThemeDraft,
} from "../../../../lib/theme-history";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";
import { publishThemeWorkflow } from "../../../../workflows/settings/theme-history";

/**
 * POST /admin/theme/publish {note, value?} (`theme.edit` + `theme.publish`, issue 354): makes
 * `value`, or the saved draft when no value is sent, the live theme. The whole value is replaced,
 * a version is added with the note, the draft is cleared, the storefront is revalidated and the
 * change is audited (`settings.theme.publish`).
 */
export async function POST(
  req: MedusaRequest<{ value?: unknown; note?: unknown }>,
  res: MedusaResponse,
) {
  const note = readNote(req.body?.note, true);
  if (!note.ok) {
    res.status(400).json({ type: "invalid_data", message: note.error });
    return;
  }
  let raw = req.body?.value;
  if (raw === undefined) {
    const draft = await req.scope
      .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
      .getSetting<ThemeDraft>(THEME_DRAFT_KEY);
    if (!draft) {
      res.status(400).json({ type: "invalid_data", message: "There is no draft to publish" });
      return;
    }
    raw = draft.value;
  }
  const check = await checkTheme(raw);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const actor = auditActor(req);
  const { result } = await publishThemeWorkflow(req.scope).run({
    input: {
      value: check.value,
      note: note.note,
      actor,
      actorEmail: await staffEmail(req.scope, actor.user_id),
      action: "settings.theme.publish",
      rollbackOf: null,
      clearDraft: true,
    },
  });
  void revalidateStorefront(["settings"], req.scope.resolve(ContainerRegistrationKeys.LOGGER));
  res.json({ value: result.value, version: result.version });
}
