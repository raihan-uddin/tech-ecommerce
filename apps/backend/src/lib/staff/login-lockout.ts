import { scrypt } from "node:crypto";
import { promisify } from "node:util";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId, Modules } from "@medusajs/framework/utils";
import { recordAuditWithRetry } from "../audit/record";
import { digest, networkKey } from "../rate-limit";
import { beforeAnswer, staffClock, staffLoginSettings } from "./login-settings";

/**
 * Staff sign-in lockout (issue 288; owner decision 24 Dec 2026).
 *
 * Wrong passwords are counted per account and network (IPv4 /24, IPv6 /64, from the client
 * address the rate limiter trusts, `req.ip`) and per account over all networks. Reaching
 * `lock_network_failures` (5) inside `lock_minutes` (15) locks that account for that network;
 * reaching `lock_account_failures` (50) locks it for every network. A lock lasts `lock_minutes`.
 * So someone guessing from one place cannot lock a staff member out, and a spread-out attack is
 * still slowed.
 *
 * Nothing in the answer tells a locked account from a wrong password or an unknown address:
 * - the account is the keyed hash of the trimmed, lower-cased email, counted whether or not an
 *   account has it (so there is no lookup to time);
 * - a locked sign-in still runs the password check and then gets core's own 401;
 * - an address with no account costs the same scrypt work as a wrong password.
 * Attempts made while locked are not counted, so they cannot extend the lock.
 */

export const ALL_NETWORKS = "*";
/** Core's answer to a wrong email or password; a locked sign-in gets exactly this. */
export const REFUSED = { type: "unauthorized", message: "Invalid email or password" };

type Row = Record<string, unknown>;
export type Pg = { raw(sql: string, bindings: unknown[]): Promise<{ rows: Row[] }> };
export const pgOf = (scope: MedusaContainer) =>
  scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

/**
 * The account a sign-in is counted on: the keyed hash of the trimmed, lower-cased email, never
 * the email itself. infra/scripts/clear-staff-lock.sh computes the same value.
 */
export const accountKey = (email: string) => digest(email.trim().toLowerCase());

/** When the lock on `account` for `network` (its own or the all-networks one) ends, if locked. */
export async function lockedUntil(pg: Pg, account: string, network: string, now: number) {
  const { rows } = await pg.raw(
    `select max(locked_until) as until from staff_login_lock
      where account_key = ? and network in (?, ?) and locked_until > ? and deleted_at is null`,
    [account, network, ALL_NETWORKS, new Date(now)],
  );
  return (rows[0]?.until as Date | null | undefined) ?? null;
}

/**
 * Counts one wrong password on a row (atomic) and locks it at `threshold`. Returns the lock's
 * end when this failure is the one that set it, else null.
 */
async function countFailure(
  pg: Pg,
  account: string,
  network: string,
  threshold: number,
  minutes: number,
  now: number,
): Promise<Date | null> {
  const at = new Date(now);
  const windowStart = new Date(now - minutes * 60_000);
  const { rows } = await pg.raw(
    `insert into staff_login_lock as l
       (id, account_key, network, failures, window_started_at, created_at, updated_at)
     values (?, ?, ?, 1, ?, ?, ?)
     on conflict (account_key, network) where deleted_at is null do update set
       failures = case when l.window_started_at <= ? then 1 else l.failures + 1 end,
       window_started_at =
         case when l.window_started_at <= ? then excluded.window_started_at
              else l.window_started_at end,
       updated_at = excluded.updated_at
     returning id, failures`,
    [generateEntityId(undefined, "sllock"), account, network, at, at, at, windowStart, windowStart],
  );
  if (Number(rows[0]!.failures) < threshold) return null;
  const until = new Date(now + minutes * 60_000);
  const locked = await pg.raw(
    `update staff_login_lock set locked_until = ?, updated_at = ?
      where id = ? and (locked_until is null or locked_until <= ?) returning id`,
    [until, at, rows[0]!.id, at],
  );
  return locked.rows.length ? until : null;
}

/**
 * Counts one wrong password for the account on its network and on all networks. Returns the
 * locks this failure set (their end), if any.
 */
export async function recordFailure(
  pg: Pg,
  account: string,
  network: string,
  rules: { lock_network_failures: number; lock_account_failures: number; lock_minutes: number },
  now: number,
) {
  const minutes = rules.lock_minutes;
  return {
    network: await countFailure(pg, account, network, rules.lock_network_failures, minutes, now),
    account: await countFailure(
      pg,
      account,
      ALL_NETWORKS,
      rules.lock_account_failures,
      minutes,
      now,
    ),
  };
}

/** A sign-in that worked: this network's count and the all-networks count start again. */
export async function clearFailures(pg: Pg, account: string, network: string) {
  await pg.raw(`delete from staff_login_lock where account_key = ? and network in (?, ?)`, [
    account,
    network,
    ALL_NETWORKS,
  ]);
}

export type AccountLock = { locked_until: Date; everywhere: boolean };

/** The running locks of each account in `accounts` (Roles & staff). */
export async function locksOf(pg: Pg, accounts: string[], now: number) {
  const locks = new Map<string, AccountLock>();
  if (!accounts.length) return locks;
  const { rows } = await pg.raw(
    `select account_key, network, locked_until from staff_login_lock
      where account_key = any(?) and locked_until > ? and deleted_at is null`,
    [accounts, new Date(now)],
  );
  for (const r of rows) {
    const key = r.account_key as string;
    const until = r.locked_until as Date;
    const had = locks.get(key);
    locks.set(key, {
      locked_until: had && had.locked_until > until ? had.locked_until : until,
      everywhere: !!had?.everywhere || r.network === ALL_NETWORKS,
    });
  }
  return locks;
}

export type LockRow = {
  id: string;
  network: string;
  failures: number;
  window_started_at: Date;
  locked_until: Date | null;
};

/** Owner unlock: removes every count and lock of the account and returns what was there. */
export async function removeLocks(pg: Pg, account: string): Promise<LockRow[]> {
  const { rows } = await pg.raw(
    `delete from staff_login_lock where account_key = ?
     returning id, network, failures, window_started_at, locked_until`,
    [account],
  );
  return rows as unknown as LockRow[];
}

/** Puts back what `removeLocks` took (the unlock could not be recorded). */
export async function restoreLocks(pg: Pg, account: string, rows: LockRow[]) {
  for (const r of rows) {
    await pg.raw(
      `insert into staff_login_lock
         (id, account_key, network, failures, window_started_at, locked_until)
       values (?, ?, ?, ?, ?, ?)
       on conflict (account_key, network) where deleted_at is null do nothing`,
      [r.id, account, r.network, r.failures, r.window_started_at, r.locked_until],
    );
  }
}

/** Counts and locks that ended more than a day ago (job `prune-staff-login-locks`). */
export async function pruneLocks(pg: Pg, now = Date.now()) {
  const before = new Date(now - 24 * 3600_000);
  await pg.raw(
    `delete from staff_login_lock
      where updated_at < ? and (locked_until is null or locked_until < ?)`,
    [before, before],
  );
}

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: string,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/**
 * The scrypt work of one emailpass password check (N = 2^15, r = 8, p = 1), result unused. On
 * an object so a test can see that it ran, without timing anything.
 */
export const equaliser = {
  async burnPasswordCheck(password: string) {
    await scryptAsync(password, "timing-equaliser", 64, {
      N: 2 ** 15,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    });
  },
};

/** The staff user with this sign-in email (as typed), if any. */
export async function userIdOf(scope: MedusaContainer, email: string) {
  const [user] = await scope
    .resolve(Modules.USER)
    .listUsers({ email: email.trim().toLowerCase() }, { select: ["id"], take: 1 });
  return user?.id ?? null;
}

/**
 * POST /auth/user/emailpass. Runs before core's route and settles the answer after it: a wrong
 * password is counted, a locked sign-in is refused with core's own 401 even when the password
 * was right, and a sign-in that works clears the counts. Every sign-in goes to the activity log
 * (`auth.login`, `auth.login_failed`, and `auth.lockout` when a lock is set) with the client
 * address and browser: the user id when the address is a staff account, else only the keyed hash.
 */
export async function staffLoginLockout(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const { email, password } = (req.body ?? {}) as Record<string, unknown>;
  // Core refuses these itself, before any password check: nothing to count.
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
    return next();
  }
  const scope = req.scope;
  const pg = pgOf(scope);
  const account = accountKey(email);
  const network = networkKey(req.ip);
  const [locked, [login]] = await Promise.all([
    lockedUntil(pg, account, network, staffClock.now()),
    scope
      .resolve(Modules.AUTH)
      .listProviderIdentities({ entity_id: email, provider: "emailpass" }, { select: ["id"] }),
  ]);
  // Core answers an unknown address without checking a password: do that work here.
  if (!login) await equaliser.burnPasswordCheck(password);

  const actor = {
    user_id: null,
    role: null,
    ip: req.ip ?? null,
    user_agent: req.get("user-agent") ?? null,
  };
  /** The activity log: who (user id, else the keyed hash of the address), never what was typed. */
  const log = async (action: string, after: Record<string, unknown>) => {
    const userId = await userIdOf(scope, email);
    await recordAuditWithRetry(scope, {
      actor,
      action,
      entity_type: "user",
      entity_id: userId,
      after: { ...after, ...(userId ? {} : { email_hash: account }) },
    });
  };

  beforeAnswer(res, async (body) => {
    if (res.statusCode === 200) {
      if (locked) {
        res.status(401);
        await log("auth.login_failed", { reason: "locked" });
        return REFUSED;
      }
      await clearFailures(pg, account, network);
      const pending = !!(body as { mfa_required?: unknown } | null)?.mfa_required;
      await log("auth.login", pending ? { two_factor: "pending" } : {});
      return body;
    }
    if (res.statusCode !== 401) return body;
    await log("auth.login_failed", { reason: locked ? "locked" : "wrong_password" });
    if (locked) return body;
    const rules = await staffLoginSettings(scope);
    const set = await recordFailure(pg, account, network, rules, staffClock.now());
    for (const [where, until] of Object.entries(set)) {
      if (!until) continue;
      await log("auth.lockout", {
        locked: where,
        locked_until: until.toISOString(),
        minutes: rules.lock_minutes,
      });
    }
    return body;
  });
  next();
}
