import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { getAuthContextFromJwtToken } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { ResetPasswordRequest } from "@medusajs/medusa/api/auth/validators";
import { generateResetPasswordTokenWorkflow } from "@medusajs/medusa/core-flows";
import { digest } from "../rate-limit";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import { accountOff } from "../../modules/staff-rbac/service";
import common from "./common-passwords.json";
import {
  accountKey,
  loginUserOf,
  lookupAddress,
  pgOf,
  removeLocks,
  staffUserOf,
  storedLoginOf,
} from "./login-lockout";
import { beforeAnswer, staffClock, staffLoginSettings } from "./login-settings";
import { afterAnswer, recordSignIn } from "./sign-in-log";

/**
 * Staff password rules (issue 288): at least `password_min_length` (12) characters, not one of
 * the common passwords in common-passwords.json (a local list, no network lookup; its source and
 * licence are in common-passwords.NOTICE.txt), and not one of the account's last
 * `password_history` (5) passwords. No composition rules. Checked whenever a staff password is
 * set: accepting an invite (register) and the reset link (update). Passwords stored before this
 * keep working until they are changed.
 */

const USED_BEFORE =
  "You used this password recently. Choose another. / এই পাসওয়ার্ড সম্প্রতি ব্যবহার করেছেন। অন্য একটি দিন।";
/** Said for every reset link core refuses (401): it does not tell why. */
export const RESET_LINK_INVALID =
  "This reset link does not work. It may have expired, been used already or be incomplete. Ask for a new one on the sign-in page. / এই রিসেট লিংকটি কাজ করছে না। হয়তো এর মেয়াদ শেষ, এটি আগেই ব্যবহার হয়েছে, অথবা লিংকটি সম্পূর্ণ নয়। লগইন পেজ থেকে নতুন লিংক নিন।";

/** Upper bound so a huge body cannot make scrypt work for nothing (same cap as customers). */
export const PASSWORD_MAX = 128;
const COMMON = new Set<string>(common);

/**
 * Why `password` cannot be a staff password, or null when it can. English and Bangla, as on the
 * sign-in page: a password is set before sign-in, when the person's language is unknown.
 */
export function passwordProblem(password: string, minLength: number): string | null {
  const length = [...password].length;
  if (length < minLength) {
    return `Use at least ${minLength} characters. / অন্তত ${minLength} অক্ষর দিন।`;
  }
  if (length > PASSWORD_MAX) {
    return `Use at most ${PASSWORD_MAX} characters. / সর্বোচ্চ ${PASSWORD_MAX} অক্ষর দিন।`;
  }
  if (COMMON.has(password.toLowerCase())) {
    return "This password is too common. Choose another. / এই পাসওয়ার্ড খুব প্রচলিত। অন্য একটি দিন।";
  }
  return null;
}

// Our own scrypt hash for the history (same cost as emailpass: N = 2^15, r = 8, p = 1). The
// provider's hash cannot be checked from here: its library is ESM-only.
const HASH = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_BYTES = 64;
const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: typeof HASH,
) => Promise<Buffer>;

/** "scrypt$<salt base64>$<key base64>". */
export async function hashForHistory(password: string) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, KEY_BYTES, HASH);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function matchesHistoryHash(password: string, hash: string) {
  const [scheme, salt, key] = hash.split("$");
  const expected = Buffer.from(key ?? "", "base64");
  if (scheme !== "scrypt" || !salt || expected.length !== KEY_BYTES) return false;
  const actual = await scryptAsync(password, Buffer.from(salt, "base64"), KEY_BYTES, HASH);
  return timingSafeEqual(actual, expected);
}

const rbacOf = (scope: MedusaContainer) => scope.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);

/**
 * The login a password history belongs to: the keyed hash of its address exactly as stored, so
 * a login with another spelling of the address has a history of its own.
 */
const loginKey = (email: string) => digest(email);

/** Whether `password` is the login's current password or one of its last `keep`. */
export async function usedBefore(
  scope: MedusaContainer,
  email: string,
  password: string,
  keep: number,
) {
  if (keep < 1) return false;
  // The current password, also one set before the history existed.
  const current = await scope
    .resolve(Modules.AUTH)
    .authenticate("emailpass", { body: { email, password } });
  if (current.success) return true;
  const rows = await rbacOf(scope).listStaffPasswordHistories(
    { account_key: loginKey(email) },
    { order: { created_at: "DESC" }, take: keep },
  );
  let used = false;
  for (const row of rows) used = (await matchesHistoryHash(password, row.password_hash)) || used;
  return used;
}

/** Adds the password just set to the login's history and drops all but the newest `keep`. */
export async function rememberPassword(
  scope: MedusaContainer,
  email: string,
  password: string,
  keep: number,
) {
  const rbac = rbacOf(scope);
  const account_key = loginKey(email);
  if (keep > 0) {
    await rbac.createStaffPasswordHistories({
      account_key,
      password_hash: await hashForHistory(password),
    });
  }
  const rows = await rbac.listStaffPasswordHistories(
    { account_key },
    { select: ["id"], order: { created_at: "DESC" }, take: null },
  );
  const old = rows.slice(keep).map((r) => r.id);
  if (old.length) await rbac.deleteStaffPasswordHistories(old);
}

/** Earlier passwords of a login that belongs to no current staff member are kept this long. */
export const ORPHAN_HISTORY_DAYS = 30;

/**
 * Deletes history rows older than `ORPHAN_HISTORY_DAYS` whose login is not that of a current
 * staff member: someone who left (account deleted or switched off), or an address that was
 * registered without an invite. Without a list of current staff nothing is deleted.
 */
export async function prunePasswordHistory(scope: MedusaContainer, now = Date.now()) {
  const users = await scope
    .resolve(Modules.USER)
    .listUsers({}, { select: ["id", "email"], take: null });
  const off = await rbacOf(scope).listStaffSecurities({ disabled: true }, { take: null });
  if (!users || !off) return 0;
  const left = new Set(off.filter((s) => accountOff(s)).map((s) => s.user_id));
  const current = users.filter((u) => u.email && !left.has(u.id)).map((u) => loginKey(u.email));
  if (!current.length) return 0;
  const { rows } = await pgOf(scope).raw(
    `delete from staff_password_history
      where created_at < ? and not (account_key = any(?)) returning id`,
    [new Date(now - ORPHAN_HISTORY_DAYS * 24 * 3600_000), current],
  );
  return rows.length;
}

/** The email a reset link was issued for, when the request carries a valid one (not consumed). */
function resetLinkEmail(req: MedusaRequest): string | null {
  const { http } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
  const token = getAuthContextFromJwtToken(
    req.headers.authorization,
    http.jwtSecret!,
    ["bearer"],
    ["user"],
    http.jwtPublicKey,
    http.jwtVerifyOptions ?? http.jwtOptions,
  ) as { entity_id?: unknown; purpose?: unknown } | null;
  return token?.purpose === "reset" && typeof token.entity_id === "string" ? token.entity_id : null;
}

/**
 * POST /auth/user/emailpass/reset-password ("Forgot password"), in place of core's route: every
 * address gets the same 201 at once, and the work follows it, so neither the answer nor its time
 * says anything about the address. The work: a row in the sign-in log (the user id, else the
 * keyed hash; never the link), then core's own workflow, which emails the link to an account. A
 * server that stops finishes this work first.
 */
export function staffResetRequested(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = ResetPasswordRequest.safeParse(req.body);
  // Core refuses it, before it looks at any account.
  if (!body.success) return next();
  const { metadata } = body.data;
  const identifier = lookupAddress(body.data.identifier);
  const { scope } = req;
  const agent = req.get("user-agent");
  const at = staffClock.now();
  // Read now: the connection may be closed when the work runs.
  const from = { scope, ip: req.ip, get: () => agent } as unknown as MedusaRequest;
  res.sendStatus(201);
  const work = async () => {
    if (!identifier) return;
    const userId = (await staffUserOf(scope, identifier))?.id ?? null;
    recordSignIn(from, "auth.password_reset_requested", {
      userId,
      emailHash: accountKey(identifier),
      at,
    });
    const { http } = scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
    const { errors } = await generateResetPasswordTokenWorkflow(scope).run({
      input: {
        // Core makes a link only for the stored spelling of a login.
        entityId: (await storedLoginOf(scope, identifier)) ?? identifier,
        actorType: "user",
        provider: "emailpass",
        secret: http.jwtSecret as string,
        jwtOptions: http.jwtOptions,
        metadata,
      },
      throwOnError: false,
    });
    // The first error is the cause. An address without a login is `invalid_data`: nothing to report.
    const cause = errors[0]?.error as { type?: unknown } | undefined;
    if (cause && cause.type !== "invalid_data") throw cause;
  };
  const done = work().catch((err: Error & { code?: unknown }) => {
    // No values: the message can hold the address.
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[staff login] password reset request failed: ${err?.name} ${err?.code ?? "-"}`);
  });
  afterAnswer(done);
}

/**
 * A reset link was used: it goes to the sign-in log. When its login is that of a staff user, the
 * sign-in lock is cleared (a locked-out person gets back in this way) and every session and token
 * from before ends.
 */
async function passwordWasReset(req: MedusaRequest, email: string) {
  const userId = (await loginUserOf(req.scope, email))?.id ?? null;
  if (userId) {
    await removeLocks(pgOf(req.scope), accountKey(email));
    await req.scope.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE).revokeSessions(userId);
  }
  recordSignIn(req, "auth.password_reset_completed", {
    userId,
    emailHash: accountKey(email),
  });
}

/**
 * POST /auth/user/emailpass/register (invite) and …/update (reset link). Runs before core, so a
 * refused password does not use up the reset link: 400 with the reason. A password that was
 * set is added to the login's history.
 */
export const staffPasswordRules =
  (route: "register" | "update") =>
  async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const password = body.password;
    const email = route === "update" ? resetLinkEmail(req) : body.email;
    if (route === "update") {
      beforeAnswer(res, async (answer) =>
        res.statusCode === 401 ? { type: "unauthorized", message: RESET_LINK_INVALID } : answer,
      );
    }
    // Core refuses these itself (no password, no email, no valid reset link).
    if (typeof password !== "string" || typeof email !== "string" || !email) return next();
    if (email.includes("\0")) {
      res.status(400).json({ type: "invalid_data", message: "Enter a valid email address" });
      return;
    }
    const settings = await staffLoginSettings(req.scope);
    let problem = passwordProblem(password, settings.password_min_length);
    if (
      !problem &&
      route === "update" &&
      (await usedBefore(req.scope, email, password, settings.password_history))
    ) {
      problem = USED_BEFORE;
    }
    if (problem) {
      res.status(400).json({ type: "invalid_data", message: problem });
      return;
    }
    beforeAnswer(res, async (answer) => {
      if (res.statusCode === 200) {
        await rememberPassword(req.scope, email, password, settings.password_history);
        if (route === "update") await passwordWasReset(req, email);
      }
      return answer;
    });
    next();
  };
