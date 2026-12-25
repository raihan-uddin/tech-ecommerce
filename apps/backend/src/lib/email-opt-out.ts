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
 * - The link in such an email can only STOP. Its token names the order or alert the email was
 *   about and is signed together with the address it went to, so it works without signing in and
 *   shows neither the address nor an account. It never expires, so a forwarded copy must not be
 *   able to turn emails on again. Opening the link changes nothing: the page posts the token
 *   (`POST /store/email-opt-out`), and so does the mail app's own unsubscribe button (RFC 8058)
 *   through the storefront.
 * - Each stop answers with an undo token for a slip of the finger: 15 minutes, and it takes back
 *   only the row that very stop made.
 * - The account page changes it both ways, while the account's email is confirmed. After the 15
 *   minutes that is the only way to turn the emails on again.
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
  .object({ token: z.string().max(200), action: z.enum(["stop", "undo"]) })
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
 * Each purpose has its own subkey of COOKIE_SECRET (required in production by medusa-config.ts),
 * so a stop token can never pass for an undo token.
 */
const sign = (purpose: "stop" | "undo", text: string, secret: string | undefined) =>
  createHmac(
    "sha256",
    createHmac("sha256", secret || "local-dev-only")
      .update(`technova:email-opt-out:${purpose}:v1`)
      .digest(),
  )
    .update(text)
    .digest("base64url");
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(a), Buffer.from(b));
const stopText = (ref: string, id: string, email: string) => `stop.${ref}.${id}.${normal(email)}`;

/** The token for an email to `email` about order `o`, stock alert `s` or price alert `p`. */
export const stopToken = (ref: StopRef, id: string, email: string) =>
  `${ref}.${id}.${sign("stop", stopText(ref, id, email), process.env.COOKIE_SECRET)}`;

/**
 * The secrets a stop link may be signed with: also the one before the last rotation, when the
 * installation keeps it (docs/runbooks/rotate-secrets.md), so links already sent keep working.
 * Nothing else accepts the old one. Stops already asked for depend on no secret.
 */
const stopSecrets = () => [
  process.env.COOKIE_SECRET,
  ...(process.env.COOKIE_SECRET_PREVIOUS ? [process.env.COOKIE_SECRET_PREVIOUS] : []),
];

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
  const text = stopText(m[1]!, m[2]!, email);
  return stopSecrets().some((secret) => same(sign("stop", text, secret), m[3]!))
    ? { topic, email }
    : null;
}

export const UNDO_TTL_SECONDS = 15 * 60;
const UNDO = /^(emout_[A-Za-z0-9]{1,40})\.(\d{10})\.([A-Za-z0-9_-]{43})$/;

/** Takes back the stop that made the row `id`. The same shape whether or not it made one. */
function undoToken(id: string) {
  const text = `${id}.${Math.floor(Date.now() / 1000) + UNDO_TTL_SECONDS}`;
  return `${text}.${sign("undo", text, process.env.COOKIE_SECRET)}`;
}

/**
 * Undoes one stop. false = not our token, or older than 15 minutes. true says nothing about
 * whether a row was removed: an address that had been stopped before stays stopped.
 */
export async function undoStop(scope: MedusaContainer, token: string): Promise<boolean> {
  const m = UNDO.exec(token);
  if (!m || !same(sign("undo", `${m[1]}.${m[2]}`, process.env.COOKIE_SECRET), m[3]!)) return false;
  if (Number(m[2]) * 1000 <= Date.now()) return false;
  await pgOf(scope).raw(`delete from email_opt_out where id = ? and deleted_at is null`, [m[1]!]);
  return true;
}

/**
 * Stops one topic for an address; doing it twice changes nothing more. Stopping alerts also
 * cancels the guest alerts waiting with this address (turning them on again does not bring them
 * back). An account's own alerts stay: its owner manages them on the account page.
 *
 * Returns the id of this stop, for the undo token: no row has it when the address was already
 * stopped. `firm` (chosen in the account, or recorded by staff) takes over a row that is there,
 * so that an undo token from a link can no longer remove it.
 */
async function stop(
  scope: MedusaContainer,
  email: string,
  topic: EmailTopic,
  firm = false,
  id = generateEntityId(undefined, "emout"),
): Promise<string> {
  const products = await pgOf(scope).transaction(async (trx) => {
    await trx.raw(
      `insert into email_opt_out (id, email_hash, topic) values (?, ?, ?)
       on conflict (email_hash, topic) where deleted_at is null
       ${firm ? "do update set id = excluded.id, updated_at = now()" : "do nothing"}`,
      [id, emailHash(email), topic],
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
  return id;
}

/** The link's button, or the mail app's unsubscribe. null = the token is not valid. */
export async function stopByToken(
  scope: MedusaContainer,
  token: string,
): Promise<{ topic: EmailTopic; undo: string } | null> {
  const found = await readToken(pgOf(scope), token);
  if (!found) return null;
  return { topic: found.topic, undo: undoToken(await stop(scope, found.email, found.topic)) };
}

/**
 * Which of these addresses (lower case) stopped a topic. Throws when it cannot be read: the
 * emails then wait and are never sent unchecked. The error is our own, because the database's
 * one would put the hashes in the log.
 */
export async function stoppedEmails(
  scope: MedusaContainer,
  emails: string[],
  topic: EmailTopic,
): Promise<Set<string>> {
  const byHash = new Map(emails.map((e) => [emailHash(e), e]));
  try {
    const { rows } = await pgOf(scope).raw(
      `select email_hash from email_opt_out
        where email_hash = any(?) and topic = ? and deleted_at is null`,
      [[...byHash.keys()], topic],
    );
    return new Set(rows.map((r) => byHash.get(r.email_hash as string)!));
  } catch {
    throw new Error("Could not read whether these addresses stopped these emails");
  }
}

/** The email must not go out any more: nothing is sent and nothing is retried. */
export class EmailStopped extends Error {
  constructor(topic: EmailTopic) {
    super(`${topic} emails are stopped for this address`);
    this.name = "EmailStopped";
  }
}

/**
 * The stop token for an email that is about to go out. Throws EmailStopped when the address
 * stopped the topic, or when its link would not work: the order or alert now has another address.
 */
export async function sendableStopToken(
  scope: MedusaContainer,
  ref: StopRef,
  id: string,
  email: string,
): Promise<string> {
  const { topic } = REFS[ref];
  if ((await stoppedEmails(scope, [email], topic)).size) throw new EmailStopped(topic);
  const token = stopToken(ref, id, email);
  if (!(await readToken(pgOf(scope), token))) throw new EmailStopped(topic);
  return token;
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
  if (receive) {
    await pgOf(scope).raw(
      `delete from email_opt_out where email_hash = ? and topic = ? and deleted_at is null`,
      [emailHash(email), topic],
    );
  } else {
    await stop(scope, email, topic, true);
  }
  return emailPreferences(scope, customerId);
}

/**
 * Staff record that someone asked, by phone or message, for no more of these emails: also for an
 * address without an account. `audit` gets the id of each stop and runs before anything changes:
 * if the activity log cannot be written, nothing is stopped.
 */
export async function stopByStaff(
  scope: MedusaContainer,
  email: string,
  topics: EmailTopic[],
  audit: (id: string, topic: EmailTopic) => Promise<unknown>,
) {
  for (const topic of new Set(topics)) {
    const id = generateEntityId(undefined, "emout");
    await audit(id, topic);
    await stop(scope, email, topic, true, id);
  }
}
