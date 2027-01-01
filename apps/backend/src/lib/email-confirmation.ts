import { createHash, randomBytes } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import type { EmailConfirmSource } from "../modules/email-change/models/customer-email-confirmation";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";
import { recordAuditInTransaction } from "./audit/record";
import { linkLocale } from "./bangla-site";
import { normalizeBdMobile } from "./bd-mobile";
import { sendBrevoEmail, type BrevoConfig } from "./email/brevo";
import { storeInfo } from "./email/order-emails";
import { renderEmailAddressConfirm } from "./email/templates";
import { digest, hit, unhit } from "./rate-limit";
import { failureOf } from "./db-failure";

/**
 * The confirmed flag of a customer's email (issue 1588, from the security review of PR 1575).
 *
 * An email typed at registration is not checked, so an account could point "send it to my own
 * email" at someone else. Quote emails and the price and stock alerts of an account are sent only
 * once its email is confirmed. Order emails are not gated: the customer placed the order.
 *
 * The flag is a row in `customer_email_confirmation` holding the address that was confirmed. It
 * is true only while the customer's email is still that address, so every way of changing the
 * email resets it. It becomes true by:
 * - a Google sign-in whose verified address is the account's email (lib/google-customer.ts);
 * - the email-change link (issue 789; lib/customer-credentials.ts);
 * - the confirm-your-email link below: sent on registration and on request, a random token in the
 *   link's fragment, only its SHA-256 stored, one use, `EMAIL_CONFIRM_TTL_SECONDS`; a new link
 *   replaces the pending one; at most `EMAIL_CONFIRM_MAX_PER_ADDRESS` links to one address a day,
 *   whichever account asks;
 * - the one-time migration for customers who had ordered with the address.
 */

export const EMAIL_CONFIRM_TTL_SECONDS = 60 * 60;
export const EMAIL_CONFIRM_MAX_PER_ADDRESS = 3;
const DAY_SECONDS = 86_400;

export const RequestEmailConfirmationBody = z
  .object({ locale: z.enum(["en", "bn"]).optional() })
  .strict();
export type RequestEmailConfirmationBody = z.infer<typeof RequestEmailConfirmationBody>;

export type EmailConfirmationErrorCode =
  "no_email" | "recipient_limit" | "email_unavailable" | "invalid_token";

export class EmailConfirmationError extends Error {
  constructor(
    readonly code: EmailConfirmationErrorCode,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Row = Record<string, unknown>;
type Trx = {
  raw(sql: string, bindings?: unknown[]): Promise<{ rows: Row[]; rowCount?: number | null }>;
};
type Pg = Trx & { transaction<T>(fn: (trx: Trx) => Promise<T>): Promise<T> };

const pgOf = (scope: MedusaContainer) =>
  scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const lower = (email: unknown) => (typeof email === "string" ? email.trim().toLowerCase() : "");

/** SQL condition: the customer whose id is the expression `ref` has a confirmed email now. */
export const confirmedCustomerSql = (ref: string) => `exists (
  select 1 from customer_email_confirmation ec join customer cc on cc.id = ec.customer_id
   where ec.customer_id = ${ref} and ec.deleted_at is null and ec.confirmed_at is not null
     and cc.deleted_at is null and lower(cc.email) = ec.email)`;

/**
 * SQL condition: the customer `ref` confirmed their email as the account's holder (issue 2112):
 * the confirm or email-change link was opened while signed in to this account, or Google gave the
 * address at a sign-in. Orders placed without signing in join the account only then
 * (lib/order-join.ts).
 */
export const holderConfirmedSql = (ref: string) => `exists (
  select 1 from customer_email_confirmation ec join customer cc on cc.id = ec.customer_id
   where ec.customer_id = ${ref} and ec.deleted_at is null and ec.confirmed_at is not null
     and cc.deleted_at is null and lower(cc.email) = ec.email and ec.holder_email = ec.email)`;

/**
 * Records that `email` is confirmed for the customer. `db` is the PG connection or a transaction
 * of it. A pending link is dropped. `holder`: the account's holder confirmed it (see
 * `holderConfirmedSql`). Marking the same address again writes nothing, except a holder's
 * confirmation the row does not have yet: only that is added then. Without `holder`, what the
 * holder confirmed stays while it is for this address, and goes when it is for another one.
 */
export async function markEmailConfirmed(
  db: Trx,
  customerId: string,
  email: string,
  source: EmailConfirmSource,
  holder = false,
) {
  const fresh = `(e.email is distinct from excluded.email or e.confirmed_at is null)`;
  await db.raw(
    `insert into customer_email_confirmation as e
       (id, customer_id, email, confirmed_at, source, holder_email)
     values (?, ?, ?, now(), ?, ?)
     on conflict (customer_id) where deleted_at is null do update
        set email = excluded.email,
            confirmed_at = case when ${fresh} then now() else e.confirmed_at end,
            source = case when ${fresh} then excluded.source else e.source end,
            holder_email = coalesce(excluded.holder_email,
              case when e.holder_email = excluded.email then e.holder_email end),
            token_hash = null, token_email = null, token_expires_at = null, updated_at = now()
      where ${fresh}
         or (excluded.holder_email is not null
             and e.holder_email is distinct from excluded.holder_email)`,
    [
      generateEntityId(undefined, "emconf"),
      customerId,
      lower(email),
      source,
      holder ? lower(email) : null,
    ],
  );
}

/** For other modules' code that has only the container. */
export const confirmCustomerEmail = (
  scope: MedusaContainer,
  customerId: string,
  email: string,
  source: EmailConfirmSource,
  holder = false,
) => markEmailConfirmed(pgOf(scope), customerId, email, source, holder);

/** The customer's email, whether it is confirmed, and whether by the account's holder. */
export async function emailConfirmation(
  scope: MedusaContainer,
  customerId: string,
): Promise<{ email: string | null; confirmed: boolean; holder: boolean }> {
  const { rows } = await pgOf(scope).raw(
    `select c.email, ${confirmedCustomerSql("c.id")} as confirmed,
            ${holderConfirmedSql("c.id")} as holder
       from customer c where c.id = ? and c.deleted_at is null`,
    [customerId],
  );
  const email = typeof rows[0]?.email === "string" && rows[0].email ? rows[0].email : null;
  return {
    email,
    confirmed: !!email && rows[0]?.confirmed === true,
    holder: !!email && rows[0]?.holder === true,
  };
}

export const emailConfirmed = async (scope: MedusaContainer, customerId: string) =>
  (await emailConfirmation(scope, customerId)).confirmed;

/** The confirmed email (lower case) of each account among these alerts; others have no entry. */
export async function confirmedEmails(
  scope: MedusaContainer,
  alerts: { customer_id?: string | null }[],
): Promise<Map<string, string>> {
  const ids = [...new Set(alerts.map((a) => a.customer_id).filter((id): id is string => !!id))];
  if (!ids.length) return new Map();
  const { rows } = await pgOf(scope).raw(
    `select c.id, lower(c.email) as email from customer c
      where c.id = any(?) and c.deleted_at is null and ${confirmedCustomerSql("c.id")}`,
    [ids],
  );
  return new Map(rows.map((r) => [r.id as string, r.email as string]));
}

/**
 * The alert send gate, asked again after the hand-over (lib/alert-emails.ts) and right before the
 * email goes out. A guest's alert (no `customer_id`) is not held. An account's alert may be sent
 * only to that account's confirmed address.
 */
export async function sendableAlerts<T extends { customer_id?: string | null; email: string }>(
  scope: MedusaContainer,
  alerts: T[],
): Promise<T[]> {
  const confirmed = await confirmedEmails(scope, alerts);
  return alerts.filter((a) => !a.customer_id || confirmed.get(a.customer_id) === lower(a.email));
}

const linkKey = (address: string) => `rl:email-confirm:to:${digest(address)}`;

/**
 * Counts one link to `address` (lower case). False once the address has had its links for the
 * day, whichever account or staff member asked.
 */
export const takeEmailLink = async (address: string) =>
  (await hit(linkKey(address), DAY_SECONDS)) <= EMAIL_CONFIRM_MAX_PER_ADDRESS;

/** The link was not sent: the count is given back. */
export const giveBackEmailLink = (address: string) => unhit(linkKey(address));

const unavailable = () =>
  new EmailConfirmationError(
    "email_unavailable",
    503,
    "Email confirmation is temporarily unavailable.",
  );

/** The account's mobile number for an email to an unproven address, "017******01"; or null. */
async function maskedMobile(scope: MedusaContainer, customerId: string) {
  const { rows } = await pgOf(scope).raw(`select phone from customer where id = ?`, [customerId]);
  const mobile = normalizeBdMobile(typeof rows[0]?.phone === "string" ? rows[0].phone : "");
  return mobile ? `${mobile.slice(0, 3)}******${mobile.slice(-2)}` : null;
}

/**
 * Emails the customer a link that confirms their account email. `confirmed` when it already is,
 * by the account's holder (nothing is sent); an address confirmed in another way gets the link,
 * so the holder can confirm it while signed in. 409 `no_email` without an email on the account;
 * 429 `recipient_limit` when the address has had its links for the day; 503 `email_unavailable`
 * when no email can be sent.
 */
export async function sendEmailConfirmation(
  scope: MedusaContainer,
  customerId: string,
  locale: "en" | "bn",
): Promise<{ status: "sent" | "confirmed" }> {
  const { email, confirmed, holder } = await emailConfirmation(scope, customerId);
  if (!email) {
    throw new EmailConfirmationError(
      "no_email",
      409,
      "Add an email address to your account first.",
    );
  }
  if (confirmed && holder) return { status: "confirmed" };

  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  if (!process.env.STOREFRONT_URL && process.env.NODE_ENV === "production") {
    logger.error("customer email confirmation: STOREFRONT_URL is not set; no link sent");
    throw unavailable();
  }
  const emailConfig = await scope
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig("email");
  if (!emailConfig) {
    logger.warn("customer email confirmation: email connector is not configured");
    throw unavailable();
  }

  // Per address, not per account: the address is not known to be the account holder's yet.
  const address = lower(email);
  if (!(await takeEmailLink(address))) {
    throw new EmailConfirmationError("recipient_limit", 429, "Too many requests. Try later.");
  }

  try {
    const token = randomBytes(32).toString("base64url");
    // Only the latest link works.
    await pgOf(scope).raw(
      `insert into customer_email_confirmation
         (id, customer_id, token_hash, token_email, token_expires_at)
       values (?, ?, ?, ?, now() + make_interval(secs => ?))
       on conflict (customer_id) where deleted_at is null do update
          set token_hash = excluded.token_hash, token_email = excluded.token_email,
              token_expires_at = excluded.token_expires_at, updated_at = now()`,
      [
        generateEntityId(undefined, "emconf"),
        customerId,
        hashToken(token),
        address,
        EMAIL_CONFIRM_TTL_SECONDS,
      ],
    );

    const store = await storeInfo(scope, locale);
    const path = (await linkLocale(scope, locale)) === "bn" ? "/bn" : "";
    // The token goes in the fragment, as for an email change: it never reaches a server log or a
    // referrer, and the same page posts it (POST /store/customers/email-confirm).
    const url = `${store.url}${path}/account/confirm-email#token=${token}`;
    await sendBrevoEmail(emailConfig.values as unknown as BrevoConfig, {
      to: [{ email: address }],
      ...renderEmailAddressConfirm(locale, {
        store,
        confirm_url: url,
        ttl_minutes: EMAIL_CONFIRM_TTL_SECONDS / 60,
        mobile: await maskedMobile(scope, customerId),
      }),
      tags: ["customer-email-confirm"],
    });
  } catch (err) {
    // Nothing went out: the count is given back. Brevo's error carries no address or key
    // (brevo.ts).
    logger.warn(`customer email confirmation: link not sent: ${failureOf(err)}`);
    await giveBackEmailLink(address);
    throw unavailable();
  }
  return { status: "sent" };
}

/**
 * Completes a confirm-your-email link: one conditional read under a lock, so a token works once.
 * The link confirms the address it was sent to; if the account's email is no longer that
 * address, it is refused. Any refusal is the same 400 `invalid_token`.
 * `actorId`: the customer the request is signed in as, if any. Only when that is the link's own
 * customer does the address count as confirmed by the account's holder (`holder` in the answer);
 * a link opened anywhere else adds nothing to it.
 */
export async function completeEmailConfirmation(
  scope: MedusaContainer,
  token: string,
  actorId?: string,
): Promise<{ ok: true; holder: boolean; customerId: string }> {
  const invalid = () =>
    new EmailConfirmationError(
      "invalid_token",
      400,
      "This confirmation link is invalid or has expired.",
    );
  return pgOf(scope).transaction(async (trx) => {
    // The customer row is locked first, as an email change does (customer-credentials.ts), so the
    // two cannot deadlock; the token is then read again under its own lock.
    const pending = `select id, customer_id, token_email from customer_email_confirmation
        where token_hash = ? and token_expires_at > now() and deleted_at is null`;
    const { rows: seen } = await trx.raw(pending, [hashToken(token)]);
    if (!seen.length) throw invalid();
    const { rows: found } = await trx.raw(
      `select email from customer
        where id = ? and has_account = true and deleted_at is null for update`,
      [seen[0]!.customer_id],
    );
    const { rows } = await trx.raw(`${pending} for update`, [hashToken(token)]);
    const row = rows[0] as { id: string; customer_id: string; token_email: string } | undefined;
    if (!row) throw invalid();
    if (!found.length || lower(found[0]!.email) !== row.token_email) throw invalid();
    const holder = !!actorId && actorId === row.customer_id;
    await trx.raw(
      `update customer_email_confirmation
          set email = token_email, confirmed_at = now(), source = 'link',
              holder_email = case when ? or holder_email = token_email then token_email end,
              token_hash = null, token_email = null, token_expires_at = null, updated_at = now()
        where id = ?`,
      [holder, row.id],
    );
    // As for the other credential changes: field names only, no IP or user agent.
    await recordAuditInTransaction(trx, {
      actor: { user_id: null, role: "customer", ip: null, user_agent: null },
      action: "customer.email_confirmed",
      entity_type: "customer",
      entity_id: row.customer_id,
      after: { fields: ["email"] },
    });
    return { ok: true as const, holder, customerId: row.customer_id };
  });
}
