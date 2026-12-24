import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { EMAIL_TOPICS, type EmailTopic } from "../modules/email-change/models/email-opt-out";
import { emailConfirmation } from "./email-confirmation";
import { revalidateWaitingCount } from "./waiting-count";

/**
 * Stopping review and alert emails (issues 1738, 1718): one row in `email_opt_out` per address
 * and topic. Order, parcel, password and quote emails never read it.
 *
 * Two ways to change it, and nobody else can:
 * - the link in such an email. Its token names the order or alert the email was about and is
 *   signed together with the address it went to, so it works without signing in and shows
 *   neither the address nor an account. Opening the link changes nothing: the page posts the
 *   token (`POST /store/email-opt-out`), and so does the mail app's own unsubscribe button
 *   (RFC 8058) through the storefront;
 * - the account page, while the account's email is confirmed.
 */

/** What an email with a stop link was about; the token carries the letter and the row's id. */
const REFS = {
  o: { topic: "reviews", table: '"order"' },
  s: { topic: "alerts", table: "stock_alert" },
  p: { topic: "alerts", table: "price_alert" },
} as const satisfies Record<string, { topic: EmailTopic; table: string }>;
export type StopRef = keyof typeof REFS;

const TOKEN = /^([osp])\.([A-Za-z0-9_]{1,64})\.([A-Za-z0-9_-]{43})$/;

export const EmailOptOutBody = z
  .object({ token: z.string().max(200), action: z.enum(["stop", "start"]) })
  .strict();
export type EmailOptOutBody = z.infer<typeof EmailOptOutBody>;

export const EmailPreferenceBody = z
  .object({ topic: z.enum(EMAIL_TOPICS), receive: z.boolean() })
  .strict();
export type EmailPreferenceBody = z.infer<typeof EmailPreferenceBody>;

type Row = Record<string, unknown>;
type Trx = { raw(sql: string, bindings?: unknown[]): Promise<{ rows: Row[] }> };
type Pg = Trx & { transaction<T>(fn: (trx: Trx) => Promise<T>): Promise<T> };
const pgOf = (scope: MedusaContainer) =>
  scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

const normal = (email: string) => email.trim().toLowerCase();

/**
 * Plain SHA-256, not keyed: see models/email-opt-out.ts. The only place an address is hashed:
 * look-ups call this, never a hash in SQL, whose trimming and lower case could differ.
 */
export const emailHash = (email: string) =>
  createHash("sha256").update(normal(email)).digest("hex");

/**
 * Own subkey of COOKIE_SECRET (required in production by medusa-config.ts). After the secret is
 * rotated old links answer `invalid_token`; stops that were already asked for do not depend on
 * it. Restarting then needs an account with the address confirmed: staff cannot do it.
 */
const mac = (ref: string, id: string, email: string) =>
  createHmac(
    "sha256",
    createHmac("sha256", process.env.COOKIE_SECRET || "local-dev-only")
      .update("technova:email-opt-out:v1")
      .digest(),
  )
    .update(`${ref}.${id}.${normal(email)}`)
    .digest("base64url");

/** The token for an email to `email` about order `o`, stock alert `s` or price alert `p`. */
export const stopToken = (ref: StopRef, id: string, email: string) =>
  `${ref}.${id}.${mac(ref, id, email)}`;

/** The topic and address of a token, or null: malformed, not ours, or the address has changed. */
async function readToken(db: Trx, token: string) {
  const m = TOKEN.exec(token);
  if (!m) return null;
  const { topic, table } = REFS[m[1] as StopRef];
  const { rows } = await db.raw(`select email from ${table} where id = ? and deleted_at is null`, [
    m[2]!,
  ]);
  const email = rows[0]?.email;
  if (typeof email !== "string" || !email) return null;
  const expected = Buffer.from(mac(m[1]!, m[2]!, email));
  return timingSafeEqual(expected, Buffer.from(m[3]!)) ? { topic, email } : null;
}

/**
 * Stops or restarts one topic for an address; the same call twice changes nothing more. Stopping
 * alerts also cancels the guest alerts waiting with this address (restarting does not bring them
 * back). An account's own alerts stay: its owner manages them on the account page.
 */
async function setReceive(
  scope: MedusaContainer,
  email: string,
  topic: EmailTopic,
  receive: boolean,
) {
  const hash = emailHash(email);
  if (receive) {
    await pgOf(scope).raw(
      `delete from email_opt_out where email_hash = ? and topic = ? and deleted_at is null`,
      [hash, topic],
    );
    return;
  }
  const products = await pgOf(scope).transaction(async (trx) => {
    await trx.raw(
      `insert into email_opt_out (id, email_hash, topic) values (?, ?, ?)
       on conflict (email_hash, topic) where deleted_at is null do nothing`,
      [generateEntityId(undefined, "emout"), hash, topic],
    );
    if (topic !== "alerts") return [];
    const cancel = (table: string) =>
      trx.raw(
        `update ${table} set status = 'cancelled', updated_at = now()
          where customer_id is null and status = 'active' and deleted_at is null
            and lower(email) = ?
        returning product_id`,
        [normal(email)],
      );
    // Only stock alerts count as "waiting" on a product page.
    const { rows } = await cancel("stock_alert");
    await cancel("price_alert");
    return rows.map((r) => r.product_id as string);
  });
  await revalidateWaitingCount(scope, products);
}

/** The link's button, or the mail app's unsubscribe. null = the token is not valid. */
export async function applyStopToken(
  scope: MedusaContainer,
  token: string,
  action: "stop" | "start",
): Promise<{ topic: EmailTopic } | null> {
  const found = await readToken(pgOf(scope), token);
  if (!found) return null;
  await setReceive(scope, found.email, found.topic, action === "start");
  return { topic: found.topic };
}

export type EmailPreferences =
  { confirmed: false } | { confirmed: true; topics: Record<EmailTopic, boolean> };

/**
 * What the account's email receives. Only for a confirmed email: anyone can register with someone
 * else's address, and must not learn or change what its owner stopped.
 */
export async function emailPreferences(
  scope: MedusaContainer,
  customerId: string,
): Promise<EmailPreferences> {
  const { email, confirmed } = await emailConfirmation(scope, customerId);
  if (!email || !confirmed) return { confirmed: false };
  const { rows } = await pgOf(scope).raw(
    `select topic from email_opt_out where email_hash = ? and deleted_at is null`,
    [emailHash(email)],
  );
  const stopped = new Set(rows.map((r) => r.topic));
  return {
    confirmed: true,
    topics: { reviews: !stopped.has("reviews"), alerts: !stopped.has("alerts") },
  };
}

/** Sets one topic for the account's confirmed email. `confirmed: false` = nothing changed. */
export async function setEmailPreference(
  scope: MedusaContainer,
  customerId: string,
  { topic, receive }: EmailPreferenceBody,
): Promise<EmailPreferences> {
  const { email, confirmed } = await emailConfirmation(scope, customerId);
  if (!email || !confirmed) return { confirmed: false };
  await setReceive(scope, email, topic, receive);
  return emailPreferences(scope, customerId);
}
