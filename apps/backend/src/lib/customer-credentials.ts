import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { generateJwtTokenForAuthIdentity } from "@medusajs/medusa/api/auth/utils/generate-jwt-token";
import { isStrongPassword, PASSWORD_MAX, PASSWORD_MIN, PHONEPASS } from "../modules/auth-phonepass/policy";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";
import type { AuditActor } from "./audit/record";
import { recordAuditWithRetry } from "./audit/record";
import { linkLocale } from "./bangla-site";
import { sendBrevoEmail, type BrevoConfig } from "./email/brevo";
import { storeInfo } from "./email/order-emails";
import { renderEmailChangeConfirm, renderEmailChangeNotice } from "./email/templates";
import { customerLogins } from "./google-customer";

/**
 * Customer password change and email change (issue 789).
 *
 * - Both require the account's current password (`phonepass` provider identity). Google-only
 *   accounts have no password and get 409 `no_password`.
 * - Password change stamps `password_updated_at` on every provider identity of the customer
 *   (revoking all earlier JWTs across devices) and returns a fresh JWT for the current session.
 * - Email change sends a single-use 30-minute confirmation link to the new address and a notice
 *   to the old address; the confirmation route atomically consumes the `jti` hash under a lock.
 * - Audit rows carry no IP or user agent (docs/privacy-data-map.md) and field names only.
 */

export const EMAIL_CHANGE_TTL_SECONDS = 30 * 60;
const TOKEN_DOMAIN = "email-change:";

const strongPassword = z
  .string()
  .refine(isStrongPassword, `Use at least ${PASSWORD_MIN} characters including a number.`);

export const ChangePasswordBody = z
  .object({
    current_password: z.string().min(1).max(PASSWORD_MAX),
    new_password: strongPassword,
  })
  .strict();
export type ChangePasswordBody = z.infer<typeof ChangePasswordBody>;

export const ChangeEmailBody = z
  .object({
    current_password: z.string().min(1).max(PASSWORD_MAX),
    new_email: z.string().trim().email().max(254),
    locale: z.enum(["en", "bn"]).optional(),
  })
  .strict();
export type ChangeEmailBody = z.infer<typeof ChangeEmailBody>;

export const ConfirmEmailBody = z
  .object({
    token: z.string().min(1).max(4096),
  })
  .strict();
export type ConfirmEmailBody = z.infer<typeof ConfirmEmailBody>;

export type CredentialsErrorCode =
  | "no_password"
  | "wrong_password"
  | "same_email"
  | "email_in_use"
  | "invalid_token"
  | "email_unavailable";

export class CustomerCredentialsError extends Error {
  constructor(
    readonly code: CredentialsErrorCode,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Audit actor for customer self-service credential changes: explicitly no IP or user agent. */
export const PRIVACY_CUSTOMER_ACTOR: AuditActor = {
  user_id: null,
  role: "customer",
  ip: null,
  user_agent: null,
};

export type EmailChangePayload = {
  purpose: "email_change";
  customer_id: string;
  old_email: string | null;
  new_email: string;
  locale: "en" | "bn";
  jti: string;
  exp: number;
};

export function hashJti(jti: string): string {
  return createHash("sha256").update(jti).digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

export function signEmailChangeToken(
  payload: EmailChangePayload,
  secret: string | Buffer,
): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(`${TOKEN_DOMAIN}${body}`).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyEmailChangeToken(
  token: string,
  secret: string | Buffer,
  nowMs = Date.now(),
): EmailChangePayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts as [string, string];
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret).update(`${TOKEN_DOMAIN}${body}`).digest();
  const actual = Buffer.from(sig, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    if (
      parsed.purpose !== "email_change" ||
      typeof parsed.customer_id !== "string" ||
      !parsed.customer_id ||
      (parsed.old_email !== null && typeof parsed.old_email !== "string") ||
      typeof parsed.new_email !== "string" ||
      !parsed.new_email ||
      (parsed.locale !== "en" && parsed.locale !== "bn") ||
      typeof parsed.jti !== "string" ||
      !parsed.jti ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= Math.floor(nowMs / 1000)
    ) {
      return null;
    }
    return parsed as EmailChangePayload;
  } catch {
    return null;
  }
}

async function findPhonepassLogin(scope: MedusaContainer, customerId: string) {
  const logins = await customerLogins(scope, customerId);
  const entry = logins.find((l) => l.provider === PHONEPASS);
  if (!entry) return null;
  const auth = scope.resolve(Modules.AUTH);
  const ai = await auth.retrieveAuthIdentity(entry.auth_identity_id, {
    relations: ["provider_identities"],
  });
  const pi = ai.provider_identities?.find((p) => p.provider === PHONEPASS);
  if (!pi) return null;
  return { logins, authIdentity: ai, providerIdentity: pi };
}

async function verifyCurrentPassword(
  scope: MedusaContainer,
  phone: string,
  currentPassword: string,
) {
  const res = await scope.resolve(Modules.AUTH).authenticate(PHONEPASS, {
    url: "/store/customers/me/password",
    headers: {},
    query: {},
    body: { identifier: phone, password: currentPassword },
    protocol: "https",
  });
  if (!res.success) {
    throw new CustomerCredentialsError("wrong_password", 401, "Current password is incorrect.");
  }
}

export async function changeCustomerPassword(
  scope: MedusaContainer,
  authContext: { actor_id: string; auth_identity_id: string },
  body: ChangePasswordBody,
): Promise<{ token: string }> {
  const customerId = authContext.actor_id;
  const found = await findPhonepassLogin(scope, customerId);
  if (!found) {
    throw new CustomerCredentialsError(
      "no_password",
      409,
      "This account signs in with Google and has no password.",
    );
  }
  await verifyCurrentPassword(scope, found.providerIdentity.entity_id, body.current_password);

  const auth = scope.resolve(Modules.AUTH);
  const updated = await auth.updateProvider(PHONEPASS, {
    entity_id: found.providerIdentity.entity_id,
    password: body.new_password,
  });
  if (!updated.success || !updated.authIdentity) {
    throw new CustomerCredentialsError("wrong_password", 400, "Could not update password.");
  }

  // Stamp password_updated_at on any other provider identities of this customer (e.g. Google)
  // so sessions minted via other login methods are revoked too.
  const updatedAt =
    updated.authIdentity.provider_identities?.find((p) => p.provider === PHONEPASS)
      ?.provider_metadata?.password_updated_at ?? new Date().toISOString();
  const otherAuthIds = [
    ...new Set(
      found.logins
        .filter((l) => l.auth_identity_id !== found.authIdentity.id)
        .map((l) => l.auth_identity_id),
    ),
  ];
  for (const id of otherAuthIds) {
    const other = await auth.retrieveAuthIdentity(id, { relations: ["provider_identities"] });
    for (const pi of other.provider_identities ?? []) {
      await auth.updateProviderIdentities({
        id: pi.id,
        provider_metadata: { ...(pi.provider_metadata ?? {}), password_updated_at: updatedAt },
      });
    }
  }

  // Issue a fresh JWT for the caller's own session so only *other* sessions are revoked.
  const callerIdentity = await auth.retrieveAuthIdentity(authContext.auth_identity_id, {
    relations: ["provider_identities"],
  });
  const callerProvider = callerIdentity.provider_identities?.[0]?.provider ?? PHONEPASS;
  const { http } = scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
  const token = await generateJwtTokenForAuthIdentity(
    {
      authIdentity: callerIdentity,
      actorType: "customer",
      authProvider: callerProvider,
      container: scope,
    },
    { secret: http.jwtSecret!, expiresIn: http.jwtExpiresIn, options: http.jwtOptions },
  );

  await recordAuditWithRetry(scope, {
    actor: PRIVACY_CUSTOMER_ACTOR,
    action: "customer.password_changed",
    entity_type: "customer",
    entity_id: customerId,
    after: { fields: ["password"] },
  });

  return { token };
}

export async function requestCustomerEmailChange(
  scope: MedusaContainer,
  customerId: string,
  body: ChangeEmailBody,
): Promise<{ ok: true }> {
  const found = await findPhonepassLogin(scope, customerId);
  if (!found) {
    throw new CustomerCredentialsError(
      "no_password",
      409,
      "This account signs in with Google and has no password.",
    );
  }
  await verifyCurrentPassword(scope, found.providerIdentity.entity_id, body.current_password);

  const customers = scope.resolve(Modules.CUSTOMER);
  const customer = await customers.retrieveCustomer(customerId, {
    select: ["id", "email", "first_name", "last_name"],
  });
  const oldEmail = customer.email ? customer.email.trim().toLowerCase() : null;
  const newEmail = body.new_email.trim().toLowerCase();
  if (oldEmail === newEmail) {
    throw new CustomerCredentialsError(
      "same_email",
      400,
      "Enter a different email address from your current one.",
    );
  }

  const [existing] = await customers.listCustomers(
    { email: newEmail, has_account: true },
    { select: ["id"], take: 1 },
  );
  if (existing && existing.id !== customerId) {
    throw new CustomerCredentialsError(
      "email_in_use",
      409,
      "This email address is already used by another account.",
    );
  }

  if (!process.env.STOREFRONT_URL && process.env.NODE_ENV === "production") {
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error("customer email-change: STOREFRONT_URL is not set; no link sent");
    throw new CustomerCredentialsError(
      "email_unavailable",
      503,
      "Email confirmation is temporarily unavailable.",
    );
  }

  const emailConfig = await scope
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig("email");
  if (!emailConfig) {
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn("customer email-change: email connector is not configured");
    throw new CustomerCredentialsError(
      "email_unavailable",
      503,
      "Email confirmation is temporarily unavailable.",
    );
  }

  const locale = body.locale === "bn" ? "bn" : "en";
  const jti = randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + EMAIL_CHANGE_TTL_SECONDS * 1000);
  const { http } = scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;

  await scope.resolve(Modules.AUTH).updateProviderIdentities({
    id: found.providerIdentity.id,
    provider_metadata: {
      ...(found.providerIdentity.provider_metadata ?? {}),
      email_change_jti_hash: hashJti(jti),
      email_change_expires_at: expiresAt.toISOString(),
    },
  });

  const token = signEmailChangeToken(
    {
      purpose: "email_change",
      customer_id: customerId,
      old_email: oldEmail,
      new_email: newEmail,
      locale,
      jti,
      exp: Math.floor(expiresAt.getTime() / 1000),
    },
    String(http.jwtSecret),
  );

  const store = await storeInfo(scope, locale);
  const path = (await linkLocale(scope, locale)) === "bn" ? "/bn" : "";
  const url = new URL(`${store.url}${path}/account/confirm-email`);
  url.searchParams.set("token", token);

  const brevo = emailConfig.values as unknown as BrevoConfig;
  await sendBrevoEmail(brevo, {
    to: [{ email: newEmail }],
    ...renderEmailChangeConfirm(locale, {
      store,
      confirm_url: url.toString(),
      ttl_minutes: EMAIL_CHANGE_TTL_SECONDS / 60,
    }),
    tags: ["customer-email-change-confirm"],
  });

  if (oldEmail) {
    try {
      await sendBrevoEmail(brevo, {
        to: [{ email: oldEmail }],
        ...renderEmailChangeNotice(locale, { store, stage: "requested" }),
        tags: ["customer-email-change-notice"],
      });
    } catch (err) {
      scope
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`customer email-change notice failed: ${(err as Error).message}`);
    }
  }

  await recordAuditWithRetry(scope, {
    actor: PRIVACY_CUSTOMER_ACTOR,
    action: "customer.email_change_requested",
    entity_type: "customer",
    entity_id: customerId,
    after: { fields: ["email"] },
  });

  return { ok: true };
}

export async function confirmCustomerEmailChange(
  scope: MedusaContainer,
  token: string,
): Promise<{ ok: true }> {
  const { http } = scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
  const payload = verifyEmailChangeToken(token, String(http.jwtSecret));
  if (!payload) {
    throw new CustomerCredentialsError(
      "invalid_token",
      400,
      "This confirmation link is invalid or has expired.",
    );
  }

  const { customer_id: customerId, old_email: oldEmail, new_email: newEmail, locale, jti } = payload;

  await scope.resolve(Modules.LOCKING).execute(`email-change:${customerId}`, async () => {
    const found = await findPhonepassLogin(scope, customerId);
    const meta = found?.providerIdentity.provider_metadata;
    const storedHash =
      typeof meta?.email_change_jti_hash === "string" ? meta.email_change_jti_hash : null;
    const expiresAt =
      typeof meta?.email_change_expires_at === "string"
        ? Date.parse(meta.email_change_expires_at)
        : 0;
    if (
      !found ||
      !storedHash ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= Date.now() ||
      !safeEqualHex(storedHash, hashJti(jti))
    ) {
      throw new CustomerCredentialsError(
        "invalid_token",
        400,
        "This confirmation link is invalid or has expired.",
      );
    }

    const customers = scope.resolve(Modules.CUSTOMER);
    const customer = await customers.retrieveCustomer(customerId, { select: ["id", "email"] });
    const currentEmail = customer.email ? customer.email.trim().toLowerCase() : null;
    if (currentEmail !== oldEmail) {
      throw new CustomerCredentialsError(
        "invalid_token",
        400,
        "This confirmation link is invalid or has expired.",
      );
    }

    const [existing] = await customers.listCustomers(
      { email: newEmail, has_account: true },
      { select: ["id"], take: 1 },
    );
    if (existing && existing.id !== customerId) {
      throw new CustomerCredentialsError(
        "email_in_use",
        409,
        "This email address is already used by another account.",
      );
    }

    await scope.resolve(Modules.AUTH).updateProviderIdentities({
      id: found.providerIdentity.id,
      provider_metadata: {
        ...(meta ?? {}),
        email_change_jti_hash: null,
        email_change_expires_at: null,
      },
    });
    await customers.updateCustomers(customerId, { email: newEmail });

    await recordAuditWithRetry(scope, {
      actor: PRIVACY_CUSTOMER_ACTOR,
      action: "customer.email_changed",
      entity_type: "customer",
      entity_id: customerId,
      after: { fields: ["email"] },
    });
  });

  if (oldEmail) {
    try {
      const emailConfig = await scope
        .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
        .getConfig("email");
      if (emailConfig) {
        const store = await storeInfo(scope, locale);
        await sendBrevoEmail(emailConfig.values as unknown as BrevoConfig, {
          to: [{ email: oldEmail }],
          ...renderEmailChangeNotice(locale, { store, stage: "completed" }),
          tags: ["customer-email-change-done"],
        });
      }
    } catch (err) {
      scope
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`customer email-change completion notice failed: ${(err as Error).message}`);
    }
  }

  return { ok: true };
}
