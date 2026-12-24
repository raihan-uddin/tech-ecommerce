import { scrypt } from "node:crypto";
import { promisify } from "node:util";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import { digest, networkKey } from "../rate-limit";
import { beforeAnswer, staffClock, staffLoginSettings } from "./login-settings";
import { recordSignIn, type SignInAction } from "./sign-in-log";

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
 *
 * An attempt is counted BEFORE its password is checked (one atomic statement) and given back when
 * the answer is not a wrong password. So of any burst of parallel sign-ins at most the threshold
 * get a real answer; the rest are refused like a wrong password, the right password included.
 */

export const ALL_NETWORKS = "*";
/** Core's answer to a wrong email or password; a locked sign-in gets exactly this. */
export const REFUSED = { type: "unauthorized", message: "Invalid email or password" };

type Row = Record<string, unknown>;
export type Pg = { raw(sql: string, bindings: unknown[]): Promise<{ rows: Row[] }> };
export const pgOf = (scope: MedusaContainer) =>
  scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

/**
 * An address without the differences that do not count: outer spaces and case. The only place
 * that says when two spellings are one address; PostgreSQL's lower() treats some letters another
 * way, so addresses are never compared there.
 */
const normalised = (email: string) => email.trim().toLowerCase();

/**
 * The account a sign-in is counted on: the keyed hash of the trimmed, lower-cased email, never
 * the email itself. infra/scripts/clear-staff-lock.sh computes the same value.
 */
export const accountKey = (email: string) => digest(normalised(email));

/** When the lock on `account` for `network` (its own or the all-networks one) ends, if locked. */
export async function lockedUntil(pg: Pg, account: string, network: string, now: number) {
  const { rows } = await pg.raw(
    `select max(locked_until) as until from staff_login_lock
      where account_key = ? and network in (?, ?) and locked_until > ? and deleted_at is null`,
    [account, network, ALL_NETWORKS, new Date(now)],
  );
  return (rows[0]?.until as Date | null | undefined) ?? null;
}

export type Attempt = {
  id: string;
  /** Attempts in the window, this one included (when it was counted). */
  failures: number;
  threshold: number;
  /** The row was locked: the attempt was not counted. */
  locked: boolean;
};

/**
 * Counts a sign-in attempt on a row BEFORE the password is checked, in one atomic statement, so
 * a burst of parallel attempts cannot all be checked: each sees its own number. A locked row is
 * left as it is (attempts while locked do not extend the lock).
 */
async function countAttempt(
  pg: Pg,
  account: string,
  network: string,
  threshold: number,
  minutes: number,
  now: number,
): Promise<Attempt> {
  const at = new Date(now);
  const windowStart = new Date(now - minutes * 60_000);
  const { rows } = await pg.raw(
    `insert into staff_login_lock as l
       (id, account_key, network, failures, window_started_at, created_at, updated_at)
     values (?, ?, ?, 1, ?, ?, ?)
     on conflict (account_key, network) where deleted_at is null do update set
       failures = case when l.locked_until > ? then l.failures
                       when l.window_started_at <= ? then 1 else l.failures + 1 end,
       window_started_at =
         case when l.locked_until > ? then l.window_started_at
              when l.window_started_at <= ? then excluded.window_started_at
              else l.window_started_at end,
       updated_at = case when l.locked_until > ? then l.updated_at else excluded.updated_at end
     returning id, failures, coalesce(locked_until > ?, false) as locked`,
    [
      generateEntityId(undefined, "sllock"),
      account,
      network,
      at,
      at,
      at,
      at,
      windowStart,
      at,
      windowStart,
      at,
      at,
    ],
  );
  const row = rows[0]!;
  return {
    id: row.id as string,
    failures: Number(row.failures),
    threshold,
    locked: row.locked === true,
  };
}

/**
 * Counts one attempt for the account on its network and on all networks. `refused`: a row is
 * locked, or more attempts than its threshold are already counted in the window (the lock itself
 * is set when a counted attempt turns out wrong); the attempt is then given back at once and
 * must be answered like a wrong password whatever the password was.
 */
export async function reserveAttempt(
  pg: Pg,
  account: string,
  network: string,
  rules: { lock_network_failures: number; lock_account_failures: number; lock_minutes: number },
  now: number,
) {
  const minutes = rules.lock_minutes;
  const rows = {
    network: await countAttempt(pg, account, network, rules.lock_network_failures, minutes, now),
    account: await countAttempt(
      pg,
      account,
      ALL_NETWORKS,
      rules.lock_account_failures,
      minutes,
      now,
    ),
  };
  const refused = Object.values(rows).some((r) => r.locked || r.failures > r.threshold);
  if (refused) await giveBack(pg, rows);
  return { rows, refused };
}

/** Takes a counted attempt off again: it was refused unchecked, or was not a wrong password. */
export async function giveBack(pg: Pg, rows: Record<string, Attempt>) {
  for (const r of Object.values(rows)) {
    if (r.locked) continue;
    await pg.raw(
      `update staff_login_lock set failures = failures - 1 where id = ? and failures > 0`,
      [r.id],
    );
  }
}

/**
 * A counted attempt was a wrong password: locks each row that has reached its threshold.
 * Returns the locks this failure set (their end); a lock is set, and so logged, once.
 */
export async function lockIfReached(
  pg: Pg,
  rows: Record<string, Attempt>,
  minutes: number,
  now: number,
) {
  const set: Record<string, Date | null> = {};
  const until = new Date(now + minutes * 60_000);
  for (const [where, r] of Object.entries(rows)) {
    const locked = await pg.raw(
      `update staff_login_lock set locked_until = ?, updated_at = ?
        where id = ? and failures >= ? and (locked_until is null or locked_until <= ?)
        returning id`,
      [until, new Date(now), r.id, r.threshold, new Date(now)],
    );
    set[where] = locked.rows.length ? until : null;
  }
  return set;
}

/**
 * A sign-in with the account's own login worked: this network's count and the all-networks count
 * start again.
 */
export async function clearFailures(pg: Pg, account: string, network: string) {
  // `deleted_at is null` lets it use the unique index, which is partial.
  await pg.raw(
    `delete from staff_login_lock
      where account_key = ? and network in (?, ?) and deleted_at is null`,
    [account, network, ALL_NETWORKS],
  );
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
    `delete from staff_login_lock where account_key = ? and deleted_at is null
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

type StaffUser = { id: string; email: string };

/**
 * Every staff user an address belongs to: the one its login signs in, and those whose email is
 * the same apart from case. Core stores an email, and looks a login up, exactly as given, so an
 * account can have capitals in its address and two accounts can differ only in case. The
 * addresses are compared here, not in SQL: see `normalised`. A shop has few staff users.
 */
export async function staffUsersOf(scope: MedusaContainer, email: string) {
  const { rows } = await pgOf(scope).raw(
    `with login as (
       select a.app_metadata->>'user_id' as user_id
         from provider_identity p join auth_identity a on a.id = p.auth_identity_id
        where p.provider = 'emailpass' and p.entity_id = ?
          and p.deleted_at is null and a.deleted_at is null)
     select u.id, u.email, u.id in (select user_id from login where user_id is not null) as own_login
       from "user" u
      where u.deleted_at is null`,
    [email],
  );
  return (rows as (StaffUser & { own_login: boolean })[]).filter(
    (u) => u.own_login || normalised(u.email) === normalised(email),
  );
}

/**
 * The staff user the login with exactly this address signs in, or null: also when the address
 * looks like a staff member's but its login is another one. What a sign-in or a reset link
 * earned (a cleared count, a name in the log, ended sessions, the email) goes to this user only.
 */
export async function loginUserOf(
  scope: MedusaContainer,
  email: string,
): Promise<StaffUser | null> {
  return (await staffUsersOf(scope, email)).find((u) => u.own_login) ?? null;
}

/**
 * Whose account an address was probably meant for: only to name a row about something that did
 * not work. The staff user of a sign-in email, as typed: the one its login signs in, else the
 * one with exactly this email, else the only one with it in another case. Null when several are
 * left: never a guess.
 */
export async function staffUserOf(
  scope: MedusaContainer,
  email: string,
): Promise<StaffUser | null> {
  const users = await staffUsersOf(scope, email);
  return (
    users.find((u) => u.own_login) ??
    users.find((u) => u.email === email.trim()) ??
    (users.length === 1 ? users[0]! : null)
  );
}

/**
 * The stored spelling of the login a typed address is for. Core finds a login only by exactly
 * the address it was made with; a staff member can type theirs in any case. In this order: the
 * staff login with exactly the typed address; the only staff login that differs in case or outer
 * spaces; the login with exactly the typed address that is no staff member's. Null when none is
 * left, also when several staff logins differ only in case.
 */
export async function storedLoginOf(scope: MedusaContainer, typed: string) {
  const { rows } = await pgOf(scope).raw(
    `select p.entity_id, u.id is not null as staff
       from provider_identity p
       join auth_identity a on a.id = p.auth_identity_id and a.deleted_at is null
       left join "user" u on u.id = a.app_metadata->>'user_id' and u.deleted_at is null
      where p.provider = 'emailpass' and p.deleted_at is null
        and (p.entity_id = ? or u.id is not null)`,
    [typed],
  );
  const logins = rows as { entity_id: string; staff: boolean }[];
  const exact = logins.find((l) => l.entity_id === typed);
  if (exact?.staff) return typed;
  const alike = logins.filter((l) => l.staff && normalised(l.entity_id) === normalised(typed));
  if (alike.length === 1) return alike[0]!.entity_id;
  return exact ? typed : null;
}

/**
 * An address as it can be looked up: PostgreSQL takes no NUL character. No account has one, so
 * such an address is an unknown one.
 */
export const lookupAddress = (typed: string) => typed.replaceAll("\0", "\uFFFD");

/** A switched-off account still passes the password check; every admin route then refuses it. */
async function isSwitchedOff(scope: MedusaContainer, userId: string): Promise<boolean> {
  const [security] = await scope
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .listStaffSecurities({ user_id: userId }, { select: ["disabled"] });
  return !!security?.disabled;
}

/**
 * POST /auth/user/emailpass. Runs before core's route and settles the answer after it: the
 * attempt is counted on the way in, a locked sign-in is refused with core's own 401 even when the
 * password was right, and a sign-in that works clears the counts of the account it signs in. Every
 * sign-in goes to the sign-in log (`auth.login`, `auth.login_failed`, and `auth.lockout` when a
 * lock is set) with the client address and browser: the user id when it is a staff account, else
 * only the keyed hash. `auth.login` names only the user the login signs in.
 */
export async function staffLoginLockout(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const { password } = body;
  // Core refuses these itself, before any password check: nothing to count.
  if (typeof body.email !== "string" || typeof password !== "string" || !body.email || !password) {
    return next();
  }
  const typed = lookupAddress(body.email);
  const scope = req.scope;
  const pg = pgOf(scope);
  // The login first: the attempt is counted on the login whose password core checks.
  const login = await storedLoginOf(scope, typed);
  const email = login ?? typed;
  body.email = email; // what core looks up
  const account = accountKey(email);
  const network = networkKey(req.ip);
  const rules = await staffLoginSettings(scope);
  // Counted on the way in: parallel attempts each get their own number (review of PR 1690).
  const attempt = await reserveAttempt(pg, account, network, rules, staffClock.now());
  // Core answers an unknown address without checking a password: do that work here.
  if (!login) await equaliser.burnPasswordCheck(password);

  /** The sign-in log: who (user id, else the keyed hash of the address), never what was typed. */
  const log = async (action: SignInAction, detail?: string) => {
    const userId = (await staffUserOf(scope, email))?.id ?? null;
    recordSignIn(req, action, { userId, emailHash: account, detail });
  };

  beforeAnswer(res, async (body) => {
    if (res.statusCode === 200) {
      // Refused on the way in, or locked since by the attempts that ran next to this one.
      if (attempt.refused || (await lockedUntil(pg, account, network, staffClock.now()))) {
        res.status(401);
        await log("auth.login_failed", "locked");
        return REFUSED;
      }
      // The count belongs to the login that signed in: any other login takes back this attempt only.
      const user = await loginUserOf(scope, email);
      if (user) await clearFailures(pg, account, network);
      else await giveBack(pg, attempt.rows);
      const pending = !!(body as { mfa_required?: unknown } | null)?.mfa_required;
      const off = !!user && (await isSwitchedOff(scope, user.id));
      recordSignIn(req, "auth.login", {
        userId: user?.id ?? null,
        emailHash: account,
        // As it is now: the account can be switched on again later.
        detail: off ? "switched_off" : pending ? "two_factor_pending" : null,
      });
      return body;
    }
    if (attempt.refused) {
      if (res.statusCode === 401) await log("auth.login_failed", "locked");
      return body;
    }
    if (res.statusCode !== 401) {
      await giveBack(pg, attempt.rows);
      return body;
    }
    await log("auth.login_failed", "wrong_password");
    const set = await lockIfReached(pg, attempt.rows, rules.lock_minutes, staffClock.now());
    for (const [where, until] of Object.entries(set)) {
      if (!until) continue;
      await log("auth.lockout", where);
    }
    return body;
  });
  next();
}
