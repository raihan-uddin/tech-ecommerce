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
import { auditActor } from "./audit/actor";
import { recordAuditWithRetry } from "./audit/record";
import { normalizeBdMobile } from "./bd-mobile";
import { loginPhoneOfCustomer } from "./customer-credentials";
import { joinInBackground } from "./order-join";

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
  // Trimmed, as POST /store/customers stores it: a space around the address is not a mistake.
  email: z.string().trim().email().max(254).optional(),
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

export const PHONEPASS_LOGIN_PHONE = "phonepass_login_phone";
export const ACCOUNT_EMAIL = "account_email";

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
  // No account has a NUL character, and the database refuses to look for one.
  if (!email.includes("@") || email.includes("\0")) return null;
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
 * After the sign-in, orders the customer placed without one join the account (issue 2112).
 */
export async function resolveLoginIdentifier(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.validatedBody as z.infer<typeof LoginBody>;
  const account = await findAccount(req.scope, body.identifier);
  req.body = { identifier: account?.phone ?? "", password: body.password };
  if (account?.customerId) joinInBackground(res, req.scope, account.customerId, "sign_in");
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

/** True when a customer account uses this email (a guest's order with it does not count). */
export async function emailHasAccount(scope: MedusaContainer, email: string) {
  const [used] = await scope
    .resolve(Modules.CUSTOMER)
    .listCustomers(
      { email: email.trim().toLowerCase(), has_account: true },
      { select: ["id"], take: 1 },
    );
  return !!used;
}

/** The answer to a sign-up with an email that an account uses (issue 2111). */
export const emailInUseAnswer = (res: MedusaResponse) =>
  res.status(409).json({
    type: "conflict",
    code: "email_in_use",
    message: "This email cannot be used for a new account.",
  });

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
 * (staff change it). Other accounts (Google) may add a number that no account has yet, once:
 * after that it cannot be changed or cleared here either.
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
        message: "The mobile number is your login and can't be changed.",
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
  } else {
    // Another login (Google, #920): the number can be set once, while the account has none.
    // After that it is fixed like a phonepass login's: another number, or clearing it, is
    // refused (staff change it).
    if (!creating && "phone" in body) {
      const [current] = await req.scope
        .resolve(Modules.CUSTOMER)
        .listCustomers({ id: req.auth_context.actor_id }, { select: ["id", "phone"], take: 1 });
      const currentPhone = current?.phone
        ? (normalizeBdMobile(current.phone) ?? current.phone)
        : null;
      if (currentPhone && given !== currentPhone) {
        res.status(400).json({
          type: "invalid_data",
          message: "The mobile number can't be changed here. Ask the shop to change it.",
        });
        return;
      }
    }
    if (given && (await phoneTaken(req.scope, given, req.auth_context.actor_id || undefined))) {
      phoneTakenAnswer(res);
      return;
    }
  }
  const validated = req.validatedBody as { phone?: string | null } | undefined;
  // A Google customer's first number: with it, orders placed without signing in can join.
  if (!creating && !login && given) {
    joinInBackground(res, req.scope, req.auth_context.actor_id, "number_added");
  }
  if (phone) {
    body.phone = phone;
    if (validated) validated.phone = phone;
  } else if (body.phone === "") {
    // An empty field is no phone: "" would match erased rows (issue 1614).
    body.phone = null;
    if (validated) validated.phone = null;
  }
  req.body = body;
  next();
}

/**
 * POST /admin/customers/:id. One account per mobile number: an account that signs in another way
 * (Google) is not given a number that another account has (409 `PHONE_TAKEN`, issue 2000).
 *
 * Staff cannot change or clear the phone of a customer who signs in with it (issue 778). The login is the provider identity's `entity_id`; editing only the
 * customer row would leave the old number as the login and the new one on the account. Updating
 * both atomically would also move the identifier customers know and any reset token or rate
 * limit keyed on it, so the safer rule is to refuse with a clear message (the same rule the
 * store applies to the customer). The refusal is written to the audit log.
 */
export async function adminPhonepassPhoneGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.body ?? {}) as { phone?: unknown };
  if (!("phone" in body)) return next();
  const id = (req.params as { id?: string }).id;
  if (!id) return next();

  const given = typeof body.phone === "string" ? normalizeBdMobile(body.phone) : null;
  // The login itself, not the customer row: that one can be empty.
  const login = await loginPhoneOfCustomer(req.scope, id);
  if (login && given === login) return next();

  // Field names only: phone numbers are personal data and stay out of the log.
  const refused = (reason: string) =>
    recordAuditWithRetry(req.scope, {
      actor: auditActor(req),
      action: "customer.phone_edit_refused",
      entity_type: "customer",
      entity_id: id,
      after: { reason, fields: ["phone"] },
    });

  if (!login) {
    if (!given) return next();
    const [account] = await req.scope
      .resolve(Modules.CUSTOMER)
      .listCustomers({ id, has_account: true }, { select: ["id", "phone"], take: 1 });
    // Guests have no sign-in, and a number that stays as it is changes nothing.
    if (!account || account.phone === given) return next();
    if (!(await phoneTaken(req.scope, given, id))) return next();
    await refused(PHONE_TAKEN);
    phoneTakenAnswer(res);
    return;
  }

  await refused("phonepass_login");
  res.status(400).json({
    type: "invalid_data",
    code: PHONEPASS_LOGIN_PHONE,
    message:
      "This customer signs in with this mobile number, so it cannot be changed here. " +
      "Ask the customer to register again with the new number, or contact a developer.",
  });
}

/** Who changes the email instead. An account without a mobile login signs in with Google. */
function emailRefusal(hasEmail: boolean, phoneLogin: boolean): string {
  if (!phoneLogin) {
    return "The email was not changed: this customer signs in with Google, and the email comes from there.";
  }
  return hasEmail
    ? "The email was not changed: this customer has an account, so only the customer can change it. They do that in the shop, under Profile & Security."
    : "The email was not added: this customer has an account, so only the customer can add it. They do that in the shop, under Profile & Security. Did they forget the password? Then the Owner uses the card “Forgot the password, no email” on this customer's page.";
}

/**
 * POST /admin/customers/:id: nobody in the admin sets, changes or clears the email of a customer
 * with an account. Password reset links go to that address, so only the customer changes it, with
 * the current password and a link to the new address (lib/customer-credentials.ts). Guest
 * customers have no login: their email stays editable. The refusal is written to the audit log.
 */
export async function adminAccountEmailGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.body ?? {}) as { email?: unknown };
  const id = (req.params as { id?: string }).id;
  if (!("email" in body) || !id) return next();

  const [customer] = await req.scope
    .resolve(Modules.CUSTOMER)
    .listCustomers({ id, has_account: true }, { select: ["id", "email"], take: 1 });
  if (!customer) return next();
  if ((body.email ?? null) === (customer.email ?? null)) {
    // Sent back as it is: left out of the save, so that it cannot undo a change the customer makes
    // at the same moment. Core's handler reads the validated body.
    for (const b of [body, req.validatedBody as { email?: unknown } | undefined]) delete b?.email;
    return next();
  }

  // Field names only: an email address is personal data and stays out of the log.
  await recordAuditWithRetry(req.scope, {
    actor: auditActor(req),
    action: "customer.email_edit_refused",
    entity_type: "customer",
    entity_id: id,
    after: { reason: "account_email", fields: ["email"] },
  });
  res.status(400).json({
    type: "invalid_data",
    code: ACCOUNT_EMAIL,
    message: emailRefusal(!!customer.email, !!(await loginPhoneOfCustomer(req.scope, id))),
  });
}
