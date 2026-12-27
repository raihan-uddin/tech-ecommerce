import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { linkLocale } from "../../../../../lib/bangla-site";
import { sendBrevoEmail, type BrevoConfig } from "../../../../../lib/email/brevo";
import { storeInfo } from "../../../../../lib/email/order-emails";
import { renderPasswordReset } from "../../../../../lib/email/templates";
import {
  dispatchTextChannels,
  emailOverrideNeeded,
  loadNotifications,
  resolveEmail,
  textChannelActive,
} from "../../../../../lib/notifications/gate";
import { findAccount, type ResetBody } from "../../../../../lib/phonepass";
import { PHONEPASS } from "../../../../../modules/auth-phonepass/policy";
import { INTEGRATIONS_MODULE } from "../../../../../modules/integrations";
import type IntegrationsModuleService from "../../../../../modules/integrations/service";

/** A reset link works once, for 30 minutes (#216). */
export const RESET_TTL_SECONDS = 30 * 60;

/**
 * POST /auth/customer/phonepass/reset-password {identifier, locale?} → always 201 (#213, #216).
 *
 * Replaces core's route for this provider (a static route wins) so the link lasts 30 min, not
 * 15, and goes out in the customer's language. The answer is sent before any lookup, so neither
 * the status nor the time tells whether the account exists.
 *
 * Only accounts with an email get a link, unless SMS or push is switched on for this event.
 * For an account without an email the Owner can start a link that adds one (issue 2000,
 * POST /admin/customers/:id/email-recovery). There is no SMS provider: an enabled SMS template is logged and not delivered. No channel switched on means
 * no token is created.
 *
 * The token is core's reset JWT (purpose "reset", jti stored hashed in
 * auth_password_reset_token), so core's validateToken checks it and deletes it on use in
 * POST .../update. The email goes straight to Brevo: the link is never stored (no notification
 * row, no event payload) and never logged.
 */
export const POST = async (req: MedusaRequest<ResetBody>, res: MedusaResponse) => {
  res.sendStatus(201);
  try {
    await sendResetLink(req.scope, req.validatedBody);
  } catch (e) {
    // Already answered; log without the identifier (no PII in logs).
    req.scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`phonepass reset-password failed: ${(e as Error).message}`);
  }
};

async function sendResetLink(scope: MedusaContainer, body: ResetBody) {
  const account = await findAccount(scope, body.identifier);
  if (!account?.customerId) return;
  const customer = await scope.resolve(Modules.CUSTOMER).retrieveCustomer(account.customerId, {
    select: ["email", "first_name", "last_name"],
  });

  const locale = body.locale === "bn" ? "bn" : "en";
  const saved = await loadNotifications(scope);
  const emailNeed = emailOverrideNeeded(saved, "password_reset", locale);
  const emailOn = emailNeed !== "skip";
  const textOn =
    textChannelActive(saved, "password_reset", "sms", locale) ||
    textChannelActive(saved, "password_reset", "push", locale);
  // Every channel off: do not mint a token. A phone-only account still needs email unless
  // SMS or push will try.
  if (!emailOn && !textOn) return;
  if (!customer.email && !textOn) return;

  const email = emailOn
    ? await scope.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE).getConfig("email")
    : null;
  if (emailOn && customer.email && !email && !textOn) {
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn("phonepass reset: the email connector is not configured; no link sent");
    return;
  }

  // Fail closed: a link to the localhost fallback would be useless or point somewhere wrong.
  if (!process.env.STOREFRONT_URL && process.env.NODE_ENV === "production") {
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error("phonepass reset: STOREFRONT_URL is not set; no link sent");
    return;
  }

  const { jti } = await scope.resolve(Modules.AUTH).createPasswordResetToken({
    provider: PHONEPASS,
    entity_id: account.phone,
    ttl_seconds: RESET_TTL_SECONDS,
  });
  const { http } = scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
  const token = generateJwtToken(
    { entity_id: account.phone, provider: PHONEPASS, actor_type: "customer", purpose: "reset" },
    {
      secret: http.jwtSecret,
      expiresIn: `${RESET_TTL_SECONDS}s`,
      jwtOptions: { ...http.jwtOptions, jwtid: jti },
    },
  );

  const store = await storeInfo(scope, locale);
  // No /bn link while the Bangla site is off (issue 1435).
  const path = (await linkLocale(scope, locale)) === "bn" ? "/bn" : "";
  const url = new URL(`${store.url}${path}/account/reset-password`);
  url.searchParams.set("token", token);
  const vars = {
    customer_name: [customer.first_name, customer.last_name].filter(Boolean).join(" "),
    reset_url: url.toString(),
    store_name: store.name,
    ttl_minutes: String(RESET_TTL_SECONDS / 60),
  };

  if (emailOn && customer.email && email) {
    const builtin = renderPasswordReset(locale, {
      store,
      reset_url: url.toString(),
      ttl_minutes: RESET_TTL_SECONDS / 60,
    });
    const message =
      emailNeed === "custom"
        ? (resolveEmail(saved, "password_reset", locale, vars, builtin) ?? builtin)
        : builtin;
    await sendBrevoEmail(email.values as unknown as BrevoConfig, {
      to: [{ email: customer.email }],
      ...message,
      tags: ["customer-password-reset"],
    });
  } else if (emailOn && customer.email && !email) {
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn("phonepass reset: the email connector is not configured; no link sent");
  }

  if (textOn) {
    await dispatchTextChannels(scope, "password_reset", locale, vars, account.phone);
  }
}
