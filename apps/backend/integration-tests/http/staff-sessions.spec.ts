import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { staffClock } from "../../src/lib/staff/login-settings";
import { signInLogWritten } from "../../src/lib/staff/sign-in-log";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { staffUser } from "../helpers/staff";
import { totp } from "../helpers/totp";

jest.setTimeout(300 * 1000);

const ok = { validateStatus: () => true };
// Built at run time: a throwaway login for the throwaway test database, never a real secret.
const PW = "session-pw-" + randomUUID();
const MINUTE = 60_000;
// Encrypts the two-factor secrets; read when medusa-config.ts loads, so set before the runner.
process.env.AUTH_MFA_ENCRYPTION_KEY = randomUUID() + randomUUID();

// Staff session limits (issue 288): 30 minutes idle, 10 hours from the sign-in, for the cookie
// session and for bearer tokens. The clock is `staffClock`: no test waits.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    type Headers = Record<string, string>;
    let n = 0;
    /** A new client address for every request, so the per-IP sign-in limits never fire. */
    const ip = () => ({
      "x-forwarded-for": `198.51.${Math.floor(n / 250) % 250}.${(n++ % 250) + 1}`,
    });
    const call = (method: "get" | "post" | "delete", path: string, headers: Headers) =>
      method === "get"
        ? api.get(path, { headers: { ...ip(), ...headers }, ...ok })
        : method === "delete"
          ? api.delete(path, { headers: { ...ip(), ...headers }, ...ok })
          : api.post(path, {}, { headers: { ...ip(), ...headers }, ...ok });
    const me = (headers: Headers) => call("get", "/admin/users/me", headers);
    const refresh = (headers: Headers) => call("post", "/auth/token/refresh", headers);
    const toSession = (headers: Headers) => call("post", "/auth/session", headers);
    const bearerOf = (token: unknown) => ({ authorization: `Bearer ${String(token)}` });
    const claimsOf = (headers: Headers) =>
      JSON.parse(Buffer.from(headers.authorization!.split(".")[1]!, "base64url").toString()) as {
        sid?: string;
        iat: number;
        actor_id: string;
        auth_identity_id: string;
      };

    /** A staff member with a real emailpass login (as an accepted invite leaves it). */
    async function staffLogin(email: string, role = "support_readonly") {
      const container = getContainer();
      const reg = await api.post(
        "/auth/user/emailpass/register",
        { email, password: PW },
        { headers: ip(), ...ok },
      );
      expect(reg.status).toBe(200);
      const user = await container.resolve(Modules.USER).createUsers({ email });
      await container.resolve(Modules.AUTH).updateAuthIdentities({
        id: claimsOf(bearerOf(reg.data.token)).auth_identity_id,
        app_metadata: { user_id: user.id },
      });
      await container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE).setUserRole(user.id, role);
      return user;
    }
    const signIn = async (email: string) => {
      const res = await api.post(
        "/auth/user/emailpass",
        { email, password: PW },
        { headers: ip(), ...ok },
      );
      expect(res.status).toBe(200);
      return bearerOf(res.data.token);
    };
    /** The admin's own sign-in: the token becomes a session cookie. */
    const cookieOf = async (headers: Headers) => {
      const res = await toSession(headers);
      expect(res.status).toBe(200);
      return { cookie: String(res.headers["set-cookie"]).split(";")[0]! };
    };
    /** A token signed with the server's key, as a forged-claims or pre-release token would be. */
    const minted = (claims: Record<string, unknown>) => {
      const { jwtSecret } = getContainer().resolve(ContainerRegistrationKeys.CONFIG_MODULE)
        .projectConfig.http as { jwtSecret: string };
      return bearerOf(
        generateJwtToken(
          { actor_type: "user", auth_identity_id: "", app_metadata: {}, ...claims },
          { secret: jwtSecret, expiresIn: "1h" },
        ),
      );
    };

    const pg = () => getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
    const sessionOf = async (sid: string) =>
      (await pg()("staff_session").where({ id: sid }).first()) as
        | {
            user_id: string;
            signed_in_at: Date;
            last_seen_at: Date;
            ended_at: Date | null;
            end_reason: string | null;
          }
        | undefined;
    /** `auth.session_expired` rows of the staff sign-in log, oldest first. */
    const expiries = async () => {
      await signInLogWritten(); // no answer waits for its row
      return pg()("staff_sign_in_log")
        .where({ action: "auth.session_expired" })
        .orderBy("created_at")
        .select("user_id", "detail", "ip") as Promise<
        { user_id: string; detail: string; ip: string | null }[]
      >;
    };
    const expectEnded = async (headers: Headers) => {
      const res = await me(headers);
      expect(res.status).toBe(401);
      expect(res.data).toEqual({
        type: "unauthorized",
        message: "Your session has ended. Sign in again.",
        required: [],
      });
    };

    let realNow: () => number;
    beforeEach(async () => {
      resetRateLimits();
      await seedRoles(getContainer());
      realNow = staffClock.now;
    });
    afterEach(async () => {
      await signInLogWritten();
      staffClock.now = realNow;
    });
    it("a session that ran out is answered while the sign-in log is locked, and logged after", async () => {
      const user = await staffLogin("locked-log@shop.test");
      const headers = await signIn("locked-log@shop.test");
      expect((await me(headers)).status).toBe(200);
      await signInLogWritten();
      const trx = await pg().transaction();
      try {
        await trx.raw("lock table staff_sign_in_log in access exclusive mode");
        const at = staffClock.now() + 31 * MINUTE;
        staffClock.now = () => at;
        expect((await me(headers)).status).toBe(401);
      } finally {
        await trx.rollback();
      }
      await signInLogWritten();
      expect(await expiries()).toMatchObject([{ user_id: user.id, detail: "idle" }]);
    });

    /** Moves the session clock forward. */
    const later = (ms: number) => {
      const at = staffClock.now() + ms;
      staffClock.now = () => at;
    };

    it("every staff sign-in gets a session; a login without one, or with someone else's, is refused", async () => {
      const user = await staffLogin("s1@shop.test");
      const other = await staffUser(getContainer(), "owner");
      const bearer = await signIn("s1@shop.test");
      const { sid } = claimsOf(bearer);
      expect(sid).toMatch(/^ssess_/);
      expect(await sessionOf(sid!)).toMatchObject({ user_id: user.id, ended_at: null });
      expect((await me(bearer)).status).toBe(200);
      // A second sign-in is a second session.
      const second = await signIn("s1@shop.test");
      expect(claimsOf(second).sid).not.toBe(sid);

      const otherSid = claimsOf(other.headers as Headers).sid;
      for (const forged of [
        minted({ actor_id: user.id }), // from before this release: no session id
        minted({ actor_id: user.id, sid: "ssess_nothing" }),
        minted({ actor_id: user.id, sid: otherSid }), // another person's session
        minted({ actor_id: user.id, sid: 7 }),
      ]) {
        await expectEnded(forged);
        // Nor can it be traded for a token or a cookie session.
        const refreshed = await refresh(forged);
        expect(refreshed.status).toBe(401);
        expect(refreshed.data.token).toBeUndefined();
        expect((await toSession(forged)).status).toBe(401);
      }
      // The other person's session is untouched, and nothing was logged as expired.
      expect((await me(other.headers as Headers)).status).toBe(200);
      expect(await expiries()).toHaveLength(0);

      // The record is gone (pruned, or removed by hand): refused, not let through.
      await pg()("staff_session").where({ id: sid }).del();
      await expectEnded(bearer);
    });

    it("switching on two-step sign-in keeps the session: Medusa's new token has the same sid", async () => {
      const user = await staffLogin("s-2fa@shop.test");
      const bearer = await signIn("s-2fa@shop.test");
      const sid = claimsOf(bearer).sid!;
      const post = (path: string, body: object) =>
        api.post(path, body, { headers: { ...ip(), ...bearer }, ...ok });
      const started = await post("/auth/mfa/factors", { provider: "totp" });
      expect(started.status).toBe(200);
      const verified = await post(`/auth/mfa/factors/${started.data.mfa_factor.id}/verify`, {
        code: await totp(String(started.data.secret)),
      });
      expect(verified.status).toBe(200);
      const upgraded = bearerOf(verified.data.token);
      expect(claimsOf(upgraded).sid).toBe(sid);
      expect((await me(upgraded)).status).toBe(200);
      expect(await pg()("staff_session").where({ user_id: user.id }).select("id")).toEqual([
        { id: sid },
      ]);
    });

    it("idle: 30 minutes without a request ends the session, logged once; a token is good for 30 minutes", async () => {
      const user = await staffLogin("s2@shop.test");
      later(0); // the clock stands still from here
      const bearer = await signIn("s2@shop.test");
      const sid = claimsOf(bearer).sid!;
      const cookie = await cookieOf(bearer);

      later(29 * MINUTE);
      expect((await me(cookie)).status).toBe(200);
      later(29 * MINUTE);
      expect((await me(cookie)).status).toBe(200);
      // 58 minutes after the sign-in. The cookie session is alive; the first token is too old
      // to use or to refresh, and that alone does not end the session.
      await expectEnded(bearer);
      expect((await refresh(bearer)).status).toBe(401);
      expect((await toSession(bearer)).status).toBe(401);
      expect((await sessionOf(sid))!.ended_at).toBeNull();
      // The live session can still get a new token: same session, new 30 minutes.
      const refreshed = await refresh(cookie);
      expect(refreshed.status).toBe(200);
      const fresh = bearerOf(refreshed.data.token);
      expect(claimsOf(fresh).sid).toBe(sid);
      expect((await me(fresh)).status).toBe(200);

      later(30 * MINUTE);
      await expectEnded(cookie);
      expect(await sessionOf(sid)).toMatchObject({ end_reason: "idle" });
      // Still ended, for the cookie and for every token of the session; logged once.
      await expectEnded(cookie);
      await expectEnded(fresh);
      for (const headers of [cookie, fresh]) {
        const again = await refresh(headers);
        expect(again.status).toBe(401);
        expect(again.data.token).toBeUndefined();
      }
      expect((await toSession(fresh)).status).toBe(401);
      const logged = await expiries();
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ user_id: user.id, detail: "idle" });
      const text = JSON.stringify(logged[0]);
      expect(text).not.toContain(sid);
      expect(text).not.toContain(fresh.authorization.slice(7));

      // Signing in again is a new session.
      const again = await signIn("s2@shop.test");
      expect(claimsOf(again).sid).not.toBe(sid);
      expect((await me(again)).status).toBe(200);
    });

    it("last seen is written at most once a minute; what the admin asks by itself does not keep a session alive", async () => {
      await staffLogin("s3@shop.test", "owner");
      later(0); // the clock stands still from here
      const bearer = await signIn("s3@shop.test");
      const sid = claimsOf(bearer).sid!;
      const cookie = await cookieOf(bearer);
      const seen = async () => (await sessionOf(sid))!.last_seen_at.getTime();
      const start = await seen();

      later(30_000);
      expect((await me(cookie)).status).toBe(200);
      expect((await me(bearer)).status).toBe(200);
      expect(await seen()).toBe(start);
      later(31_000);
      expect((await me(cookie)).status).toBe(200);
      const moved = await seen();
      expect(moved).toBe(start + 61_000);

      later(20 * MINUTE);
      for (const path of ["/admin/notifications?limit=1&offset=0", "/admin/me/permissions"]) {
        expect((await call("get", path, cookie)).status).toBe(200);
      }
      expect(await seen()).toBe(moved);
      later(10 * MINUTE);
      await expectEnded(cookie);
      expect(await sessionOf(sid)).toMatchObject({ end_reason: "idle" });
    });

    it("absolute: 10 hours after the sign-in the session ends, however often it was used or refreshed", async () => {
      const user = await staffLogin("s4@shop.test");
      later(0); // the clock stands still from here
      let bearer = await signIn("s4@shop.test");
      const sid = claimsOf(bearer).sid!;
      const cookie = await cookieOf(bearer);
      const signedInAt = (await sessionOf(sid))!.signed_in_at.getTime();

      // 9 hours 40 minutes of work, with a new token every 20 minutes.
      for (let i = 0; i < 29; i++) {
        later(20 * MINUTE);
        const refreshed = await refresh(bearer);
        expect(refreshed.status).toBe(200);
        bearer = bearerOf(refreshed.data.token);
        expect(claimsOf(bearer).sid).toBe(sid);
      }
      expect((await me(bearer)).status).toBe(200);
      expect((await me(cookie)).status).toBe(200);
      const row = (await sessionOf(sid))!;
      expect(row.signed_in_at.getTime()).toBe(signedInAt);
      expect(row.ended_at).toBeNull();

      later(20 * MINUTE - 1000);
      expect((await me(bearer)).status).toBe(200);
      later(1000);
      await expectEnded(bearer);
      await expectEnded(cookie);
      expect(await sessionOf(sid)).toMatchObject({ end_reason: "absolute" });
      for (const headers of [bearer, cookie]) {
        const refreshed = await refresh(headers);
        expect(refreshed.status).toBe(401);
        expect(refreshed.data.token).toBeUndefined();
      }
      const logged = await expiries();
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ user_id: user.id, detail: "absolute" });
    });

    it("signing out ends the session for its tokens too; the limits are the Owner's setting", async () => {
      await staffLogin("s5@shop.test");
      const bearer = await signIn("s5@shop.test");
      const sid = claimsOf(bearer).sid!;
      const cookie = await cookieOf(bearer);
      expect((await call("delete", "/auth/session", cookie)).status).toBe(200);
      expect(await sessionOf(sid)).toMatchObject({ end_reason: "signed_out" });
      await expectEnded(bearer);
      expect((await me(cookie)).status).toBe(401);
      expect((await refresh(bearer)).status).toBe(401);
      expect(await expiries()).toHaveLength(0);

      const owner = await staffUser(getContainer(), "owner");
      const saved = await api.post(
        "/admin/settings/staff_login",
        { value: { idle_minutes: 5, absolute_hours: 1 } },
        { headers: owner.headers, ...ok },
      );
      expect(saved.status).toBe(200);
      const short = await cookieOf(await signIn("s5@shop.test"));
      later(4 * MINUTE);
      expect((await me(short)).status).toBe(200);
      later(5 * MINUTE);
      await expectEnded(short);
      // One hour from the sign-in, used every 4 minutes.
      const hour = await cookieOf(await signIn("s5@shop.test"));
      for (let i = 0; i < 14; i++) {
        later(4 * MINUTE);
        expect((await me(hour)).status).toBe(200);
      }
      later(4 * MINUTE);
      await expectEnded(hour);
      expect((await expiries()).map((e) => e.detail)).toEqual(["idle", "absolute"]);
    });

    it("switching an account off ends its session records; other people's stay", async () => {
      const owner = await staffUser(getContainer(), "owner");
      const user = await staffLogin("s6@shop.test");
      const first = claimsOf(await signIn("s6@shop.test")).sid!;
      const second = claimsOf(await signIn("s6@shop.test")).sid!;
      const res = await api.post(
        `/admin/users/${user.id}/disable`,
        {},
        { headers: owner.headers, ...ok },
      );
      expect(res.status).toBe(200);
      for (const sid of [first, second]) {
        const row = (await sessionOf(sid))!;
        expect(row.end_reason).toBe("revoked");
        expect(row.ended_at).not.toBeNull();
      }
      const open = await pg()("staff_session").whereNull("ended_at").select("user_id");
      expect(open.map((r: { user_id: string }) => r.user_id)).toEqual([owner.user.id]);
      expect((await me(owner.headers as Headers)).status).toBe(200);
      expect(await expiries()).toHaveLength(0);
    });

    it("customers are not touched: no session record, no session id in their login", async () => {
      const customer = minted({ actor_type: "customer", actor_id: "cus_test" });
      const res = await toSession(customer);
      expect(res.status).toBe(200);
      expect(res.data.user).toMatchObject({ actor_type: "customer", actor_id: "cus_test" });
      expect(res.data.user.sid).toBeUndefined();
      expect(await pg()("staff_session").count("id as n").first()).toMatchObject({ n: "0" });
    });
  },
});
