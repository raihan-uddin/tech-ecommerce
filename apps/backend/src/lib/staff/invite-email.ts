import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { sendBrevoEmail, type BrevoConfig } from "../email/brevo";
import { storeInfo } from "../email/order-emails";
import { renderStaffInvite } from "../email/templates";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { STAFF_INVITE_MODULE } from "../../modules/staff-invite";
import type StaffInviteModuleService from "../../modules/staff-invite/service";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";

/**
 * A page of the admin app: the admin host (`admin.<shop domain>`, the Caddy and Cloudflare
 * Access layout) under `/app`, with `?token=`. Locally (a localhost shop) the backend serves the
 * admin itself. Null without a shop address.
 */
export function adminAppUrl(env: NodeJS.ProcessEnv, path: string, token: string): string | null {
  let shop: URL;
  try {
    shop = new URL(env.STOREFRONT_URL ?? "");
  } catch {
    return null;
  }
  const host = shop.hostname.replace(/^www\./, "");
  const local = host === "localhost" || host === "127.0.0.1";
  const base = local
    ? (env.MEDUSA_BACKEND_URL ?? "http://localhost:9000")
    : `https://admin.${host}`;
  const url = new URL(`/app${path}`, base);
  url.searchParams.set("token", token);
  return url.href;
}

/** Where an invite is accepted: the path the admin's own "Copy invite link" uses. */
export const adminInviteUrl = (env: NodeJS.ProcessEnv, token: string) =>
  adminAppUrl(env, "/invite", token);

/**
 * Email a staff invite's accept link (invite.created / invite.resent). Goes straight to Brevo:
 * the token is never stored elsewhere or logged. No email connector → a warning, and staff
 * use "Copy invite link" under Settings → Users.
 */
export async function sendStaffInviteEmail(
  container: MedusaContainer,
  inviteId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<"sent" | "no_connector" | "no_url" | "skipped"> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const invite = await container
    .resolve(Modules.USER)
    .retrieveInvite(inviteId, { select: ["email", "token", "expires_at", "accepted"] });
  if (!invite || invite.accepted || !invite.token) return "skipped";

  const email = await container
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig("email");
  if (!email) {
    logger.warn("staff invite: the email connector is not configured; use Copy invite link");
    return "no_connector";
  }
  const url = adminInviteUrl(env, invite.token);
  if (!url) {
    logger.error("staff invite: STOREFRONT_URL is not set; no link sent");
    return "no_url";
  }

  const [row] = await container
    .resolve<StaffInviteModuleService>(STAFF_INVITE_MODULE)
    .listStaffInviteRoles({ invite_id: inviteId }, { take: 1 });
  let role: string | null = null;
  if (row) {
    const [known] = await container
      .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
      .listRoles({ key: row.role_key }, { take: 1 });
    const name = (known as { name?: unknown } | undefined)?.name;
    role =
      typeof name === "string"
        ? name
        : name && typeof name === "object" && typeof (name as { en?: unknown }).en === "string"
          ? (name as { en: string }).en
          : row.role_key;
  }

  const message = renderStaffInvite({
    store: await storeInfo(container, "en"),
    accept_url: url,
    role,
    expires_at: new Date(invite.expires_at),
  });
  await sendBrevoEmail(email.values as unknown as BrevoConfig, {
    to: [{ email: invite.email }],
    ...message,
    tags: ["staff-invite"],
  });
  return "sent";
}
