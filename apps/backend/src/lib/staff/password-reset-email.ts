import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { sendBrevoEmail, type BrevoConfig } from "../email/brevo";
import { storeInfo } from "../email/order-emails";
import { countUnsentEmail } from "../email/outbox";
import { renderStaffPasswordReset } from "../email/templates";
import {
  dispatchTextChannels,
  emailOverrideNeeded,
  loadNotifications,
  resolveEmail,
  textChannelActive,
} from "../notifications/gate";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import { accountOff } from "../../modules/staff-rbac/service";
import { adminAppUrl } from "./invite-email";
import { loginUserOf } from "./login-lockout";

/** Core's reset token lasts 15 minutes (generate-reset-password-token workflow). */
export const STAFF_RESET_TTL_MINUTES = 15;

export type PasswordResetEvent = { entity_id?: unknown; actor_type?: unknown; token?: unknown };

/**
 * Email a staff member the admin's reset link (`auth.password_reset` for `user`). Core answers
 * the request the same way whether or not the account exists; this sends only to an existing,
 * switched-on staff account, and only for the login that signs it in. Straight to Brevo: the token is never stored elsewhere or logged.
 * A saved template can replace the wording. Email switched off sends nothing. The token itself
 * is created by core before this runs. SMS and push are logged only (no provider, no staff phone).
 */
export async function sendStaffPasswordReset(
  container: MedusaContainer,
  data: PasswordResetEvent,
  env: NodeJS.ProcessEnv = process.env,
): Promise<"sent" | "skipped" | "no_connector" | "no_url"> {
  if (data.actor_type !== "user") return "skipped";
  if (typeof data.entity_id !== "string" || typeof data.token !== "string") return "skipped";
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const user = await loginUserOf(container, data.entity_id);
  if (!user) return "skipped";
  const [security] = await container
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .listStaffSecurities({ user_id: user.id });
  if (accountOff(security)) return "skipped";

  const saved = await loadNotifications(container);
  const need = emailOverrideNeeded(saved, "staff_password_reset", "en");
  const url = adminAppUrl(env, "/reset-password", data.token);
  const textOn =
    textChannelActive(saved, "staff_password_reset", "sms", "en") ||
    textChannelActive(saved, "staff_password_reset", "push", "en");
  const sides = async (storeName: string) => {
    if (!url || !textOn) return;
    await dispatchTextChannels(
      container,
      "staff_password_reset",
      "en",
      {
        reset_url: url,
        store_name: storeName,
        ttl_minutes: String(STAFF_RESET_TTL_MINUTES),
      },
      null,
    );
  };

  if (need === "skip") {
    if (textOn && url) await sides((await storeInfo(container, "en")).name);
    return "skipped";
  }

  const connector = await container
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig("email");
  if (!connector) {
    logger.warn("staff password reset: the email connector is not configured; no link sent");
    await countUnsentEmail(container, "staff-password-reset");
    if (textOn && url) await sides((await storeInfo(container, "en")).name);
    return "no_connector";
  }
  if (!url) {
    logger.error("staff password reset: STOREFRONT_URL is not set; no link sent");
    await countUnsentEmail(container, "staff-password-reset");
    return "no_url";
  }
  const store = await storeInfo(container, "en");
  const builtin = renderStaffPasswordReset({
    store,
    reset_url: url,
    ttl_minutes: STAFF_RESET_TTL_MINUTES,
  });
  const message =
    need === "custom"
      ? resolveEmail(
          saved,
          "staff_password_reset",
          "en",
          {
            reset_url: url,
            store_name: store.name,
            ttl_minutes: String(STAFF_RESET_TTL_MINUTES),
          },
          builtin,
        )
      : builtin;
  if (!message) {
    await sides(store.name);
    return "skipped";
  }
  await sendBrevoEmail(connector.values as unknown as BrevoConfig, {
    to: [{ email: user.email }],
    ...message,
    tags: ["staff-password-reset"],
  }).catch(async (e) => {
    await countUnsentEmail(container, "staff-password-reset");
    throw e;
  });
  await sides(store.name);
  return "sent";
}
