import { createHash, randomBytes } from "node:crypto";
import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { generateJwtTokenForAuthIdentity } from "@medusajs/medusa/api/auth/utils/generate-jwt-token";
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  PHONEPASS,
  RESET_UNFINISHED,
  WRONG_CREDENTIALS,
  isStrongPassword,
} from "../modules/auth-phonepass/policy";
import { hashPhonepassPassword } from "../modules/auth-phonepass/service";
import { GOOGLE } from "../modules/auth-google/service";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";
import type { AuditActor, AuditInput } from "./audit/record";
import { recordAuditInTransaction } from "./audit/record";
import { linkLocale } from "./bangla-site";
import { normalizeBdMobile } from "./bd-mobile";
import { sendBrevoEmail, type BrevoConfig } from "./email/brevo";
import { giveBackEmailLink, markEmailConfirmed, takeEmailLink } from "./email-confirmation";
import { storeInfo } from "./email/order-emails";
import {
  renderEmailChangeConfirm,
  renderEmailChangeNotice,
  renderEmailInUseNotice,
  renderEmailRecovery,
} from "./email/templates";
import { notifyLoginRemoved } from "./google-connect-grant";
import { JOB_ALERT } from "./job-alerts";
import { hit, unhit } from "./rate-limit";
import { forgetRevocation, SESSIONS_REVOKED_AT } from "./session-revocation";

/**
 * Customer password change and email change (issue 789; plan and lead's additions on the issue).
 *
 * - Both need the account's current password (the `phonepass` login). A Google-only account has
 *   none: 409 `no_password`.
 * - A password change signs the customer out everywhere else: every login of the customer gets
 *   `sessions_revoked_at` (lib/session-revocation.ts refuses older tokens), and the caller gets a
 *   fresh token so this browser stays signed in. It also removes a Google login that does not
 *   belong to the account's email, as a reset does (`endOtherSignIns`).
 * - An email change sends a random single-use link (30 minutes) to the new address and a notice to
 *   the old one. Only the link's SHA-256 is stored (`email_change_token`); a new request replaces
 *   the pending one. Confirming consumes it in one conditional update, changes the email, signs
 *   the customer out everywhere else, and notifies the old address.
 * - The Owner can start the same link for an account without an email whose customer forgot the
 *   password (issue 2000, `startEmailRecovery`): the customer finishes it by opening the link and
 *   entering the number they sign in with.
 * - Each change and its audit row are written in one database transaction. Audit rows hold field
 *   names only, and no IP or user agent (docs/privacy-data-map.md).
 * - A taken address is answered neutrally: "That email can't be used."
 */

export const EMAIL_CHANGE_TTL_SECONDS = 30 * 60;
export const EMAIL_UNUSABLE = "That email can't be used.";
const INVALID_LINK = "This confirmation link is invalid or has expired.";
const REFUSED_STAFF_LINK = "The mobile number is not right, or this link no longer works.";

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

/**
 * The Owner starts the link for a customer without an email (issue 2000), after both checks: the
 * Owner called the account's own number, and the person knew or showed one thing from the account.
 */
export const RecoverEmailBody = z
  .object({
    new_email: z.string().trim().email().max(254),
    called_number: z.literal(true),
    proof: z.enum(["recent_order", "id_with_name"]),
    locale: z.enum(["en", "bn"]).optional(),
  })
  .strict();
export type RecoverEmailBody = z.infer<typeof RecoverEmailBody>;

/**
 * How the token of a link that staff started begins. Its stored hash covers the whole token, so a
 * token without the mark matches nothing: the number check cannot be left out.
 */
const STAFF_LINK = "s.";
const isStaffLink = (token: string) => token.startsWith(STAFF_LINK);
/** Numbers that may be tried on one such link, and a day on all links of one account. */
const STAFF_LINK_TRIES = 5;
const STAFF_LINK_TRIES_PER_DAY = 10;
const DAY_SECONDS = 86_400;
const dayTriesKey = (customerId: string) => `rl:email-recovery:tries:${customerId}`;

/**
 * The link's token: 32 random bytes, base64url (43 characters). A link that staff started also
 * needs the mobile number the customer signs in with.
 */
export const ConfirmEmailBody = z
  .object({
    token: z.string().regex(/^(s\.)?[A-Za-z0-9_-]{43}$/),
    phone: z.string().max(40).optional(),
  })
  .strict()
  .refine((b) => !isStaffLink(b.token) || !!normalizeBdMobile(b.phone ?? ""), {
    path: ["phone"],
    message: "Enter a valid Bangladesh mobile number.",
  });
export type ConfirmEmailBody = z.infer<typeof ConfirmEmailBody>;

export type CredentialsErrorCode =
  | "no_password"
  | "wrong_password"
  | "same_email"
  | "email_in_use"
  | "invalid_token"
  | "email_unavailable"
  | "not_found"
  | "has_email"
  | "recipient_limit"
  | "too_many_tries";

export class CustomerCredentialsError extends Error {
  constructor(
    readonly code: CredentialsErrorCode,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Audit actor for a customer's own credential changes: explicitly no IP or user agent. */
export const PRIVACY_CUSTOMER_ACTOR: AuditActor = {
  user_id: null,
  role: "customer",
  ip: null,
  user_agent: null,
};

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

type Row = Record<string, unknown>;
type Trx = {
  raw(sql: string, bindings?: unknown[]): Promise<{ rows: Row[]; rowCount?: number | null }>;
};
type Pg = Trx & { transaction<T>(fn: (trx: Trx) => Promise<T>): Promise<T> };

const pgOf = (scope: MedusaContainer) =>
  scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

const audit = (trx: Trx, customerId: string, action: string, extra: Row = {}) =>
  recordAuditInTransaction(trx, {
    actor: PRIVACY_CUSTOMER_ACTOR,
    action,
    entity_type: "customer",
    entity_id: customerId,
    after: { fields: [action === "customer.password_changed" ? "password" : "email"], ...extra },
  } satisfies AuditInput);

/** The stored hash of a password login; with `lock`, the row is held until the transaction ends. */
async function passwordHash(db: Trx, providerIdentityId: string, lock = false) {
  const { rows } = await db.raw(
    `select provider_metadata->>'password' as hash from provider_identity
      where id = ? and deleted_at is null ${lock ? "for update" : ""}`,
    [providerIdentityId],
  );
  return rows[0]?.hash as string | undefined;
}

/** Every login of the customer: auth identity and provider identity ids, provider, entity id. */
async function loginsOf(db: Trx, customerId: string) {
  const { rows } = await db.raw(
    `select a.id as auth_identity_id, p.id as provider_identity_id, p.provider, p.entity_id,
            coalesce(p.provider_metadata->>'${RESET_UNFINISHED}' = 'true', false) as reset_unfinished,
            p.provider_metadata->>'${SESSIONS_REVOKED_AT}' as revoked_at
       from auth_identity a join provider_identity p on p.auth_identity_id = a.id
      where a.app_metadata->>'customer_id' = ? and a.deleted_at is null and p.deleted_at is null`,
    [customerId],
  );
  return rows as {
    auth_identity_id: string;
    provider_identity_id: string;
    provider: string;
    entity_id: string;
    reset_unfinished: boolean;
    revoked_at: string | null;
  }[];
}

/** The latest sign-out stamp of these logins (ms), 0 without one. */
const lastStamp = (logins: { revoked_at: string | null }[]) =>
  Math.max(0, ...logins.map((l) => Date.parse(l.revoked_at ?? "") || 0));

/** The number the customer signs in with ("01XXXXXXXXX"), or undefined without a password login. */
export async function loginPhoneOfCustomer(scope: MedusaContainer, customerId: string) {
  const logins = await loginsOf(pgOf(scope), customerId);
  return logins.find((l) => l.provider === PHONEPASS)?.entity_id;
}

/** The customer's password login, or 409 `no_password` (a Google-only account). */
async function passwordLogin(scope: MedusaContainer, customerId: string) {
  const login = (await loginsOf(pgOf(scope), customerId)).find((l) => l.provider === PHONEPASS);
  if (!login) {
    throw new CustomerCredentialsError(
      "no_password",
      409,
      "This account signs in with Google and has no password.",
    );
  }
  return login;
}

type WithPhone = { tnLoginPhone?: string };

/**
 * Middleware: puts the signed-in customer's login number on the request, so a wrong current
 * password counts on the same per-account counter as a failed sign-in (middlewares.ts).
 */
export async function attachLoginPhone(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const customerId = (req as AuthenticatedMedusaRequest).auth_context?.actor_id;
  if (customerId) {
    const phone = await loginPhoneOfCustomer(req.scope, customerId);
    if (phone) (req as unknown as WithPhone).tnLoginPhone = phone;
  }
  next();
}

export const loginPhoneOf = (req: MedusaRequest) => (req as unknown as WithPhone).tnLoginPhone;

const wrongPassword = () =>
  new CustomerCredentialsError("wrong_password", 401, "Current password is incorrect.");

async function verifyCurrentPassword(scope: MedusaContainer, phone: string, password: string) {
  const res = await scope.resolve(Modules.AUTH).authenticate(PHONEPASS, {
    url: "/store/customers/me/password",
    headers: {},
    query: {},
    body: { identifier: phone, password },
    protocol: "https",
  });
  if (!res.success) {
    throw wrongPassword();
  }
}

/**
 * Before something is saved on the strength of a password check: the password that was checked is
 * still the account's (else 401). The customer's row is locked first, as everywhere, then the
 * login.
 */
async function lockCheckedPassword(
  trx: Trx,
  customerId: string,
  providerIdentityId: string,
  checkedHash: string | undefined,
) {
  await trx.raw(`select 1 from customer where id = ? for update`, [customerId]);
  if ((await passwordHash(trx, providerIdentityId, true)) !== checkedHash) throw wrongPassword();
}

/**
 * Re-authentication for a sensitive change (issue 1557): the customer's current password, or 409
 * `no_password` / 401 `wrong_password`.
 */
export async function checkCurrentPassword(
  scope: MedusaContainer,
  customerId: string,
  password: string,
) {
  const login = await passwordLogin(scope, customerId);
  await verifyCurrentPassword(scope, login.entity_id, password);
}

/**
 * Stamps every login of the customer: tokens issued before `stamp` stop working. The caller holds
 * the customer's row, so the time is taken after any wait for it; it never moves back.
 */
async function signOutEverywhere(trx: Trx, customerId: string) {
  const logins = await loginsOf(trx, customerId);
  const stamp = Math.max(revocationStamp(), lastStamp(logins));
  const at = new Date(stamp).toISOString();
  await trx.raw(
    `update provider_identity
        set provider_metadata = coalesce(provider_metadata, '{}'::jsonb) || ?::jsonb,
            updated_at = now()
      where id = any(?)`,
    [JSON.stringify({ [SESSIONS_REVOKED_AT]: at }), logins.map((l) => l.provider_identity_id)],
  );
  return { ids: [...new Set(logins.map((l) => l.auth_identity_id))], stamp, at };
}

/** Deletes these logins in the caller's transaction. */
async function deleteLogins(trx: Trx, ids: string[]) {
  await trx.raw(`delete from provider_identity where auth_identity_id = any(?)`, [ids]);
  await trx.raw(`delete from auth_identity where id = any(?)`, [ids]);
}

/** The customer's unused email-change link stops working. */
const dropPendingEmailChange = (trx: Trx, customerId: string) =>
  trx.raw(`delete from email_change_token where customer_id = ? and consumed_at is null`, [
    customerId,
  ]);

/**
 * Deletes the customer's Google logins whose verified address is not `email` and returns their
 * ids. Only for a customer with a password login: that one stays, also when it has Google on the
 * same auth identity.
 */
async function removeOtherGoogleLogins(
  trx: Trx,
  customerId: string,
  email: string | null,
  reason: EndReason,
) {
  const { rows } = await trx.raw(
    `select a.id
       from auth_identity a join provider_identity p on p.auth_identity_id = a.id
      where a.app_metadata->>'customer_id' = ? and p.provider = ?
        and a.deleted_at is null and p.deleted_at is null
        and (lower(trim(p.user_metadata->>'email')) = ?
             and p.user_metadata->>'email_verified' = 'true') is not true
        and not exists (select 1 from provider_identity own
                         where own.auth_identity_id = a.id and own.provider = ?
                           and own.deleted_at is null)`,
    [customerId, GOOGLE, email, PHONEPASS],
  );
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id as string);
  await deleteLogins(trx, ids);
  await recordAuditInTransaction(trx, {
    actor: PRIVACY_CUSTOMER_ACTOR,
    action: "customer.google_disconnected",
    entity_type: "customer",
    entity_id: customerId,
    after: { provider: GOOGLE, reason },
  });
  return ids;
}

type EndReason = "password_reset" | "password_change";

/**
 * What a new password brings with it, after a reset and after a change alike: every login of the
 * customer (phone and Google) is signed out, a pending email change ends, and a Google login
 * that does not belong to the account's email is removed. Tell the customer when `removed` is
 * not empty (`notifyLoginRemoved`).
 */
async function endOtherSignIns(trx: Trx, customerId: string, reason: EndReason) {
  // The customer's row first, as connecting Google and confirming an email change do.
  const { rows } = await trx.raw(
    `select lower(trim(email)) as email from customer where id = ? for update`,
    [customerId],
  );
  const { ids, stamp, at } = await signOutEverywhere(trx, customerId);
  await dropPendingEmailChange(trx, customerId);
  const email = (rows[0]?.email as string | null | undefined) ?? null;
  const removed = await removeOtherGoogleLogins(trx, customerId, email, reason);
  await trx.raw(
    `update provider_identity set provider_metadata = provider_metadata - ?::text
      where provider = ? and auth_identity_id = any(?)`,
    [RESET_UNFINISHED, PHONEPASS, ids],
  );
  return { ids, removed, stamp, at };
}

/**
 * The work after a forgot-password reset (issue 1557), tried twice. Returns the sign-out stamp.
 * Nobody gets a fresh token from a reset: its page sends the customer to sign in again. With
 * `ifUnfinished`, work that another request did meanwhile is not done again.
 */
async function finishPasswordReset(
  scope: MedusaContainer,
  customerId: string,
  ifUnfinished = false,
) {
  const attempt = async () => {
    const done = await pgOf(scope).transaction(async (trx) => {
      if (ifUnfinished) {
        await trx.raw(`select 1 from customer where id = ? for update`, [customerId]);
        const logins = await loginsOf(trx, customerId);
        if (!logins.some((l) => l.reset_unfinished)) {
          return { ids: [], removed: [], stamp: lastStamp(logins) };
        }
      }
      return endOtherSignIns(trx, customerId, "password_reset");
    });
    forgetRevocation(done.ids);
    if (done.removed.length) void notifyLoginRemoved(scope, customerId); // nothing waits for it
    return done.stamp;
  };
  return attempt().catch(attempt);
}

/**
 * The 500 of a reset whose work failed. Its `code` tells the shop to offer a new link. While the
 * cause lasts the customer cannot sign in with the password, so the log line is an alert. It holds
 * the id only; the reason is on a line of its own, as the error's code or name.
 */
function resetUnfinished(
  scope: MedusaContainer,
  res: MedusaResponse,
  err: Error & { code?: string },
  customerId?: string,
) {
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  logger.error(`${JOB_ALERT} phonepass reset not finished: ids=${customerId ?? "none"}`);
  logger.warn(`phonepass reset not finished, reason: ${err.code ?? err.name}`);
  res.status(500);
  return {
    type: "unexpected_state",
    code: RESET_UNFINISHED,
    message: "The password reset could not be finished. Ask for a new link and try again.",
  };
}

/**
 * Middleware on core's POST /auth/customer/phonepass/update (forgot-password reset; issue 1557).
 * Core stamps only the phone login, so a session under the customer's Google login survived a
 * reset. When the reset succeeds, `finishPasswordReset` runs before the answer goes out. If it
 * fails the answer is 500: the customer asks for a new link, and that reset runs it again, or the
 * next sign-in with the password does (`finishResetAtSignIn`). Core's `validateToken` puts the
 * customer on `req.auth_context`.
 */
export function finishAfterReset(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const customerId = (req as AuthenticatedMedusaRequest).auth_context?.actor_id;
    if (res.statusCode !== 200 || !customerId) return json(body);
    void finishPasswordReset(req.scope, customerId).then(
      () => json(body),
      (err: Error) => json(resetUnfinished(req.scope, res, err, customerId)),
    );
    return res;
  };
  next();
}

/**
 * Middleware on POST /auth/customer/phonepass, after `resolveLoginIdentifier`: when the password
 * was right and the last reset's work is still to be done (it failed, or the server stopped), it
 * is done before the answer. That signs out every token so far, so the answer carries a new one,
 * after the password was checked again: another reset may have changed it meanwhile (401).
 */
export function finishResetAtSignIn(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  const { identifier, password } = req.body as { identifier: string; password: string };
  let customerId: string | undefined;
  const finish = async (body: unknown) => {
    const { rows } = await pgOf(req.scope).raw(
      `select a.id, a.app_metadata->>'customer_id' as customer_id
         from provider_identity p join auth_identity a on a.id = p.auth_identity_id
        where p.provider = ? and p.entity_id = ? and p.deleted_at is null
          and a.deleted_at is null and p.provider_metadata->>'${RESET_UNFINISHED}' = 'true'`,
      [PHONEPASS, identifier],
    );
    const login = rows[0] as { id: string; customer_id: string | null } | undefined;
    if (!login?.customer_id) return body;
    customerId = login.customer_id;
    await untilStamp(await finishPasswordReset(req.scope, customerId, true));
    await verifyCurrentPassword(req.scope, identifier, password);
    return { token: await freshToken(req.scope, login.id, PHONEPASS) };
  };
  res.json = (body: unknown) => {
    if (res.statusCode !== 200) return json(body);
    void finish(body).then(json, (err: Error) => {
      if (!(err instanceof CustomerCredentialsError)) {
        return json(resetUnfinished(req.scope, res, err, customerId));
      }
      res.status(401);
      return json({ type: "unauthorized", message: WRONG_CREDENTIALS });
    });
    return res;
  };
  next();
}

/** A fresh customer token for the caller's own login, issued after the sign-out stamp. */
async function freshToken(scope: MedusaContainer, authIdentityId: string, provider?: string) {
  const auth = scope.resolve(Modules.AUTH);
  const identity = await auth.retrieveAuthIdentity(authIdentityId, {
    relations: ["provider_identities"],
  });
  const { http } = scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
  return generateJwtTokenForAuthIdentity(
    {
      authIdentity: identity,
      actorType: "customer",
      authProvider: provider ?? identity.provider_identities?.[0]?.provider ?? PHONEPASS,
      container: scope,
    },
    { secret: http.jwtSecret!, expiresIn: http.jwtExpiresIn, options: http.jwtOptions },
  );
}

/**
 * The revocation stamp: the start of the second after next (security review of PR 1528, H1).
 * Tokens carry `iat` in whole seconds and are refused when `iat` is before the stamp, so every
 * token issued up to the stamp is refused: one minted a moment after the change, and one minted
 * in the next second while the change is still committing (why +2 s, not +1 s). The caller's fresh
 * token is minted once the clock has reached the stamp (`untilStamp`), a wait of 1 to 2 seconds.
 */
export const revocationStamp = (now = Date.now()) => (Math.floor(now / 1000) + 2) * 1000;

/** Waits until `at` (ms): a token minted after this has `iat` not before the stamp. */
const untilStamp = async (at: number) => {
  const wait = at - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
};

export async function changeCustomerPassword(
  scope: MedusaContainer,
  authContext: { actor_id: string; auth_identity_id: string; auth_provider?: string },
  body: ChangePasswordBody,
): Promise<{ token: string; google_removed: boolean }> {
  const customerId = authContext.actor_id;
  const login = await passwordLogin(scope, customerId);
  const checkedHash = await passwordHash(pgOf(scope), login.provider_identity_id);
  await verifyCurrentPassword(scope, login.entity_id, body.current_password);

  const hash = await hashPhonepassPassword(body.new_password);
  const done = await pgOf(scope).transaction(async (trx) => {
    await lockCheckedPassword(trx, customerId, login.provider_identity_id, checkedHash);
    const ended = await endOtherSignIns(trx, customerId, "password_change");
    await trx.raw(
      `update provider_identity
          set provider_metadata = coalesce(provider_metadata, '{}'::jsonb) || ?::jsonb,
              updated_at = now()
        where id = ?`,
      [
        JSON.stringify({ password: hash, password_updated_at: ended.at }),
        login.provider_identity_id,
      ],
    );
    await audit(trx, customerId, "customer.password_changed");
    return ended;
  });
  forgetRevocation(done.ids);
  if (done.removed.length) void notifyLoginRemoved(scope, customerId);
  // After the commit, and once the clock reaches the stamp, so this token is not revoked.
  await untilStamp(done.stamp);
  // Signed in through a login that was just removed: the session goes on with the password login.
  const removed = done.removed.includes(authContext.auth_identity_id);
  return {
    token: await (removed
      ? freshToken(scope, login.auth_identity_id, PHONEPASS)
      : freshToken(scope, authContext.auth_identity_id, authContext.auth_provider)),
    // For the shop to say so: an account without an email gets no notice.
    google_removed: done.removed.length > 0,
  };
}

/** The email connection, or 503 when no working link can be sent. */
async function emailConnection(scope: MedusaContainer): Promise<BrevoConfig> {
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  if (!process.env.STOREFRONT_URL && process.env.NODE_ENV === "production") {
    logger.error("customer email-change: STOREFRONT_URL is not set; no link sent");
    throw unavailable();
  }
  const emailConfig = await scope
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig("email");
  if (!emailConfig) {
    logger.warn("customer email-change: email connector is not configured");
    throw unavailable();
  }
  return emailConfig.values as unknown as BrevoConfig;
}

/** Stores a new link in place of the customer's pending one and returns its token. */
async function newChangeToken(
  trx: Trx,
  change: {
    customerId: string;
    oldEmail: string | null;
    newEmail: string;
    locale: "en" | "bn";
  },
  mark = "",
) {
  const token = mark + randomBytes(32).toString("base64url");
  // Only the latest link works.
  await dropPendingEmailChange(trx, change.customerId);
  await trx.raw(
    `insert into email_change_token
       (id, customer_id, token_hash, old_email, new_email, locale, expires_at)
     values (?, ?, ?, ?, ?, ?, now() + make_interval(secs => ?))`,
    [
      generateEntityId(undefined, "emchg"),
      change.customerId,
      hashToken(token),
      change.oldEmail,
      change.newEmail,
      change.locale,
      EMAIL_CHANGE_TTL_SECONDS,
    ],
  );
  return token;
}

/**
 * The token goes in the fragment: it never reaches a server log or a referrer, and the page posts
 * it (lib/actions/account.ts confirmEmail, addEmailWithNumber).
 */
async function confirmUrl(
  scope: MedusaContainer,
  storeUrl: string,
  locale: "en" | "bn",
  token: string,
  page: "confirm-email" | "add-email" = "confirm-email",
) {
  const path = (await linkLocale(scope, locale)) === "bn" ? "/bn" : "";
  return `${storeUrl}${path}/account/${page}#token=${token}`;
}

export async function requestCustomerEmailChange(
  scope: MedusaContainer,
  customerId: string,
  body: ChangeEmailBody,
): Promise<{ ok: true }> {
  const login = await passwordLogin(scope, customerId);
  const checkedHash = await passwordHash(pgOf(scope), login.provider_identity_id);
  await verifyCurrentPassword(scope, login.entity_id, body.current_password);

  const customers = scope.resolve(Modules.CUSTOMER);
  const customer = await customers.retrieveCustomer(customerId, { select: ["id", "email"] });
  const oldEmail = customer.email ? customer.email.trim().toLowerCase() : null;
  const newEmail = body.new_email.trim().toLowerCase();
  if (oldEmail === newEmail) {
    throw new CustomerCredentialsError(
      "same_email",
      400,
      "Enter a different email address from your current one.",
    );
  }
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  const brevo = await emailConnection(scope);

  const locale = body.locale === "bn" ? "bn" : "en";
  // A taken address gets the same answer as a sent link (issue 1557), so the answer does not
  // tell whether the address has an account; that inbox is told someone tried, and no link is
  // made.
  //
  // Both paths do the same work in the same order (security review of PR 1578): an audited
  // write, then one email to the new address, then the notice to the old one. If the email to the
  // new address cannot be sent, both answer 503 `email_unavailable` (so an outage does not tell
  // taken addresses apart); the notice to the old address never fails the request.
  const store = await storeInfo(scope, locale);
  const sendToNewAddress = async (message: Parameters<typeof sendBrevoEmail>[1]) => {
    try {
      await sendBrevoEmail(brevo, message);
    } catch (err) {
      logger.warn(
        `customer email-change: email to the new address failed: ${(err as Error).message}`,
      );
      throw unavailable();
    }
  };
  const noticeToOldAddress = async () => {
    if (!oldEmail) return;
    try {
      await sendBrevoEmail(brevo, {
        to: [{ email: oldEmail }],
        ...renderEmailChangeNotice(locale, { store, stage: "requested" }),
        tags: ["customer-email-change-notice"],
      });
    } catch (err) {
      logger.warn(`customer email-change notice failed: ${(err as Error).message}`);
    }
  };

  if (await emailTaken(pgOf(scope), newEmail, customerId)) {
    await pgOf(scope).transaction(async (trx) => {
      await lockCheckedPassword(trx, customerId, login.provider_identity_id, checkedHash);
      // As for a free address, older links stop working (issue 1595).
      await dropPendingEmailChange(trx, customerId);
      await audit(trx, customerId, "customer.email_change_requested");
    });
    await sendToNewAddress({
      to: [{ email: newEmail }],
      ...renderEmailInUseNotice(locale, { store }),
      tags: ["customer-email-change-in-use"],
    });
    await noticeToOldAddress();
    return { ok: true };
  }
  const token = await pgOf(scope).transaction(async (trx) => {
    await lockCheckedPassword(trx, customerId, login.provider_identity_id, checkedHash);
    const t = await newChangeToken(trx, { customerId, oldEmail, newEmail, locale });
    await audit(trx, customerId, "customer.email_change_requested");
    return t;
  });

  await sendToNewAddress({
    to: [{ email: newEmail }],
    ...renderEmailChangeConfirm(locale, {
      store,
      confirm_url: await confirmUrl(scope, store.url, locale, token),
      ttl_minutes: EMAIL_CHANGE_TTL_SECONDS / 60,
    }),
    tags: ["customer-email-change-confirm"],
  });
  await noticeToOldAddress();
  return { ok: true };
}

/**
 * For a customer who forgot the password of an account without an email (issue 2000): sends the
 * email-change link to `new_email`. The account gets the email only when the link is opened and
 * the number the customer signs in with is entered there (`checkStaffLink`), so whoever starts
 * this never sets an email or sees the link, and a mistyped address adds nothing.
 * `log` writes the audit entry, after the checks and before anything changes.
 */
export async function startEmailRecovery(
  scope: MedusaContainer,
  customerId: string,
  body: RecoverEmailBody,
  log: () => Promise<unknown>,
) {
  const [customer] = await scope
    .resolve(Modules.CUSTOMER)
    .listCustomers({ id: customerId, has_account: true }, { select: ["id", "email"], take: 1 });
  if (!customer) {
    throw new CustomerCredentialsError(
      "not_found",
      404,
      "There is no customer account with this id.",
    );
  }
  if (customer.email) {
    throw new CustomerCredentialsError(
      "has_email",
      409,
      "This account has an email. The customer can press “Forgot password?” on the login page of the shop.",
    );
  }
  await passwordLogin(scope, customerId);
  const newEmail = body.new_email.toLowerCase();
  if (await emailTaken(pgOf(scope), newEmail, customerId)) {
    throw new CustomerCredentialsError(
      "email_in_use",
      409,
      "Another account uses this email address.",
    );
  }
  // With the account's tries used up, a new link could not work today.
  const triesKey = dayTriesKey(customerId);
  const spent = (await hit(triesKey, DAY_SECONDS)) > STAFF_LINK_TRIES_PER_DAY;
  await unhit(triesKey);
  if (spent) {
    throw new CustomerCredentialsError(
      "too_many_tries",
      429,
      "The link was not sent. Too many wrong mobile numbers were entered for this account today. Try again tomorrow.",
    );
  }
  const brevo = await emailConnection(scope);
  if (!(await takeEmailLink(newEmail))) {
    throw new CustomerCredentialsError(
      "recipient_limit",
      429,
      "This address has had its links for today. Try again tomorrow.",
    );
  }

  try {
    await log();
    const locale = body.locale ?? "en";
    const token = await pgOf(scope).transaction((trx) =>
      newChangeToken(trx, { customerId, oldEmail: null, newEmail, locale }, STAFF_LINK),
    );
    const store = await storeInfo(scope, locale);
    await sendBrevoEmail(brevo, {
      to: [{ email: newEmail }],
      ...renderEmailRecovery(locale, {
        store,
        confirm_url: await confirmUrl(scope, store.url, locale, token, "add-email"),
        ttl_minutes: EMAIL_CHANGE_TTL_SECONDS / 60,
      }),
      tags: ["customer-email-recovery"],
    });
  } catch (err) {
    // Nothing went out. Brevo's error carries no address or key (brevo.ts).
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`customer email recovery: link not sent: ${(err as Error).message}`);
    await giveBackEmailLink(newEmail);
    throw unavailable();
  }
}

const unavailable = () =>
  new CustomerCredentialsError(
    "email_unavailable",
    503,
    "Email confirmation is temporarily unavailable.",
  );

async function emailTaken(db: Trx, email: string, customerId: string) {
  const { rows } = await db.raw(
    `select 1 from customer
      where lower(email) = ? and has_account = true and deleted_at is null and id <> ? limit 1`,
    [email, customerId],
  );
  return rows.length > 0;
}

/**
 * The number check of a link that staff started: the number must be the one the account signs in
 * with. A wrong number and a link that does not work get the same answer. The last wrong try uses
 * the link up.
 */
async function checkStaffLink(scope: MedusaContainer, token: string, phone: string | undefined) {
  const refused = () => new CustomerCredentialsError("invalid_token", 400, REFUSED_STAFF_LINK);
  const pg = pgOf(scope);
  const hash = hashToken(token);
  const { rows } = await pg.raw(
    `select c.id from email_change_token t join customer c on c.id = t.customer_id
      where t.token_hash = ? and t.consumed_at is null and t.expires_at > now()
        and t.deleted_at is null and c.deleted_at is null and c.email is null`,
    [hash],
  );
  const customerId = rows[0]?.id as string | undefined;
  if (!customerId) throw refused();
  // Counted before the number is compared, so tries at the same moment count too.
  const onLink = await hit(`rl:email-recovery:link:${hash}`, EMAIL_CHANGE_TTL_SECONDS);
  const today = await hit(dayTriesKey(customerId), DAY_SECONDS);
  if (onLink > STAFF_LINK_TRIES || today > STAFF_LINK_TRIES_PER_DAY) throw refused();
  if (normalizeBdMobile(phone ?? "") === (await loginPhoneOfCustomer(scope, customerId))) return;
  if (onLink === STAFF_LINK_TRIES || today === STAFF_LINK_TRIES_PER_DAY) {
    await pg.transaction(async (trx) => {
      await trx.raw(
        `update email_change_token set consumed_at = now(), updated_at = now()
          where token_hash = ? and consumed_at is null`,
        [hash],
      );
      await audit(trx, customerId, "customer.email_recovery_stopped", { reason: "wrong_number" });
    });
  }
  throw refused();
}

/** Whether an email was ever added through the staff-started link, whatever changed later. */
async function addedByStaffLink(scope: MedusaContainer, customerId: string) {
  const { rows } = await pgOf(scope).raw(
    `select 1 from audit_entry
      where entity_type = 'customer' and entity_id = ? and action = 'customer.email_changed'
        and after->>'started_by' = 'staff'
      limit 1`,
    [customerId],
  );
  return rows.length > 0;
}

/**
 * Takes an email that was not the customer's off their account again (issue 2000;
 * scripts/remove-account-email.ts, docs/runbooks/admin-access.md). Whoever had it may have chosen
 * a password and connected Google, so these go too, with every session and pending link. The
 * number stays the login; the customer gets a new password through a new link from the Owner.
 */
export async function removeAccountEmail(
  scope: MedusaContainer,
  customerId: string,
  force = false,
) {
  if (!force && !(await addedByStaffLink(scope, customerId))) {
    throw new Error(
      "Nothing was changed: no email was ever added to this account through a link that staff " +
        "sent. Check the customer id. If it is right, run the command again with the word force after it.",
    );
  }
  const login = await passwordLogin(scope, customerId);
  const unknown = await hashPhonepassPassword(randomBytes(32).toString("base64url"));
  const ids = await pgOf(scope).transaction(async (trx) => {
    await trx.raw(`update customer set email = null, updated_at = now() where id = ?`, [
      customerId,
    ]);
    await trx.raw(
      `update customer_email_confirmation
          set email = null, confirmed_at = null, source = null, holder_email = null,
              token_hash = null, token_email = null, token_expires_at = null, updated_at = now()
        where customer_id = ?`,
      [customerId],
    );
    const { ids, at } = await signOutEverywhere(trx, customerId);
    await dropPendingEmailChange(trx, customerId);
    await trx.raw(`delete from auth_password_reset_token where auth_identity_id = ?`, [
      login.auth_identity_id,
    ]);
    // This does all that an unfinished reset still had to do, so its mark goes too.
    await trx.raw(
      `update provider_identity
          set provider_metadata = (coalesce(provider_metadata, '{}'::jsonb) - ?::text) || ?::jsonb,
              updated_at = now()
        where id = ?`,
      [
        RESET_UNFINISHED,
        JSON.stringify({ password: unknown, password_updated_at: at }),
        login.provider_identity_id,
      ],
    );
    const others = ids.filter((id) => id !== login.auth_identity_id);
    await deleteLogins(trx, others);
    await recordAuditInTransaction(trx, {
      actor: { user_id: null, role: null },
      action: "customer.email_removed",
      entity_type: "customer",
      entity_id: customerId,
      after: { fields: ["email", "password"], reason: "not_the_customer" },
    });
    return ids;
  });
  forgetRevocation(ids);
}

/**
 * Confirms an email change. `session` is the caller's own sign-in, when it has one: if it is the
 * same customer, a fresh token comes back so that browser stays signed in; every other session of
 * the customer is signed out.
 */
export async function confirmCustomerEmailChange(
  scope: MedusaContainer,
  token: string,
  session?: { actor_id?: string; auth_identity_id?: string; auth_provider?: string },
  phone?: string,
): Promise<{ ok: true; token?: string }> {
  const byStaff = isStaffLink(token);
  if (byStaff) await checkStaffLink(scope, token, phone);
  const invalid = () =>
    new CustomerCredentialsError("invalid_token", 400, byStaff ? REFUSED_STAFF_LINK : INVALID_LINK);
  let done: {
    customerId: string;
    oldEmail: string | null;
    locale: "en" | "bn";
    ids: string[];
    stamp: number;
  };
  try {
    done = await pgOf(scope).transaction(async (trx) => {
      // The customer first, then the link: the order an erase takes them in too
      // (personal-data.ts). The link is read again under its own lock, so it works once.
      const live = `token_hash = ? and consumed_at is null and expires_at > now()
            and deleted_at is null`;
      const { rows: seen } = await trx.raw(
        `select customer_id from email_change_token where ${live}`,
        [hashToken(token)],
      );
      if (!seen.length) throw invalid();
      const { rows: found } = await trx.raw(
        `select email from customer where id = ? and deleted_at is null for update`,
        [seen[0]!.customer_id],
      );
      // A reset that is still to be finished ends this link.
      if ((await loginsOf(trx, seen[0]!.customer_id as string)).some((l) => l.reset_unfinished)) {
        throw invalid();
      }
      const { rows } = await trx.raw(
        `update email_change_token set consumed_at = now(), updated_at = now()
          where ${live}
          returning customer_id, old_email, new_email, locale`,
        [hashToken(token)],
      );
      const row = rows[0] as
        | { customer_id: string; old_email: string | null; new_email: string; locale: string }
        | undefined;
      if (!row || !found.length) throw invalid();
      const current = typeof found[0]!.email === "string" ? found[0]!.email.toLowerCase() : null;
      if (current !== row.old_email) throw invalid();
      if (await emailTaken(trx, row.new_email, row.customer_id)) {
        throw new CustomerCredentialsError("email_in_use", 409, EMAIL_UNUSABLE);
      }
      await trx.raw(`update customer set email = ?, updated_at = now() where id = ?`, [
        row.new_email,
        row.customer_id,
      ]);
      // The link was opened in the new address's inbox: that address is confirmed (issue 1588).
      // Opened while signed in to this account: confirmed by its holder (issue 2112).
      await markEmailConfirmed(
        trx,
        row.customer_id,
        row.new_email,
        "email_change",
        session?.actor_id === row.customer_id,
      );
      const { ids, stamp } = await signOutEverywhere(trx, row.customer_id);
      await audit(
        trx,
        row.customer_id,
        "customer.email_changed",
        byStaff ? { started_by: "staff" } : {},
      );
      return {
        customerId: row.customer_id,
        oldEmail: row.old_email,
        locale: row.locale === "bn" ? ("bn" as const) : ("en" as const),
        ids,
        stamp,
      };
    });
  } catch (err) {
    // Two customers confirming the same address at once: the unique index refuses the second.
    if ((err as { code?: string }).code === "23505") {
      throw new CustomerCredentialsError("email_in_use", 409, EMAIL_UNUSABLE);
    }
    throw err;
  }
  forgetRevocation(done.ids);

  if (done.oldEmail) {
    try {
      const emailConfig = await scope
        .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
        .getConfig("email");
      if (emailConfig) {
        const store = await storeInfo(scope, done.locale);
        await sendBrevoEmail(emailConfig.values as unknown as BrevoConfig, {
          to: [{ email: done.oldEmail }],
          ...renderEmailChangeNotice(done.locale, { store, stage: "completed" }),
          tags: ["customer-email-change-done"],
        });
      }
    } catch (err) {
      scope
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`customer email-change completion notice failed: ${(err as Error).message}`);
    }
  }

  if (session?.actor_id === done.customerId && session.auth_identity_id) {
    await untilStamp(done.stamp);
    return {
      ok: true,
      token: await freshToken(scope, session.auth_identity_id, session.auth_provider),
    };
  }
  return { ok: true };
}
