import { createHmac, timingSafeEqual } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";
import { sendBrevoEmail, type BrevoConfig } from "./email/brevo";
import { storeInfo } from "./email/order-emails";
import { renderLoginAddedNotice, renderLoginRemovedNotice } from "./email/templates";
import { credentialsTime, isRevoked } from "./session-revocation";
import { failureOf } from "./db-failure";

/**
 * Connecting Google needs the current password (issue 1557). A stolen session alone could
 * otherwise link the thief's Google login and keep access after the owner changes the password.
 *
 * The customer enters the password first (`POST /store/customers/me/google/connect-grant`); the
 * answer is a short grant, signed with the backend's secret and bound to that customer, which the
 * storefront keeps in its httpOnly pending cookie across the trip to Google and sends with the
 * connect. It works for `GRANT_SECONDS`, and not after the customer's sign-in details changed or
 * every device was signed out; Google's one-time code makes each connect single-use.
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
    JSON.stringify({
      c: customerId,
      iat: Math.floor(now / 1000),
      exp: Math.floor(now / 1000) + GRANT_SECONDS,
    }),
  ).toString("base64url");
  return `${body}.${sign(body, secretOf(scope))}`;
}

type Pg = {
  raw(sql: string, bindings: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
};

/** When the customer's sign-in details last changed (ms), read fresh; null when never. */
async function lastChange(pg: Pg, customerId: string): Promise<number | null> {
  const { rows } = await pg.raw(
    `select p.provider_metadata as meta
       from auth_identity a join provider_identity p on p.auth_identity_id = a.id
      where a.app_metadata->>'customer_id' = ? and a.deleted_at is null and p.deleted_at is null`,
    [customerId],
  );
  if (!rows.length) return Infinity; // erased: no login left
  const times = rows
    .map((r) => credentialsTime(r.meta as Record<string, unknown>))
    .filter((t) => t !== null);
  return times.length ? Math.max(...times) : null;
}

/** Whether `grant` was made for this customer, has not expired, and nothing changed since. */
export async function checkConnectGrant(
  scope: MedusaContainer,
  customerId: string,
  grant: unknown,
  now = Date.now(),
  pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg,
): Promise<boolean> {
  if (typeof grant !== "string") return false;
  const [body, sig, extra] = grant.split(".");
  if (!body || !sig || extra !== undefined) return false;
  const expected = Buffer.from(sign(body, secretOf(scope)));
  const actual = Buffer.from(sig);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
  let iat: unknown;
  try {
    const v = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      c?: unknown;
      iat?: unknown;
      exp?: unknown;
    };
    if (v.c !== customerId || typeof v.exp !== "number" || v.exp <= Math.floor(now / 1000)) {
      return false;
    }
    iat = v.iat;
  } catch {
    return false;
  }
  return !isRevoked(iat, await lastChange(pg, customerId));
}

/** Tells the account's email that Google sign-in was connected; never fails the connect. */
export const notifyLoginAdded = (scope: MedusaContainer, customerId: string) =>
  loginNotice(scope, customerId, renderLoginAddedNotice, "customer-login-added");

/** Tells the account's email that a password reset removed Google sign-in; never fails it. */
export const notifyLoginRemoved = (scope: MedusaContainer, customerId: string) =>
  loginNotice(scope, customerId, renderLoginRemovedNotice, "customer-login-removed");

async function loginNotice(
  scope: MedusaContainer,
  customerId: string,
  render: typeof renderLoginAddedNotice,
  tag: string,
) {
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
      ...render(locale, { store }),
      tags: [tag],
    });
  } catch (err) {
    logger.warn(`${tag} notice failed: ${failureOf(err)}`);
  }
}
