import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { sendBrevoEmail, type BrevoConfig } from "../email/brevo";
import { storeInfo } from "../email/order-emails";
import { countUnsentEmail } from "../email/outbox";
import { renderStaffInvite } from "../email/templates";
import {
  dispatchTextChannels,
  emailOverrideNeeded,
  loadNotifications,
  resolveEmail,
  textChannelActive,
} from "../notifications/gate";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { STAFF_INVITE_MODULE } from "../../modules/staff-invite";
import type StaffInviteModuleService from "../../modules/staff-invite/service";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";

/**
 * A page of the admin app: the admin host (`admin.<shop domain>`, the Caddy and Cloudflare
 * Access layout) under `/app`, with `?token=` when there is one. Locally (a localhost shop) the backend serves the
 * admin itself. Null without a shop address.
 */
export function adminAppUrl(env: NodeJS.ProcessEnv, path: string, token?: string): string | null {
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
  if (token) url.searchParams.set("token", token);
  return url.href;
}

/** Where an invite is accepted: the path "Copy link" under Roles & staff → Waiting invites uses. */
export const adminInviteUrl = (env: NodeJS.ProcessEnv, token: string) =>
  adminAppUrl(env, "/invite", token);

/** The deadline shown in the invite, Dhaka time, the same words as the built-in email. */
function inviteDeadline(expiresAt: Date): string {
  return expiresAt.toLocaleString("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Email a staff invite's accept link (invite.created / invite.resent). Goes straight to Brevo:
 * the token is never stored elsewhere or logged. No email connector → a warning, and staff
 * use "Copy link" under Roles & staff → Waiting invites; it counts as an email not sent. A saved template can replace the wording.
 * Email switched off sends nothing; SMS and push are logged only (no provider).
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

  const saved = await loadNotifications(container);
  const need = emailOverrideNeeded(saved, "staff_invite", "en");
  const url = adminInviteUrl(env, invite.token);
  const textOn =
    textChannelActive(saved, "staff_invite", "sms", "en") ||
    textChannelActive(saved, "staff_invite", "push", "en");

  const sides = async (role: string, storeName: string) => {
    if (!url || !textOn) return;
    await dispatchTextChannels(
      container,
      "staff_invite",
      "en",
      {
        invite_url: url,
        role,
        store_name: storeName,
        expires_at: inviteDeadline(new Date(invite.expires_at)),
      },
      null,
    );
  };

  if (need === "skip") {
    if (textOn && url) {
      const role = await inviteRole(container, inviteId);
      const store = await storeInfo(container, "en");
      await sides(role ?? "", store.name);
    }
    return "skipped";
  }

  const email = await container
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig("email");
  if (!email) {
    logger.warn("staff invite: the email connector is not configured; use Copy link");
    await countUnsentEmail(container, "staff-invite");
    if (textOn && url) {
      const role = await inviteRole(container, inviteId);
      const store = await storeInfo(container, "en");
      await sides(role ?? "", store.name);
    }
    return "no_connector";
  }
  if (!url) {
    logger.error("staff invite: STOREFRONT_URL is not set; no link sent");
    await countUnsentEmail(container, "staff-invite");
    return "no_url";
  }

  const role = await inviteRole(container, inviteId);
  const store = await storeInfo(container, "en");
  const builtin = renderStaffInvite({
    store,
    accept_url: url,
    role,
    expires_at: new Date(invite.expires_at),
  });
  const message =
    need === "custom"
      ? resolveEmail(
          saved,
          "staff_invite",
          "en",
          {
            invite_url: url,
            role: role ?? "",
            store_name: store.name,
            expires_at: inviteDeadline(new Date(invite.expires_at)),
          },
          builtin,
        )
      : builtin;
  if (!message) {
    await sides(role ?? "", store.name);
    return "skipped";
  }
  await sendBrevoEmail(email.values as unknown as BrevoConfig, {
    to: [{ email: invite.email }],
    ...message,
    tags: ["staff-invite"],
  }).catch(async (e) => {
    await countUnsentEmail(container, "staff-invite");
    throw e;
  });
  await sides(role ?? "", store.name);
  return "sent";
}

/** Whether an invite sent now goes out by email. When not, staff copy the link themselves. */
export async function inviteEmailReady(
  container: MedusaContainer,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  try {
    const saved = await loadNotifications(container);
    if (emailOverrideNeeded(saved, "staff_invite", "en") === "skip") return false;
    const email = await container
      .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
      .getConfig("email");
    return !!email && adminAppUrl(env, "/invite") !== null;
  } catch {
    // The saved key cannot be read: nothing goes out.
    return false;
  }
}

async function inviteRole(container: MedusaContainer, inviteId: string): Promise<string | null> {
  const [row] = await container
    .resolve<StaffInviteModuleService>(STAFF_INVITE_MODULE)
    .listStaffInviteRoles({ invite_id: inviteId }, { take: 1 });
  if (!row) return null;
  const [known] = await container
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .listRoles({ key: row.role_key }, { take: 1 });
  const name = (known as { name?: unknown } | undefined)?.name;
  if (typeof name === "string") return name;
  if (name && typeof name === "object" && typeof (name as { en?: unknown }).en === "string") {
    return (name as { en: string }).en;
  }
  return row.role_key;
}
