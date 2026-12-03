import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import {
  isStrongPassword,
  PASSWORD_MAX,
  PASSWORD_MIN,
  PHONE_TAKEN,
  PHONEPASS,
} from "../modules/auth-phonepass/policy";
import { normalizeBdMobile } from "./bd-mobile";

/**
 * Customer phone + password login (#213): body schemas, the identifier lookup and the
 * middlewares around Medusa's /auth/customer/phonepass routes. Wired in src/api/middlewares.ts.
 */

const password = z
  .string()
  .refine(isStrongPassword, `Use at least ${PASSWORD_MIN} characters including a number.`);

export const RegisterBody = z.object({
  phone: z.string().max(40),
  password,
  // Accepted for the storefront contract; the customer record (POST /store/customers) keeps it.
  email: z.string().email().max(254).optional(),
});
export type RegisterBody = z.infer<typeof RegisterBody>;

export const LoginBody = z.object({
  identifier: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(PASSWORD_MAX),
});

export const ResetBody = z.object({
  identifier: z.string().trim().min(1).max(254),
  // Language of the email and of the storefront link (/bn/...); English when left out.
  locale: z.enum(["en", "bn"]).optional(),
});
export type ResetBody = z.infer<typeof ResetBody>;

export const UpdateBody = z.object({ token: z.string().min(1).max(4096), password });

/** Phone or email as one rate-limit key: "01XXXXXXXXX" or the lower-cased email. */
export function identifierKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  return normalizeBdMobile(raw) ?? (raw.trim().toLowerCase() || null);
}

export type PhonepassAccount = { phone: string; customerId: string | null };

/**
 * Finds the phonepass login for a phone number or an email. An email is matched through the
 * customer account (`customer.email`, unique per account) and accepted only when that
 * customer's number is this customer's own phonepass login.
 */
export async function findAccount(
  scope: MedusaContainer,
  identifier: string,
): Promise<PhonepassAccount | null> {
  const auth = scope.resolve(Modules.AUTH);
  const byPhone = async (phone: string) => {
    const [pi] = await auth.listProviderIdentities(
      { provider: PHONEPASS, entity_id: phone },
      { select: ["auth_identity_id"] },
    );
    if (!pi?.auth_identity_id) return null;
    const ai = await auth.retrieveAuthIdentity(pi.auth_identity_id, { select: ["app_metadata"] });
    const customerId = ai.app_metadata?.customer_id;
    return { phone, customerId: typeof customerId === "string" ? customerId : null };
  };

  const phone = normalizeBdMobile(identifier);
  if (phone) return byPhone(phone);

  const email = identifier.trim().toLowerCase();
  if (!email.includes("@")) return null;
  const [customer] = await scope
    .resolve(Modules.CUSTOMER)
    .listCustomers({ email, has_account: true }, { select: ["id", "phone"], take: 1 });
  const customerPhone = customer?.phone ? normalizeBdMobile(customer.phone) : null;
  if (!customerPhone) return null;
  const account = await byPhone(customerPhone);
  return account?.customerId === customer!.id ? account : null;
}

/**
 * Login: the provider only knows phone numbers, so an email is swapped for the account's
 * number here. Unknown identifiers become "" and fail in the provider like a wrong password.
 */
export async function resolveLoginIdentifier(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.validatedBody as z.infer<typeof LoginBody>;
  const account = await findAccount(req.scope, body.identifier);
  req.body = { identifier: account?.phone ?? "", password: body.password };
  next();
}

/**
 * Password update with the token in the body (storefront contract). Core's validateToken
 * reads it from the Authorization header, checks it and deletes it (single use), then core's
 * update route calls the provider's update().
 */
export function tokenFromBody(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  const body = req.validatedBody as z.infer<typeof UpdateBody>;
  req.headers.authorization = `Bearer ${body.token}`;
  req.body = { password: body.password };
  next();
}

/** The phonepass number ("01XXXXXXXXX") of an auth identity, or undefined for other logins. */
export async function phonepassLogin(
  scope: MedusaContainer,
  authIdentityId: string,
): Promise<string | undefined> {
  const ai = await scope
    .resolve(Modules.AUTH)
    .retrieveAuthIdentity(authIdentityId, { relations: ["provider_identities"] });
  return ai.provider_identities?.find((p) => p.provider === PHONEPASS)?.entity_id;
}

/** True when a customer account other than `self` has this number (any login type). */
export async function customerHasPhone(
  scope: MedusaContainer,
  phone: string,
  self: string | undefined,
) {
  const customers = await scope
    .resolve(Modules.CUSTOMER)
    // `phone` is a real customer column but missing from FilterableCustomerProps.
    .listCustomers({ phone, has_account: true } as { has_account: boolean }, { select: ["id"] });
  return customers.some((c) => c.id !== self);
}

/** True when another account (phonepass login or a customer account) has this number. */
async function phoneTaken(scope: MedusaContainer, phone: string, self: string | undefined) {
  const account = await findAccount(scope, phone);
  if (account && account.customerId !== self) return true;
  return customerHasPhone(scope, phone, self);
}

const phoneTakenAnswer = (res: MedusaResponse) =>
  res.status(409).json({
    type: "conflict",
    code: PHONE_TAKEN,
    message: "This mobile number is already registered.",
  });

/**
 * POST /store/customers and /store/customers/me: one account per mobile number. A phonepass
 * customer's phone is their login, so it is set from the login and cannot be changed here
 * (staff change it). Other accounts (emailpass) may add a number that no account has yet.
 * Numbers are stored normalised ("01XXXXXXXXX").
 */
export async function customerPhoneGuard(
  request: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const req = request as AuthenticatedMedusaRequest; // authenticate() runs first
  const body = (req.body ?? {}) as { phone?: unknown };
  const creating = !req.auth_context.actor_id;
  const given =
    body.phone === undefined || body.phone === null || body.phone === ""
      ? undefined
      : typeof body.phone === "string"
        ? normalizeBdMobile(body.phone)
        : null;
  if (given === null) {
    res
      .status(400)
      .json({ type: "invalid_data", message: "Enter a valid Bangladesh mobile number." });
    return;
  }

  const login = await phonepassLogin(req.scope, req.auth_context.auth_identity_id);

  let phone = given;
  if (login) {
    // Another number, or clearing it (null / ""), is refused: the number is the login.
    if ((given && given !== login) || ("phone" in body && given === undefined)) {
      res.status(400).json({
        type: "invalid_data",
        message: "The mobile number is your login. Ask the shop to change it.",
      });
      return;
    }
    if (creating) {
      // A customer (of another login type, or added by staff) may already have this number.
      if (await customerHasPhone(req.scope, login, undefined)) {
        phoneTakenAnswer(res);
        return;
      }
      phone = login;
    }
  } else if (
    given &&
    (await phoneTaken(req.scope, given, req.auth_context.actor_id || undefined))
  ) {
    phoneTakenAnswer(res);
    return;
  }
  if (phone) {
    body.phone = phone;
    const validated = req.validatedBody as { phone?: string } | undefined;
    if (validated) validated.phone = phone;
  }
  req.body = body;
  next();
}
