import { createHmac, timingSafeEqual } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";
import { sendBrevoEmail, type BrevoConfig } from "./email/brevo";
import { storeInfo } from "./email/order-emails";
import { renderLoginAddedNotice } from "./email/templates";

/**
 * Connecting Google needs the current password (issue 1557). A stolen session alone could
 * otherwise link the thief's Google login and keep access after the owner changes the password.
 *
 * The customer enters the password first (`POST /store/customers/me/google/connect-grant`); the
 * answer is a short grant, signed with the backend's secret and bound to that customer, which the
 * storefront keeps in its httpOnly pending cookie across the trip to Google and sends with the
 * connect. It works for `GRANT_SECONDS`; Google's one-time code makes each connect single-use.
 */

export const GRANT_SECONDS = 10 * 60;
const DOMAIN = "google-connect:";

const sign = (body: string, secret: string) =>
  createHmac("sha256", secret).update(`${DOMAIN}${body}`).digest("base64url");

const secretOf = (scope: MedusaContainer) =>
  String(scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig.http.jwtSecret);

export function makeConnectGrant(
  scope: MedusaContainer,
  customerId: string,
  now = Date.now(),
): string {
  const body = Buffer.from(
    JSON.stringify({ c: customerId, exp: Math.floor(now / 1000) + GRANT_SECONDS }),
  ).toString("base64url");
  return `${body}.${sign(body, secretOf(scope))}`;
}

/** Whether `grant` was made for this customer and has not expired. */
export function checkConnectGrant(
  scope: MedusaContainer,
  customerId: string,
  grant: unknown,
  now = Date.now(),
): boolean {
  if (typeof grant !== "string") return false;
  const [body, sig, extra] = grant.split(".");
  if (!body || !sig || extra !== undefined) return false;
  const expected = Buffer.from(sign(body, secretOf(scope)));
  const actual = Buffer.from(sig);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
  try {
    const v = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      c?: unknown;
      exp?: unknown;
    };
    return v.c === customerId && typeof v.exp === "number" && v.exp > Math.floor(now / 1000);
  } catch {
    return false;
  }
}

/** Tells the account's email that Google sign-in was connected; never fails the connect. */
export async function notifyLoginAdded(scope: MedusaContainer, customerId: string) {
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const [customer] = await scope
      .resolve(Modules.CUSTOMER)
      .listCustomers({ id: customerId }, { select: ["email", "metadata"], take: 1 });
    const to = customer?.email?.trim();
    if (!to) return;
    const config = await scope
      .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
      .getConfig("email");
    if (!config) return;
    const locale = customer?.metadata?.locale === "bn" ? "bn" : "en";
    const store = await storeInfo(scope, locale);
    await sendBrevoEmail(config.values as unknown as BrevoConfig, {
      to: [{ email: to }],
      ...renderLoginAddedNotice(locale, { store }),
      tags: ["customer-login-added"],
    });
  } catch (err) {
    logger.warn(`google connect notice failed: ${(err as Error).message}`);
  }
}
