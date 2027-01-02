import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { auditActor } from "../../../../lib/audit/actor";
import { revalidateStorefront } from "../../../../lib/settings/revalidate";
import {
  checkTheme,
  orThemeBusy,
  readNote,
  staffEmail,
  THEME_DRAFT_KEY,
  type ThemeDraft,
} from "../../../../lib/theme-history";
import { themeTags } from "../../../../lib/theme-flags";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";
import { runThemePublish } from "../../../../workflows/settings/theme-history";

/**
 * POST /admin/theme/publish {note, value?} (`theme.edit` + `theme.publish`, issue 354): makes
 * `value`, or the saved draft when no value is sent, the live theme. The whole value is replaced,
 * a version is added with the note, the draft is cleared (only if it is still the one
 * published: `draft_updated_at`, else it is kept), the storefront is revalidated and the
 * change is audited (`settings.theme.publish`). `draft_kept` says whether a draft is still saved
 * afterwards. `409` when another publish holds the theme lock for over 10 s (issue 1420).
 */
export async function POST(
  req: MedusaRequest<{ value?: unknown; note?: unknown; draft_updated_at?: unknown }>,
  res: MedusaResponse,
) {
  const note = readNote(req.body?.note, true);
  if (!note.ok) {
    res.status(400).json({ type: "invalid_data", message: note.error });
    return;
  }
  let raw = req.body?.value;
  // The draft is cleared only if it is still the one the screen showed (or the one published).
  let draftAt = typeof req.body?.draft_updated_at === "string" ? req.body.draft_updated_at : null;
  if (raw === undefined) {
    const draft = await req.scope
      .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
      .getSetting<ThemeDraft>(THEME_DRAFT_KEY);
    if (!draft) {
      res.status(400).json({ type: "invalid_data", message: "There is no draft to publish" });
      return;
    }
    raw = draft.value;
    draftAt = draft.updated_at;
  }
  const check = await checkTheme(raw);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const actor = auditActor(req);
  const result = await orThemeBusy(
    res,
    runThemePublish(req.scope, {
      value: check.value,
      note: note.note,
      actor,
      actorEmail: await staffEmail(req.scope, actor.user_id),
      action: "settings.theme.publish",
      rollbackOf: null,
      clearDraftIfUpdatedAt: draftAt,
    }),
  );
  if (!result) return;
  // Its own tags (`themeTags`); the whole host is purged.
  void revalidateStorefront(
    themeTags(result.previous, result.value),
    req.scope.resolve(ContainerRegistrationKeys.LOGGER),
  );
  res.json({
    value: result.value,
    version: result.version,
    draft_cleared: result.draftCleared,
    draft_kept: result.draftKept,
  });
}
