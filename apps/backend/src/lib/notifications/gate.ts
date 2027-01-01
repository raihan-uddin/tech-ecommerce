import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { loadClient } from "../client";

/**
 * Read and apply notification templates (issue 368). The rules live in `@technova/clients` so the
 * admin form uses the same ones. Loaded with require, like the other settings schemas.
 */
const specifier = "@technova/clients/notifications";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const templates = require(specifier) as typeof import("@technova/clients/notifications", {
  with: { "resolution-mode": "import" },
});

export const resolveEmail = templates.resolveEmail;
export const emailOverrideNeeded = templates.emailOverrideNeeded;
export const resolveTextChannel = templates.resolveTextChannel;
export const textChannelActive = templates.textChannelActive;
export const reviewRequestDays = templates.reviewRequestDays;
export const reviewRequestSince = templates.reviewRequestSince;
export const nextReviewRequestSince = templates.nextReviewRequestSince;
export const otherAddresses = templates.otherAddresses;
export const eventLabels: Record<string, { en: string; bn: string } | undefined> =
  templates.EVENT_LABELS;
export const unlinked = templates.unlinked;
export const otherAddressesIn = templates.otherAddressesIn;
type Locale = import("@technova/clients/notifications", {
  with: { "resolution-mode": "import" },
}).Locale;
type NotificationEvent = import("@technova/clients/notifications", {
  with: { "resolution-mode": "import" },
}).NotificationEvent;
export type NotificationsSettings = import("@technova/clients/notifications", {
  with: { "resolution-mode": "import" },
}).NotificationsSettings;
type BuiltinEmail = import("@technova/clients/notifications", {
  with: { "resolution-mode": "import" },
}).BuiltinEmail;

/** The queued email template ids that follow a notification event. Staff "new order" does not. */
const TEMPLATE_EVENTS = {
  "order-placed": "order_placed",
  "order-edited": "order_edited",
  "order-shipped": "order_shipped",
  "order-out-for-delivery": "order_out_for_delivery",
  "order-delivered": "order_delivered",
  "order-delivery-failed": "order_delivery_failed",
  "order-canceled": "order_cancelled",
  "order-ready-for-pickup": "order_ready_for_pickup",
  "back-in-stock": "back_in_stock",
  "price-drop": "price_drop",
  "review-request": "review_request",
} as const;

export function eventForQueuedTemplate(template: string): NotificationEvent | null {
  return TEMPLATE_EVENTS[template as keyof typeof TEMPLATE_EVENTS] ?? null;
}

/** A channel switched off after the email was queued: the provider sends nothing and does not retry. */
export class ChannelOff extends Error {
  constructor(event: string) {
    super(`email ${event} is off`);
    this.name = "ChannelOff";
  }
}

/** The shop's own website: the client's domains and the address this server links to. */
export async function shopHosts(): Promise<string[]> {
  const { domains } = (await loadClient()) as unknown as { domains?: string[] };
  const site = process.env.STOREFRONT_URL;
  return [...(domains ?? []), ...(site && URL.canParse(site) ? [new URL(site).hostname] : [])].map(
    (h) => h.toLowerCase(),
  );
}

/** Shown to staff (বাংলা in src/admin/lib/sdk.ts). */
export const addressRefused = (address: string) =>
  `Nothing was saved: “${address}” is not on the shop's own website. In a message to customers, use only the shop's own web addresses, or a link from the “Variables” line if it has one (its name ends in _url). If you did not mean to write a web address, put a space after the full stop. If a word is stuck to the shop's own address, put a space between them.`;

/** The same for the shop's name and showroom address. */
export const shopTextRefused = (address: string) =>
  `Nothing was saved: “${address}” is not on the shop's own website. The shop's name and showroom address are in every email to customers, so a web address in them can only be the shop's own. If you did not mean to write a web address, put a space after the full stop. If a word is stuck to the shop's own address, put a space between them.`;

function registered(container: MedusaContainer, key: string): boolean {
  const fn = (container as { hasRegistration?: (k: string) => boolean }).hasRegistration;
  return typeof fn === "function" && fn.call(container, key);
}

/** The saved templates, or null when nothing is saved or the value cannot be read. */
export async function loadNotifications(
  container: MedusaContainer,
): Promise<NotificationsSettings | null> {
  if (!registered(container, "shop_settings")) return null;
  try {
    const value = await container
      .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
      .getSetting("notifications");
    if (value == null) return null;
    const parsed = templates.notificationsSettingsSchema.safeParse(value);
    // A value the schema no longer accepts must not stop the built-in emails.
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function emailChannelOff(
  container: MedusaContainer,
  event: NotificationEvent,
): Promise<boolean> {
  return templates.emailOff(await loadNotifications(container), event);
}

/**
 * SMS and push. No provider is wired: an enabled channel is logged and not delivered.
 * A disabled channel does nothing, including no log line.
 */
export async function dispatchSides(
  container: MedusaContainer,
  event: NotificationEvent,
  locale: Locale,
  vars: Record<string, string>,
  phone: string | null,
): Promise<void> {
  const saved = await loadNotifications(container);
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  for (const channel of ["sms", "push"] as const) {
    const text = resolveTextChannel(saved, event, channel, locale, vars);
    if (text == null) continue;
    if (channel === "push") {
      logger.info(`[notifications] push ${event}: no provider, not sent`);
      continue;
    }
    if (!phone) {
      logger.info(`[notifications] sms ${event}: no phone number, not sent`);
      continue;
    }
    const sms =
      registered(container, INTEGRATIONS_MODULE) &&
      (await container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE).getConfig("sms"));
    logger.info(
      sms
        ? `[notifications] sms ${event}: connector has no sender, not sent`
        : `[notifications] sms ${event}: no provider, not sent`,
    );
  }
}

/**
 * SMS and push when a template is on. Does nothing (and does not log) when both are off.
 * A failure is logged by name only, so a side channel cannot stop the email.
 */
export async function dispatchTextChannels(
  container: MedusaContainer,
  event: NotificationEvent,
  locale: Locale,
  vars: Record<string, string>,
  phone: string | null,
): Promise<void> {
  const saved = await loadNotifications(container);
  if (
    !textChannelActive(saved, event, "sms", locale) &&
    !textChannelActive(saved, event, "push", locale)
  ) {
    return;
  }
  try {
    await dispatchSides(container, event, locale, vars, phone);
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[notifications] ${event} side channels skipped: ${(err as Error).name}`);
  }
}

/**
 * The email to send. Returns the built-in message unchanged when no template is saved.
 * Throws ChannelOff when the email channel is switched off.
 */
export async function applyEmailOverride(
  container: MedusaContainer,
  event: NotificationEvent,
  locale: Locale,
  vars: Record<string, string>,
  builtin: BuiltinEmail,
): Promise<BuiltinEmail> {
  const saved = await loadNotifications(container);
  const need = emailOverrideNeeded(saved, event, locale);
  if (need === "skip") throw new ChannelOff(event);
  if (need === "builtin") return builtin;
  return resolveEmail(saved, event, locale, vars, builtin) ?? builtin;
}
