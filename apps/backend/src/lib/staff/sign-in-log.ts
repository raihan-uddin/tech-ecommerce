import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId, Modules } from "@medusajs/framework/utils";
import { hit } from "../rate-limit";
import { pgOf, type Pg } from "./login-lockout";
import { beforeAnswer, staffClock } from "./login-settings";
import { isSwitchedOff } from "./switched-off";

/**
 * The staff sign-in log (issue 288), table `staff_sign_in_log`: `auth.login`,
 * `auth.login_failed`, `auth.lockout`, `auth.password_reset_requested`,
 * `auth.password_reset_completed`, `auth.session_expired`.
 *
 * Its own table, not the activity log (`audit_entry`): that one is append-only, hash-chained and
 * kept for ever, and the app's database role cannot delete from it. These rows hold the client
 * address and browser of anyone who submits the admin sign-in or "Forgot password" form, so they
 * are deleted after `SIGN_IN_LOG_DAYS` (lead decision, 24 Dec 2026). Never a password, a link, a
 * token or an email address: the staff user id, else the keyed hash of the address typed.
 */
export const SIGN_IN_LOG_DAYS = 180;

export type SignInAction =
  | "auth.login"
  | "auth.login_failed"
  | "auth.lockout"
  | "auth.password_reset_requested"
  | "auth.password_reset_completed"
  | "auth.session_expired";

/**
 * At most `SIGN_IN_LOG_HOURLY_CAP` rows are written per counter in a clock hour, for the whole
 * shop. Separate counters, so none can push out the rows of another:
 * - every row without a staff user, whatever its action, shares one (`NO_STAFF_USER`): anyone can
 *   cause those, also `auth.login` (a login registered without an invite) and `auth.lockout`;
 * - failed sign-ins of a staff account, a counter for each account;
 * - reset links asked for by staff accounts.
 * The other rows of a staff account (sign-in, lock, reset link used, session run out) are always
 * written.
 */
const CAPPED: SignInAction[] = ["auth.login_failed", "auth.password_reset_requested"];
export const NO_STAFF_USER = "no_staff_user";
export const SIGN_IN_LOG_HOURLY_CAP = 100;
/**
 * One row per counter and hour says how many were left out (`detail`: "auth.login_failed 12"; the
 * staff user when the counter is that account's).
 */
export const LEFT_OUT = "auth.entries_left_out";

type Counter = { name: string; userId: string | null };

/** The counter a row goes through, or null when it is always written. */
function counterOf(action: SignInAction, userId: string | null): Counter | null {
  if (!userId) return { name: NO_STAFF_USER, userId };
  if (!CAPPED.includes(action)) return null;
  return { name: action, userId: action === "auth.login_failed" ? userId : null };
}
const keyOf = (c: Counter, hour: string) => [c.name, c.userId, hour].filter(Boolean).join("_");

/**
 * Rows with a counter that wait to be written; from here on such a row is only counted as left
 * out. The rows that are always written neither count here nor are left out.
 */
export const SIGN_IN_LOG_MAX_WAITING = 1000;
/** How often the numbers of left-out rows are written. */
const LEFT_OUT_EVERY_MS = 10_000;

type LeftOut = { counter: Counter; hour: string; at: number; n: number; scope: MedusaContainer };
/** Left-out rows not yet in the table, per counter and hour. */
const leftOut = new Map<string, LeftOut>();
let flushTimer: NodeJS.Timeout | null = null;

let waiting = 0;
let full = false;
let lastWrite: Promise<void> = Promise.resolve();

/** Resolves when every row and number asked for so far is written. */
export async function signInLogWritten() {
  await lastWrite;
  for (const entry of leftOut.values()) enqueue(entry.scope, LEFT_OUT, () => writeLeftOut(entry));
  await lastWrite;
}

let answeredWork: Promise<unknown> = Promise.resolve();
/** Work that goes on after its answer was sent: a stopping server waits for it. Must not fail. */
export function afterAnswer(work: Promise<void>) {
  // The results are dropped: they would pile up for as long as the server runs.
  answeredWork = Promise.all([answeredWork, work]).then(() => undefined);
}
/** Resolves when all work handed to `afterAnswer` so far is done (for tests). */
export const answeredWorkDone = () => answeredWork;

/** How long a stopping server waits for both (Docker ends it 10 s after asking it to stop). */
const STOP_WAIT_MS = 5000;

/**
 * Finishes the work after answers and writes the waiting rows and numbers before the server
 * stops (`staff_rbac` module hook; the server has answered its last request by then). A database
 * that does not answer cannot hold the stop up for long.
 */
export async function signInLogBeforeStop(waitMs = STOP_WAIT_MS) {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<void>((done) => (timer = setTimeout(done, waitMs)));
  // The rows that wait now do not wait for that work: it may be stuck.
  const written = Promise.all([signInLogWritten(), answeredWork.then(signInLogWritten)]);
  await Promise.race([written, late]);
  clearTimeout(timer);
}

/**
 * Runs `work` after the work asked for before it. One that fails is logged; the next ones run.
 * `counted`: it counts towards `SIGN_IN_LOG_MAX_WAITING`.
 */
function enqueue(
  scope: MedusaContainer,
  what: string,
  work: () => Promise<unknown>,
  counted = false,
) {
  if (counted) waiting++;
  lastWrite = lastWrite
    .then(work)
    .catch((err: Error & { code?: unknown }) =>
      logError(scope, `sign-in log write failed (${what}): ${err.name} ${err.code ?? "-"}`),
    )
    // Whatever fails above, the next rows are written.
    .catch(() => undefined)
    .then(() => {
      if (counted && --waiting === 0) full = false;
    });
}

/** Never throws: a sign-in must not fail because its error could not be logged. */
function logError(scope: MedusaContainer, message: string) {
  try {
    scope.resolve(ContainerRegistrationKeys.LOGGER).error(`[staff login] ${message}`);
  } catch {
    // Nothing is left to report it to.
  }
}

/** Counts a row that is not written. The number itself is written now and then, not per row. */
function leaveOut(scope: MedusaContainer, counter: Counter, at: number) {
  const hour = hourOf(at);
  const key = keyOf(counter, hour);
  const entry = leftOut.get(key) ?? { counter, hour, at, n: 0, scope };
  entry.n++;
  leftOut.set(key, entry);
  flushTimer ??= setTimeout(() => {
    flushTimer = null;
    for (const e of leftOut.values()) enqueue(e.scope, LEFT_OUT, () => writeLeftOut(e));
  }, LEFT_OUT_EVERY_MS).unref();
}

/** Adds the number to the row of its counter and hour; the first one is an error in the log. */
async function writeLeftOut(entry: LeftOut) {
  const { counter, hour, at, scope, n } = entry;
  if (!n) return;
  const key = keyOf(counter, hour);
  const { rows } = await pgOf(scope).raw(
    `insert into staff_sign_in_log as l (id, action, user_id, detail, created_at)
     values (?, ?, ?, ?, ?)
     on conflict (id) do update
       set detail = split_part(l.detail, ' ', 1) || ' ' ||
                    (split_part(l.detail, ' ', 2)::bigint + ?),
           updated_at = now()
     returning (xmax = 0) as first`,
    [`ssil_left_out_${key}`, LEFT_OUT, counter.userId, `${counter.name} ${n}`, new Date(at), n],
  );
  entry.n -= n; // more may have been left out meanwhile
  if (!entry.n) leftOut.delete(key);
  if ((rows[0] as { first?: unknown } | undefined)?.first) {
    logError(
      scope,
      `more than ${SIGN_IN_LOG_HOURLY_CAP} ${counter.name} entries this hour ` +
        `(${hour} UTC), or too many at once: the rest are only counted`,
    );
  }
}

const hourOf = (at: number) => new Date(at).toISOString().slice(0, 13); // UTC, 2026-12-24T11

/**
 * Logs one row. Nothing waits for it: rows are written one after the other behind the answers, so
 * neither a slow table nor other people's rows can hold one up, and the time of an answer does not
 * depend on the counters, which differ for staff and unknown addresses. A failure is logged (no
 * values) and never fails the request. Rows with a counter are left out while too many wait; the
 * ones that are always written are not.
 */
export function recordSignIn(
  req: MedusaRequest,
  action: SignInAction,
  who: { userId: string | null; emailHash?: string | null; detail?: string | null; at?: number },
): void {
  // Read now: the request may be over when the row is written.
  const { scope } = req;
  const at = who.at ?? staffClock.now();
  const row = [
    generateEntityId(undefined, "ssil"),
    action,
    who.userId,
    who.userId ? null : (who.emailHash ?? null),
    who.detail ?? null,
    req.ip ?? null,
    req.get("user-agent")?.slice(0, 300) ?? null,
    new Date(at),
  ];
  const counter = counterOf(action, who.userId);
  if (counter && waiting >= SIGN_IN_LOG_MAX_WAITING) {
    leaveOut(scope, counter, at);
    if (!full) {
      full = true; // once, until the waiting rows are written
      logError(scope, `sign-in log: ${waiting} rows are waiting, new ones are only counted`);
    }
    return;
  }
  const write = async () => {
    if (counter) {
      const n = await hit(`rl:staff-sign-in-log:${keyOf(counter, hourOf(at))}`, 3600);
      if (n > SIGN_IN_LOG_HOURLY_CAP) return leaveOut(scope, counter, at);
    }
    await pgOf(scope).raw(
      `insert into staff_sign_in_log
         (id, action, user_id, email_hash, detail, ip, user_agent, created_at)
       values (?, ?, ?, ?, ?, ?, ?, ?)`,
      row,
    );
  };
  enqueue(scope, action, write, !!counter);
}

/**
 * POST /auth/mfa/challenges/:id/verify, the second step of a staff sign-in. A code that worked is
 * logged as `auth.login`, a refused one (wrong, or too late) as `auth.login_failed`, both with
 * the detail `two_factor`; a code that worked for a switched-off account (the Developer role is
 * given that way) with `switched_off`. Never the code. Customers are not logged.
 */
export function staffTwoFactorLog(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  beforeAnswer(res, async (body) => {
    const worked = res.statusCode === 200;
    const refused = (body as { type?: unknown } | null)?.type === "not_allowed";
    // Set by core for this route; the token of a pending sign-in names the login, not the user.
    const auth = (req as AuthenticatedMedusaRequest).auth_context;
    if (!(worked || refused) || auth?.actor_type !== "user") return body;
    const [login] = await req.scope
      .resolve(Modules.AUTH)
      .listAuthIdentities({ id: [auth.auth_identity_id] }, { select: ["id", "app_metadata"] });
    const userId = login?.app_metadata?.user_id;
    if (typeof userId === "string") {
      recordSignIn(req, worked ? "auth.login" : "auth.login_failed", {
        userId,
        detail: worked && (await isSwitchedOff(req.scope, userId)) ? "switched_off" : "two_factor",
      });
    }
    return body;
  });
  next();
}

/** Rows deleted per statement, so one run never holds a long lock. */
export const SIGN_IN_LOG_PRUNE_BATCH = 500;

/** Deletes rows older than `SIGN_IN_LOG_DAYS`, in batches. Returns how many. */
export async function pruneSignInLog(pg: Pg, now = Date.now(), batch = SIGN_IN_LOG_PRUNE_BATCH) {
  const cutoff = new Date(now - SIGN_IN_LOG_DAYS * 24 * 3600_000);
  let deleted = 0;
  for (;;) {
    // `deleted_at is null` lets it use the index on created_at, which is partial.
    const { rows } = await pg.raw(
      `delete from staff_sign_in_log
        where id in (
          select id from staff_sign_in_log
           where created_at < ? and deleted_at is null
           order by created_at
           limit ?
             for update skip locked)
       returning id`,
      [cutoff, batch],
    );
    deleted += rows.length;
    if (rows.length < batch) return deleted;
  }
}
