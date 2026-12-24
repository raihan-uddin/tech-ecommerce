import type { MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import type ShopSettingsModuleService from "../../modules/shop-settings/service";
import { validateSetting } from "../settings/schemas";

/** Staff sign-in rules (issue 288): the shop setting `staff_login`, Owner only. */
export type StaffLoginSettings = {
  lock_network_failures: number;
  lock_account_failures: number;
  lock_minutes: number;
  idle_minutes: number;
  absolute_hours: number;
  password_min_length: number;
  password_history: number;
};

/** The time the sign-in rules run on. Tests replace `now` to move it; nothing else does. */
export const staffClock = { now: () => Date.now() };

/**
 * The saved rules; the defaults when nothing is saved or the saved value no longer fits the
 * schema, so a bad row can never switch a limit off.
 */
export async function staffLoginSettings(scope: MedusaContainer): Promise<StaffLoginSettings> {
  const saved = await scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting("staff_login");
  const read = validateSetting("staff_login", saved ?? {});
  const rules = read.ok ? read : validateSetting("staff_login", {});
  if (!rules.ok) throw new Error(`staff_login defaults: ${rules.error}`);
  return rules.value as StaffLoginSettings;
}

/**
 * Runs `settle` when the route answers with JSON, before the answer leaves; what it returns is
 * sent. Core's error handler answers with JSON too, so refusals pass through it as well.
 */
export function beforeAnswer(res: MedusaResponse, settle: (body: unknown) => Promise<unknown>) {
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    settle(body).then(json, () => {
      res.status(500);
      json({ type: "unknown_error", message: "An unknown error occurred." });
    });
    return res;
  }) as typeof res.json;
}
