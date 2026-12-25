import { createHmac, randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { generateResetPasswordTokenWorkflow } from "@medusajs/medusa/core-flows";
import { digest, resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { accountKey, equaliser, pgOf } from "../../src/lib/staff/login-lockout";
import { staffClock } from "../../src/lib/staff/login-settings";
import { sendStaffPasswordReset } from "../../src/lib/staff/password-reset-email";
import {
  afterAnswer,
  answeredWorkDone,
  LEFT_OUT,
  pruneSignInLog,
  recordSignIn,
  SIGN_IN_LOG_HOURLY_CAP,
  SIGN_IN_LOG_MAX_WAITING,
  signInLogBeforeStop,
  signInLogWritten,
  type SignInAction,
} from "../../src/lib/staff/sign-in-log";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import pruneStaffLoginLocksJob from "../../src/jobs/prune-staff-login-locks";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

const ok = { validateStatus: () => true };
// Built at run time: throwaway logins for the throwaway test database, never real secrets.
const RIGHT = "right-pw-" + randomUUID();
const WRONG = "wrong-pw-" + randomUUID();
/** What somebody else registers with, and what the reset links set. */
const OTHER = `${randomUUID()}-other`;
const CHANGED = `${randomUUID()}-changed`;
const MINUTE = 60_000;
// Encrypts the two-factor secrets; read when medusa-config.ts loads, so set before the runner.
process.env.AUTH_MFA_ENCRYPTION_KEY = randomUUID() + randomUUID();

/** The six digits an authenticator app shows for a base32 secret now (RFC 6238). */
function totp(secret: string) {
  const bits = [...secret]
    .map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(step).digest();
  const at = mac.at(-1)! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    type Answer = { status: number; data: Record<string, unknown>; headers: object };
    let n = 0;
    /** A new address inside one network (/24) for every request: per-IP limits never fire. */
    const from = (network: string) => `${network}.${(n++ % 250) + 1}`;
    const NET_A = "198.51.100";
    const NET_B = "203.0.113";

    const login = (email: string, password: string, network = NET_A, headers: object = {}) =>
      api.post(
        "/auth/user/emailpass",
        { email, password },
        { headers: { "x-forwarded-for": from(network), ...headers }, ...ok },
      ) as Promise<Answer>;

    /** A staff member with a real emailpass login (as an accepted invite leaves it). */
    async function staffLogin(email: string, role = "support_readonly", password = RIGHT) {
      const container = getContainer();
      const reg = await api.post(
        "/auth/user/emailpass/register",
        { email, password },
        { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
      );
      expect(reg.status).toBe(200);
      const claims = JSON.parse(
        Buffer.from(String(reg.data.token).split(".")[1]!, "base64url").toString(),
      ) as { auth_identity_id: string };
      const user = await container.resolve(Modules.USER).createUsers({ email });
      await container
        .resolve(Modules.AUTH)
        .updateAuthIdentities({ id: claims.auth_identity_id, app_metadata: { user_id: user.id } });
      await container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE).setUserRole(user.id, role);
      return user;
    }

    const pg = () => getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
    const lockRows = (email: string) =>
      pg()("staff_login_lock")
        .where({ account_key: accountKey(email) })
        .select("network", "failures", "locked_until")
        .orderBy("network");
    type SignIn = {
      user_id: string | null;
      email_hash: string | null;
      detail: string | null;
      ip: string | null;
      user_agent: string | null;
    };
    /** Rows of the staff sign-in log (its own table, kept 180 days), oldest first. */
    const signIns = async (action: string) => {
      await answeredWorkDone();
      await signInLogWritten(); // the routes do not wait for their row
      return (await pg()("staff_sign_in_log")
        .where({ action })
        .orderBy("created_at")
        .select("user_id", "email_hash", "detail", "ip", "user_agent")) as SignIn[];
    };
    const audits = (action: string) =>
      getContainer()
        .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
        .listAuditEntries({ action }, { order: { created_at: "ASC" } });
    /** What a client can tell answers apart by: status, body and which headers are set. */
    const shape = (r: Answer) => ({
      status: r.status,
      data: r.data,
      headers: Object.keys(r.headers).sort(),
    });

    let realNow: () => number;
    beforeEach(async () => {
      resetRateLimits();
      await seedRoles(getContainer());
      realNow = staffClock.now;
    });
    // What a test holds up on purpose, let go again here too: a test that runs into its time limit
    // never reaches its `finally`, and everything after it would wait for ever.
    const letGo: (() => unknown)[] = [];
    /** A transaction for locking tables, rolled back at the latest when the test is over. */
    const lockingTrx = async () => {
      const trx = await pg().transaction();
      letGo.push(() => trx.isCompleted() || trx.rollback());
      return trx;
    };
    afterEach(async () => {
      for (const end of letGo.splice(0)) await end();
      await answeredWorkDone();
      await signInLogWritten();
      staffClock.now = realNow;
      jest.restoreAllMocks();
    });
    /** Moves the sign-in rules' clock forward. */
    const later = (ms: number) => {
      const at = staffClock.now() + ms;
      staffClock.now = () => at;
    };

    describe("staff sign-in lockout (#288)", () => {
      it("after 5 wrong passwords from a network the right one is refused there, like a wrong one", async () => {
        const user = await staffLogin("lock1@shop.test");
        const wrong: Answer[] = [];
        for (let i = 0; i < 5; i++) wrong.push(await login("lock1@shop.test", WRONG));
        expect(wrong.map((r) => r.status)).toEqual([401, 401, 401, 401, 401]);

        // Locked: the right password gets the answer of a wrong one and of an unknown address.
        const locked = await login("lock1@shop.test", RIGHT);
        const unknown = await login("nobody@shop.test", WRONG);
        expect(locked.status).toBe(401);
        expect(shape(locked)).toEqual(shape(wrong[0]!));
        expect(shape(unknown)).toEqual(shape(wrong[0]!));
        expect(JSON.stringify(locked.data)).not.toMatch(/lock/i);

        // Only that network: the staff member signs in from elsewhere.
        const elsewhere = await login("lock1@shop.test", RIGHT, NET_B);
        expect(elsewhere.status).toBe(200);
        expect(typeof elsewhere.data.token).toBe("string");

        const entries = await signIns("auth.lockout");
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({ user_id: user.id, email_hash: null, detail: "network" });
        expect(entries[0]!.ip).toMatch(/^198\.51\.100\./);
        const stored = JSON.stringify(entries[0]);
        expect(stored).not.toContain(accountKey("lock1@shop.test"));
        for (const secret of [WRONG, RIGHT, "lock1@shop.test"])
          expect(stored).not.toContain(secret);

        // Roles & staff shows it to whoever manages staff.
        const owner = await staffUser(getContainer(), "owner");
        const list = await api.get("/admin/staff", { headers: owner.headers, ...ok });
        const row = list.data.staff.find((s: { id: string }) => s.id === user.id);
        expect(row.locked).toMatchObject({ everywhere: false });
        expect(Date.parse(row.locked.locked_until)).toBeGreaterThan(Date.now());
        expect(
          list.data.staff.find((s: { id: string }) => s.id === owner.user.id).locked,
        ).toBeNull();
        // A Manager reads the list (staff.invite_limited) but cannot unlock: not told who is locked.
        const manager = await staffUser(getContainer(), "manager");
        const limited = await api.get("/admin/staff", { headers: manager.headers, ...ok });
        expect(limited.status).toBe(200);
        expect(limited.data.staff.find((s: { id: string }) => s.id === user.id).locked).toBeNull();
      });

      it("a burst of parallel sign-ins cannot outrun the lock: the right password in it is refused too", async () => {
        await staffLogin("burst@shop.test");
        // 30 wrong passwords and then the right one, all in flight together.
        const answers = await Promise.all([
          ...Array.from({ length: 30 }, () => login("burst@shop.test", WRONG)),
          login("burst@shop.test", RIGHT),
        ]);
        expect(answers.map((a) => a.status)).toEqual(Array(31).fill(401));
        expect(new Set(answers.map((a) => JSON.stringify(a.data))).size).toBe(1);
        // Five were counted (and checked); the rest were refused unchecked and given back.
        const rows = await lockRows("burst@shop.test");
        expect(rows.map((r) => r.failures)).toEqual([5, 5]);
        expect(rows.find((r) => r.network !== "*")!.locked_until).not.toBeNull();
        expect(await signIns("auth.lockout")).toHaveLength(1);
        // Locked now, for the right password too; another network is not.
        expect((await login("burst@shop.test", RIGHT)).status).toBe(401);
        expect((await login("burst@shop.test", RIGHT, NET_B)).status).toBe(200);

        // The same against the all-networks count: 60 networks at once, 50 are counted.
        await staffLogin("spread@shop.test");
        const spread = await Promise.all([
          ...Array.from({ length: 60 }, (_, i) => login("spread@shop.test", WRONG, `10.9.${i}`)),
          login("spread@shop.test", RIGHT, "10.8.1"),
        ]);
        expect(spread.map((a) => a.status)).toEqual(Array(61).fill(401));
        const all = (await lockRows("spread@shop.test")).find((r) => r.network === "*")!;
        expect(all.failures).toBe(50);
        expect(all.locked_until).not.toBeNull();
      });

      it("case, spaces and client-sent address headers do not start a new count", async () => {
        await staffLogin("lock2@shop.test");
        // Only the address the proxy sets (X-Forwarded-For) is the client's; these are not.
        const spoof = (i: number) => ({
          "x-real-ip": `10.9.${i}.1`,
          "cf-connecting-ip": `10.8.${i}.1`,
          forwarded: `for=10.7.${i}.1`,
          "x-client-ip": `10.6.${i}.1`,
        });
        const typed = [
          " lock2@shop.test ",
          "LOCK2@SHOP.TEST",
          "Lock2@Shop.Test",
          "lock2@shop.test",
        ];
        for (let i = 0; i < 5; i++) {
          const res = await login(typed[i % typed.length]!, WRONG, NET_A, spoof(i));
          expect(res.status).toBe(401);
        }
        expect((await lockRows("lock2@shop.test")).map((r) => r.failures)).toEqual([5, 5]);
        expect((await login("lock2@shop.test", RIGHT, NET_A, spoof(9))).status).toBe(401);
      });

      it("only the plain sign-in path signs in; every form of it that works shares one lock", async () => {
        await staffLogin("plain@shop.test");
        const post = (path: string, password: string) =>
          api.post(
            path,
            { email: "plain@shop.test", password },
            { headers: { "x-forwarded-for": from(NET_A) }, ...ok },
          ) as Promise<Answer>;
        const plain = "/auth/user/emailpass";
        // One path per segment that is not plain (lib/plain-path.ts).
        const notPlain = [1, 2, 3].map((n) =>
          plain
            .split("/")
            .map((s, i) => (i === n ? `%${s.charCodeAt(0).toString(16)}${s.slice(1)}` : s))
            .join("/"),
        );
        // Not found, also with the right password, and nothing is counted.
        for (const path of notPlain) {
          const res = await post(path, RIGHT);
          expect([path, res.status]).toEqual([path, 404]);
          expect(res.data.token).toBeUndefined();
        }
        expect(await lockRows("plain@shop.test")).toEqual([]);

        for (const path of [plain, `${plain}/`, "/AUTH/user/emailpass", plain, `${plain}/`]) {
          expect([path, (await post(path, WRONG)).status]).toEqual([path, 401]);
        }
        expect((await lockRows("plain@shop.test")).map((r) => r.failures)).toEqual([5, 5]);
        // Locked: the right password is refused in every form of the path.
        for (const path of [plain, `${plain}/`, "/AUTH/user/emailpass"]) {
          expect([path, (await post(path, RIGHT)).status]).toEqual([path, 401]);
        }
        for (const path of notPlain) {
          expect([path, (await post(path, RIGHT)).status]).toEqual([path, 404]);
        }
      });

      it("an address with no account is counted and costs the same password work (no timing)", async () => {
        await staffLogin("known@shop.test");
        const burn = jest.spyOn(equaliser, "burnPasswordCheck");

        // Core checks no password for an unknown address: the equaliser does that work.
        expect((await login("ghost@shop.test", WRONG)).status).toBe(401);
        expect(burn).toHaveBeenCalledTimes(1);
        expect(burn).toHaveBeenCalledWith(WRONG);
        // A real account's password is checked by core itself: nothing added.
        expect((await login("known@shop.test", WRONG)).status).toBe(401);
        expect(burn).toHaveBeenCalledTimes(1);

        // Both leave the same rows, so no lookup tells them apart either.
        const strip = (rows: { network: string; failures: number }[]) =>
          rows.map((r) => ({ network: r.network, failures: r.failures }));
        expect(strip(await lockRows("ghost@shop.test"))).toEqual(
          strip(await lockRows("known@shop.test")),
        );

        for (let i = 0; i < 4; i++) await login("ghost@shop.test", WRONG);
        const rows = await lockRows("ghost@shop.test");
        expect(rows.map((r) => r.failures)).toEqual([5, 5]);
        expect(rows.find((r) => r.network !== "*")!.locked_until).not.toBeNull();
        expect(rows.find((r) => r.network === "*")!.locked_until).toBeNull();
        expect((await login("ghost@shop.test", WRONG)).status).toBe(401);
        const [entry] = await signIns("auth.lockout");
        expect(entry).toMatchObject({
          user_id: null,
          email_hash: accountKey("ghost@shop.test"),
          detail: "network",
        });
        expect(JSON.stringify(entry)).not.toContain("ghost@shop.test");
      });

      it("a lock ends after 15 minutes; attempts while locked do not extend it; a sign-in clears the count", async () => {
        await staffLogin("lock3@shop.test");
        for (let i = 0; i < 5; i++) await login("lock3@shop.test", WRONG);
        const before = await lockRows("lock3@shop.test");

        later(10 * MINUTE);
        expect((await login("lock3@shop.test", RIGHT)).status).toBe(401);
        expect((await login("lock3@shop.test", WRONG)).status).toBe(401);
        expect(await lockRows("lock3@shop.test")).toEqual(before);

        later(5 * MINUTE + 1000);
        expect((await login("lock3@shop.test", RIGHT)).status).toBe(200);
        expect(await lockRows("lock3@shop.test")).toEqual([]);

        // Four wrong, one right, four wrong: never five in a row, never locked.
        for (let i = 0; i < 4; i++) await login("lock3@shop.test", WRONG);
        expect((await login("lock3@shop.test", RIGHT)).status).toBe(200);
        for (let i = 0; i < 4; i++) await login("lock3@shop.test", WRONG);
        expect((await login("lock3@shop.test", RIGHT)).status).toBe(200);

        // Wrong passwords more than 15 minutes apart are not added up.
        for (let i = 0; i < 4; i++) await login("lock3@shop.test", WRONG);
        later(16 * MINUTE);
        for (let i = 0; i < 4; i++) await login("lock3@shop.test", WRONG);
        expect((await login("lock3@shop.test", RIGHT)).status).toBe(200);
      });

      it("the thresholds are an Owner-only setting; many networks lock the account everywhere; unlock", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const support = await staffUser(container, "support_readonly");
        const value = { lock_network_failures: 3, lock_account_failures: 10 };
        const save = (headers: object) =>
          api.post("/admin/settings/staff_login", { value }, { headers, ...ok });
        expect((await save(manager.headers)).status).toBe(403);
        const saved = await save(owner.headers);
        expect(saved.status).toBe(200);
        expect(saved.data.value).toMatchObject({ ...value, lock_minutes: 15, idle_minutes: 30 });

        const user = await staffLogin("lock4@shop.test");
        // Three networks, three wrong passwords each (each network is locked at its third)...
        for (const net of ["10.1.1", "10.1.2", "10.1.3"]) {
          for (let i = 0; i < 3; i++) await login("lock4@shop.test", WRONG, net);
          expect((await login("lock4@shop.test", RIGHT, net)).status).toBe(401);
        }
        // ...a fourth network is still fine until the tenth failure overall.
        expect((await login("lock4@shop.test", WRONG, "10.1.4")).status).toBe(401);
        const everywhere = await login("lock4@shop.test", RIGHT, "10.1.5");
        expect(everywhere.status).toBe(401);
        expect(everywhere.data).toEqual({
          type: "unauthorized",
          message: "Invalid email or password",
        });
        expect((await signIns("auth.lockout")).map((e) => e.detail)).toEqual([
          "network",
          "network",
          "network",
          "account",
        ]);
        const staff = async () =>
          (await api.get("/admin/staff", { headers: owner.headers, ...ok })).data.staff.find(
            (s: { id: string }) => s.id === user.id,
          );
        expect((await staff()).locked).toMatchObject({ everywhere: true });

        // Unlock needs staff.manage; a refused unlock changes nothing.
        const unlock = (id: string, headers: object) =>
          api.post(`/admin/users/${id}/unlock`, {}, { headers, ...ok });
        expect((await unlock(user.id, support.headers)).status).toBe(403);
        expect((await login("lock4@shop.test", RIGHT, "10.1.5")).status).toBe(401);
        expect((await unlock("user_missing", owner.headers)).status).toBe(404);

        const done = await unlock(user.id, owner.headers);
        expect(done.status).toBe(200);
        expect(await lockRows("lock4@shop.test")).toEqual([]);
        expect((await staff()).locked).toBeNull();
        // Also on a network that was locked on its own.
        expect((await login("lock4@shop.test", RIGHT, "10.1.1")).status).toBe(200);
        const [entry] = await audits("user.unlock");
        expect(entry).toMatchObject({
          entity_id: user.id,
          actor_user_id: owner.user.id,
          before: { everywhere: true, networks: 3 },
          after: { locked_until: null },
        });
        expect(JSON.stringify(entry)).not.toContain(accountKey("lock4@shop.test"));
      });

      it("customer sign-ins are not counted here", async () => {
        for (let i = 0; i < 6; i++) {
          const res = await api.post(
            "/auth/customer/phonepass",
            { identifier: "01711000000", password: WRONG },
            { headers: { "x-forwarded-for": from(NET_A) }, ...ok },
          );
          expect(res.status).not.toBe(200);
        }
        expect(await pg()("staff_login_lock").select("id")).toEqual([]);
      });
    });

    describe("staff password rules (#288)", () => {
      const register = (email: string, password: unknown) =>
        api.post(
          "/auth/user/emailpass/register",
          { email, password },
          { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
        );
      const history = (email: string) =>
        pg()("staff_password_history")
          .where({ account_key: accountKey(email) })
          .select("password_hash");

      it("a new login needs 12 characters and a password that is not a common one", async () => {
        const short = await register("new1@shop.test", "elevenchars");
        expect(short.status).toBe(400);
        expect(short.data).toEqual({
          type: "invalid_data",
          message: "Use at least 12 characters. / অন্তত 12 অক্ষর দিন।",
        });
        for (const common of ["password1234", "PassWord1234", "qwertyuiop123"]) {
          const res = await register("new1@shop.test", common);
          expect(res.status).toBe(400);
          expect(res.data.message).toMatch(/too common/);
        }
        expect((await register("new1@shop.test", "x".repeat(129))).status).toBe(400);
        // Nothing was created by the refused attempts.
        const identities = await getContainer()
          .resolve(Modules.AUTH)
          .listProviderIdentities({ entity_id: "new1@shop.test" });
        expect(identities).toEqual([]);

        const fine = "a fine long passphrase";
        expect((await register("new1@shop.test", fine)).status).toBe(200);
        const rows = await history("new1@shop.test");
        expect(rows).toHaveLength(1);
        expect(rows[0]!.password_hash).toMatch(/^scrypt\$/);
        expect(rows[0]!.password_hash).not.toContain(fine);
      });

      it("the daily job deletes the old hashes of people who left and of addresses that are not staff", async () => {
        const container = getContainer();
        await staffLogin("stays@shop.test");
        const off = await staffLogin("switched-off@shop.test");
        const gone = await staffLogin("deleted@shop.test");
        expect((await register("outsider@shop.test", RIGHT)).status).toBe(200);
        await container
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .createStaffSecurities({ user_id: off.id, disabled: true });
        await container.resolve(Modules.USER).deleteUsers([gone.id]);
        const all = ["stays", "switched-off", "deleted", "outsider"].map((n) => `${n}@shop.test`);
        const left = async () => {
          const keys = (await pg()("staff_password_history").select("account_key")).map(
            (r: { account_key: string }) => r.account_key,
          );
          return all.filter((email) => keys.includes(accountKey(email)));
        };
        const age = (days: number) =>
          pg()("staff_password_history").update({
            created_at: new Date(Date.now() - days * 24 * 60 * MINUTE),
          });

        await age(29);
        await pruneStaffLoginLocksJob(container);
        expect(await left()).toEqual(all);

        // No answer about who is staff, or an empty one: nothing is deleted.
        await age(31);
        const users = container.resolve(Modules.USER);
        const list = jest.spyOn(users, "listUsers");
        list.mockResolvedValueOnce([]);
        await pruneStaffLoginLocksJob(container);
        list.mockRejectedValueOnce(new Error("no answer"));
        await pruneStaffLoginLocksJob(container);
        expect(list).toHaveBeenCalledTimes(2);
        list.mockRestore();
        expect(await left()).toEqual(all);

        await pruneStaffLoginLocksJob(container);
        expect(await left()).toEqual(["stays@shop.test"]);
      });

      it("the reset link: weak or used passwords are refused without using the link up", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const saved = await api.post(
          "/admin/settings/staff_login",
          { value: { password_history: 2 } },
          { headers: owner.headers, ...ok },
        );
        expect(saved.status).toBe(200);
        const email = "reset1@shop.test";
        await staffLogin(email);
        const { jwtSecret } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
          .projectConfig.http as { jwtSecret: string };
        const link = async () => {
          const { result } = await generateResetPasswordTokenWorkflow(container).run({
            input: { entityId: email, actorType: "user", provider: "emailpass", secret: jwtSecret },
          });
          return { authorization: `Bearer ${result}` };
        };
        const update = (headers: object, password: string) =>
          api.post(
            "/auth/user/emailpass/update",
            { email, password },
            { headers: { ...headers, "x-forwarded-for": from("192.0.2") }, ...ok },
          );

        const first = await link();
        const weak = await update(first, "too-short");
        expect(weak.status).toBe(400);
        expect(weak.data.message).toMatch(/^Use at least 12 characters\./);
        expect((await update(first, "Password12345")).status).toBe(400);
        const current = await update(first, RIGHT);
        expect(current.status).toBe(400);
        expect(current.data.message).toMatch(/used this password recently/);
        // The link was not used up by the refusals.
        const second = "second-pw-" + randomUUID();
        expect((await update(first, second)).status).toBe(200);
        expect((await login(email, second)).status).toBe(200);
        expect((await login(email, RIGHT, NET_B)).status).toBe(401);
        // Used once: the same link sets nothing again.
        const again = await update(first, "third-pw-" + randomUUID());
        expect(again.status).toBe(401);
        expect(again.data.message).toMatch(/^This reset link does not work/);

        // The last two passwords cannot come back (history = 2: RIGHT, second).
        for (const old of [RIGHT, second]) {
          const res = await update(await link(), old);
          expect(res.status).toBe(400);
          expect(res.data.message).toMatch(/used this password recently/);
        }
        const third = "third-pw-" + randomUUID();
        expect((await update(await link(), third)).status).toBe(200);
        // Two are kept: RIGHT has dropped out and may be used again.
        const rows = await history(email);
        expect(rows).toHaveLength(2);
        for (const pw of [RIGHT, second, third]) {
          expect(JSON.stringify(rows)).not.toContain(pw);
        }
        expect((await update(await link(), RIGHT)).status).toBe(200);
        expect((await login(email, RIGHT, "10.2.2")).status).toBe(200);
      });
    });

    describe("sign-in log and the reset link (#288)", () => {
      const UA = { "user-agent": "TestBrowser/1.0" };
      const me = (headers: object) => api.get("/admin/users/me", { headers, ...ok });
      const bearerOf = (res: Answer) => ({ authorization: `Bearer ${String(res.data.token)}` });
      const nextSecond = () => new Promise((r) => setTimeout(r, 1000 - (Date.now() % 1000) + 20));

      it("every sign-in is logged with the address and browser; never a password, never an unknown address", async () => {
        const user = await staffLogin("log1@shop.test");
        expect((await login("log1@shop.test", RIGHT, NET_A, UA)).status).toBe(200);
        expect((await login("log1@shop.test", WRONG, NET_A, UA)).status).toBe(401);
        expect((await login("nobody-log@shop.test", WRONG, NET_A, UA)).status).toBe(401);

        const [ok1, ...moreOk] = await signIns("auth.login");
        expect(moreOk).toHaveLength(0);
        expect(ok1).toMatchObject({
          user_id: user.id,
          email_hash: null,
          detail: null,
          user_agent: "TestBrowser/1.0",
        });
        expect(ok1!.ip).toMatch(/^198\.51\.100\.\d+$/);
        const failed = await signIns("auth.login_failed");
        expect(failed).toHaveLength(2);
        expect(failed[0]).toMatchObject({
          user_id: user.id,
          email_hash: null,
          user_agent: "TestBrowser/1.0",
          detail: "wrong_password",
        });
        expect(failed[1]).toMatchObject({
          user_id: null,
          email_hash: accountKey("nobody-log@shop.test"),
          detail: "wrong_password",
        });

        // Locked: the refusal is logged as such, also for the right password.
        for (let i = 0; i < 4; i++) await login("log1@shop.test", WRONG);
        expect((await login("log1@shop.test", RIGHT)).status).toBe(401);
        const all = await signIns("auth.login_failed");
        expect(all.at(-1)).toMatchObject({ user_id: user.id, detail: "locked" });
        expect(await signIns("auth.login")).toHaveLength(1);

        const text = JSON.stringify(await pg()("staff_sign_in_log"));
        for (const secret of [RIGHT, WRONG, "nobody-log@shop.test", "log1@shop.test"]) {
          expect(text).not.toContain(secret);
        }
        // None of this is in the activity log, which is kept for ever.
        const kept = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({});
        expect(kept.filter((e) => e.action.startsWith("auth."))).toEqual([]);

        // Read by staff.manage (Owner) only, not by everyone with audit.view; newest first; deleted after 180 days.
        const owner = await staffUser(getContainer(), "owner");
        const sales = await staffUser(getContainer(), "support_readonly");
        const read = (headers: object, query = "") =>
          api.get(`/admin/sign-in-log${query}`, { headers, ...ok });
        expect((await read(sales.headers)).status).toBe(403);
        const manager = await staffUser(getContainer(), "manager");
        expect((await api.get("/admin/audit", { headers: manager.headers, ...ok })).status).toBe(
          200,
        );
        const refused = await read(manager.headers);
        expect(refused.status).toBe(403);
        expect(refused.data.entries).toBeUndefined();
        const listed = await read(owner.headers, `?action=auth.login_failed&user_id=${user.id}`);
        expect(listed.status).toBe(200);
        expect(listed.data.count).toBe(all.filter((e) => e.user_id === user.id).length);
        expect(listed.data.entries[0]).toMatchObject({ detail: "locked", user_id: user.id });
        // Without a staff account: nothing of what was typed, not even the hash (issue 1922).
        const strangers = await read(owner.headers, "?user_id=none");
        expect(strangers.data.count).toBe(1);
        expect(strangers.data.entries[0]).toMatchObject({
          user_id: null,
          action: "auth.login_failed",
        });
        expect(JSON.stringify(strangers.data)).not.toMatch(/nobody-log|email_hash/);
        expect((await read(manager.headers, "?user_id=none")).status).toBe(403);
        expect((await read(owner.headers, "?limit=500")).status).toBe(400);
        // The number of left-out entries belongs to nobody: not under the strangers.
        await pg()("staff_sign_in_log").insert({
          id: "ssil_left_out",
          action: LEFT_OUT,
          detail: "auth.login_failed 3",
        });
        expect((await read(owner.headers, "?user_id=none")).data.count).toBe(1);
        expect((await read(owner.headers, `?action=${LEFT_OUT}`)).data.count).toBe(1);
        await pg()("staff_sign_in_log").where({ id: "ssil_left_out" }).del();

        const day = 24 * 3600_000;
        const before = (await pg()("staff_sign_in_log").count("id as n").first()) as { n: string };
        await pg()("staff_sign_in_log").insert([
          { id: "ssil_old", action: "auth.login", created_at: new Date(Date.now() - 181 * day) },
          { id: "ssil_recent", action: "auth.login", created_at: new Date(Date.now() - 179 * day) },
        ]);
        await pruneStaffLoginLocksJob(getContainer());
        const left = await pg()("staff_sign_in_log").select("id");
        expect(left).toHaveLength(Number(before.n) + 1);
        expect(left.map((r: { id: string }) => r.id)).toContain("ssil_recent");
        expect(left.map((r: { id: string }) => r.id)).not.toContain("ssil_old");
      });

      it("the right password of a switched-off account is logged as such, also after it is on again", async () => {
        const user = await staffLogin("log-off@shop.test");
        const owner = await staffUser(getContainer(), "owner");
        const turn = async (to: "enable" | "disable") =>
          expect(
            (await api.post(`/admin/users/${user.id}/${to}`, {}, { headers: owner.headers, ...ok }))
              .status,
          ).toBe(200);
        await turn("disable");
        await login("log-off@shop.test", RIGHT);
        await turn("enable");
        await login("log-off@shop.test", RIGHT);
        expect(await signIns("auth.login")).toMatchObject([
          { user_id: user.id, detail: "switched_off" },
          { user_id: user.id, detail: null },
        ]);
      });

      it("a two-factor code is logged when it works and when it is refused; never the code", async () => {
        const email = "log2fa@shop.test";
        const user = await staffLogin(email);
        const post = (path: string, body: object, headers: object) =>
          api.post(path, body, {
            headers: { "x-forwarded-for": from("192.0.2"), ...headers },
            ...ok,
          }) as Promise<Answer>;
        const first = bearerOf(await login(email, RIGHT));
        const started = await post("/auth/mfa/factors", { provider: "totp" }, first);
        expect(started.status).toBe(200);
        // The entry in the authenticator app: the shop and the person (issue 2137).
        const entry = decodeURIComponent(String(started.data.otpauth_url));
        expect(entry).not.toContain("Medusa");
        expect(entry).toContain(email);
        const code = totp(String(started.data.secret));
        const { id } = started.data.mfa_factor as { id: string };
        expect((await post(`/auth/mfa/factors/${id}/verify`, { code }, first)).status).toBe(200);

        const pending = await login(email, RIGHT);
        expect(pending.data).toMatchObject({ mfa_required: true });
        const challenge = (pending.data.mfa_challenge as { id: string }).id;
        const answer = (value: string) =>
          post(
            `/auth/mfa/challenges/${challenge}/verify`,
            { method: "totp", code: value },
            { ...bearerOf(pending), ...UA },
          );
        const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
        expect((await answer(wrong)).status).toBe(400);
        expect((await answer(code)).status).toBe(200);

        expect((await signIns("auth.login")).map((e) => e.detail)).toEqual([
          null,
          "two_factor_pending",
          "two_factor",
        ]);
        const failed = await signIns("auth.login_failed");
        expect(failed).toHaveLength(1);
        for (const row of [failed[0], (await signIns("auth.login"))[2]]) {
          expect(row).toMatchObject({
            user_id: user.id,
            email_hash: null,
            detail: "two_factor",
            user_agent: "TestBrowser/1.0",
          });
          expect(row!.ip).toMatch(/^192\.0\.2\./);
        }
        const kept = (await pg()("staff_sign_in_log").select(
          "action",
          "user_id",
          "email_hash",
          "detail",
          "user_agent",
        )) as object[];
        for (const secret of [code, wrong]) {
          expect(kept.flatMap((r) => Object.values(r))).not.toContain(secret);
        }
      });

      it("a two-factor account that gets the Developer role is switched off: neither step is logged as a sign-in", async () => {
        const email = "log-dev@shop.test";
        const user = await staffLogin(email);
        const post = (path: string, body: object, headers: object) =>
          api.post(path, body, {
            headers: { "x-forwarded-for": from("192.0.2"), ...headers },
            ...ok,
          }) as Promise<Answer>;
        const first = bearerOf(await login(email, RIGHT));
        const started = await post("/auth/mfa/factors", { provider: "totp" }, first);
        const code = () => totp(String(started.data.secret));
        const { id } = started.data.mfa_factor as { id: string };
        const verified = await post(`/auth/mfa/factors/${id}/verify`, { code: code() }, first);
        expect(verified.status).toBe(200);

        const owner = await staffUser(getContainer(), "owner");
        const given = await post(
          `/admin/users/${user.id}/role`,
          { role: "developer" },
          owner.headers,
        );
        expect(given.status).toBe(200);

        // The two-factor setup is kept, so the second step still comes.
        const pending = await login(email, RIGHT);
        expect(pending.data).toMatchObject({ mfa_required: true });
        const { id: challenge } = pending.data.mfa_challenge as { id: string };
        const answer = await post(
          `/auth/mfa/challenges/${challenge}/verify`,
          { method: "totp", code: code() },
          bearerOf(pending),
        );
        expect(answer.status).toBe(200);
        expect((await signIns("auth.login")).map((e) => e.detail)).toEqual([
          null,
          "switched_off",
          "switched_off",
        ]);
      });

      it("a flood of failed sign-ins and reset requests is capped by the hour, and leaves a trace", async () => {
        const errors: string[] = [];
        const container = getContainer();
        const scope = {
          resolve: (key: string) =>
            key === ContainerRegistrationKeys.LOGGER
              ? { error: (m: string) => errors.push(m) }
              : container.resolve(key),
        };
        const req = { scope, ip: "198.51.100.7", get: () => "TestBrowser/1.0" } as never;
        const at = Date.parse("2026-12-24T11:59:00Z");
        staffClock.now = () => at;
        const flood = async (
          action: SignInAction,
          n: number,
          userId: string | null = "user_flood",
        ) => {
          for (let i = 0; i < n; i++) {
            recordSignIn(req, action, { userId, emailHash: "0".repeat(32) });
          }
          await signInLogWritten();
        };
        const count = async (action: string) => (await signIns(action)).length;

        await flood("auth.password_reset_requested", SIGN_IN_LOG_HOURLY_CAP);
        expect(await signIns(LEFT_OUT)).toEqual([]);
        await flood("auth.password_reset_requested", 7);
        await flood("auth.password_reset_requested", 5);
        expect(await count("auth.password_reset_requested")).toBe(SIGN_IN_LOG_HOURLY_CAP);
        expect(await signIns(LEFT_OUT)).toEqual([
          {
            user_id: null,
            email_hash: null,
            detail: "auth.password_reset_requested 12",
            ip: null,
            user_agent: null,
          },
        ]);
        expect(errors).toHaveLength(1);
        expect(errors[0]).not.toContain("198.51.100");

        // Counted apart: that flood does not hide a failed sign-in.
        await flood("auth.login_failed", SIGN_IN_LOG_HOURLY_CAP + 3);
        expect(await count("auth.login_failed")).toBe(SIGN_IN_LOG_HOURLY_CAP);
        expect((await signIns(LEFT_OUT)).map((r) => r.detail).sort()).toEqual([
          "auth.login_failed 3",
          "auth.password_reset_requested 12",
        ]);
        expect(errors).toHaveLength(2);

        // Rows without a staff user share one more counter, whatever their action.
        const mixed = [
          "auth.login",
          "auth.lockout",
          "auth.login_failed",
          "auth.password_reset_requested",
          "auth.password_reset_completed",
        ] as const;
        for (const action of mixed) await flood(action, 30, null);
        expect(
          await pg()("staff_sign_in_log").where({ user_id: null }).whereNot({ action: LEFT_OUT }),
        ).toHaveLength(SIGN_IN_LOG_HOURLY_CAP);
        expect((await signIns(LEFT_OUT)).map((r) => r.detail).sort()).toEqual([
          "auth.login_failed 3",
          "auth.password_reset_requested 12",
          "no_staff_user 50",
        ]);
        expect(errors).toHaveLength(3);
        await pg()("staff_sign_in_log")
          .where({ user_id: null })
          .whereNot({ action: LEFT_OUT })
          .del();

        // These are written for a staff account whatever the count.
        const always = [
          "auth.login",
          "auth.lockout",
          "auth.password_reset_completed",
          "auth.session_expired",
        ] as const;
        for (const action of always) {
          recordSignIn(req, action, { userId: "user_flood" });
          expect(await signIns(action)).toHaveLength(1);
        }

        // The next hour starts again.
        staffClock.now = () => at + 2 * MINUTE;
        await flood("auth.login_failed", 2);
        expect(await count("auth.login_failed")).toBe(SIGN_IN_LOG_HOURLY_CAP + 2);
        expect(await signIns(LEFT_OUT)).toHaveLength(3);
      });

      it("outsiders cannot push out staff rows, and no answer waits for the log", async () => {
        const at = Date.parse("2026-12-24T13:10:00Z");
        const user = await staffLogin("flooded@shop.test");
        // A login registered without an invite: core answers 200, there is no staff user.
        await api.post(
          "/auth/user/emailpass/register",
          { email: "outsider@shop.test", password: RIGHT },
          { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
        );
        staffClock.now = () => at;
        const scope = getContainer();
        const req = { scope, ip: "198.51.100.7", get: () => "TestBrowser/1.0" } as never;
        for (let i = 0; i < SIGN_IN_LOG_HOURLY_CAP; i++) {
          recordSignIn(req, "auth.login", { userId: null, emailHash: "0".repeat(32) });
        }
        expect((await login("outsider@shop.test", RIGHT)).status).toBe(200);
        expect((await login("nobody-flood@shop.test", WRONG)).status).toBe(401);
        expect(await signIns("auth.login")).toHaveLength(SIGN_IN_LOG_HOURLY_CAP);
        expect(await signIns("auth.login_failed")).toEqual([]);
        expect((await signIns(LEFT_OUT)).map((r) => r.detail)).toEqual(["no_staff_user 2"]);

        expect((await login("flooded@shop.test", WRONG)).status).toBe(401);
        expect((await login("flooded@shop.test", RIGHT)).status).toBe(200);
        expect(await signIns("auth.login_failed")).toMatchObject([{ user_id: user.id }]);
        expect((await signIns("auth.login")).filter((r) => r.user_id === user.id)).toHaveLength(1);

        // The log table is locked: every route still answers, for staff and unknown alike.
        const trx = await lockingTrx();
        try {
          await trx.raw("lock table staff_sign_in_log in access exclusive mode");
          for (const email of ["flooded@shop.test", "nobody-flood@shop.test"]) {
            expect((await login(email, WRONG)).status).toBe(401);
            const reset = await api.post(
              "/auth/user/emailpass/reset-password",
              { identifier: email },
              { headers: { "x-forwarded-for": from("203.0.113") }, ...ok },
            );
            expect(reset.status).toBe(201);
          }
        } finally {
          await trx.rollback();
        }
        expect(await signIns("auth.password_reset_requested")).toMatchObject([
          { user_id: user.id },
        ]);
      });

      it("failed sign-ins of one account do not use up the rows of another", async () => {
        const scope = getContainer();
        const req = { scope, ip: "198.51.100.7", get: () => "TestBrowser/1.0" } as never;
        const at = Date.parse("2026-12-24T21:10:00Z");
        staffClock.now = () => at;
        for (let i = 0; i < SIGN_IN_LOG_HOURLY_CAP + 6; i++) {
          recordSignIn(req, "auth.login_failed", { userId: "user_target" });
        }
        recordSignIn(req, "auth.login_failed", { userId: "user_other" });
        const failed = await signIns("auth.login_failed");
        expect(failed.filter((r) => r.user_id === "user_target")).toHaveLength(
          SIGN_IN_LOG_HOURLY_CAP,
        );
        expect(failed.filter((r) => r.user_id === "user_other")).toHaveLength(1);
        expect(await signIns(LEFT_OUT)).toMatchObject([
          { user_id: "user_target", detail: "auth.login_failed 6" },
        ]);
      });

      it("Forgot password answers before its work: the same for every address, nothing for a bad request", async () => {
        const user = await staffLogin("later@shop.test");
        const ask = (body: object) =>
          api.post("/auth/user/emailpass/reset-password", body, {
            headers: { "x-forwarded-for": from("192.0.2") },
            ...ok,
          }) as Promise<Answer>;
        // Neither the lookup nor the token can be done while these are locked.
        const trx = await lockingTrx();
        let known: Answer, unknown: Answer;
        try {
          await trx.raw(
            `lock table provider_identity, auth_password_reset_token in access exclusive mode`,
          );
          known = await ask({ identifier: "later@shop.test" });
          unknown = await ask({ identifier: "nobody-later@shop.test" });
        } finally {
          await trx.rollback();
        }
        expect(known.status).toBe(201);
        expect(shape(unknown)).toEqual(shape(known));
        const rows = await signIns("auth.password_reset_requested");
        expect(rows.map((r) => r.user_id)).toEqual([user.id, null]);
        for (const r of rows) {
          expect(r.ip).toMatch(/^192\.0\.2\./);
          expect(r.user_agent).toBeTruthy();
        }
        // The work went on to the end: a link for the account, none for the other address.
        expect(
          (await pg()("auth_password_reset_token").select("entity_id")).map((r) => r.entity_id),
        ).toEqual(["later@shop.test"]);

        for (const body of [{}, { identifier: 7 }]) expect((await ask(body)).status).toBe(400);
        expect(await signIns("auth.password_reset_requested")).toHaveLength(2);
      });

      it("a log that cannot keep up: rows with a counter are only counted, the others kept; each has its own time", async () => {
        const errors: string[] = [];
        const container = getContainer();
        const scope = {
          resolve: (key: string) =>
            key === ContainerRegistrationKeys.LOGGER
              ? { error: (m: string) => errors.push(m) }
              : container.resolve(key),
        };
        const req = { scope, ip: "198.51.100.7", get: () => "TestBrowser/1.0" } as never;
        const at = Date.parse("2026-12-24T15:10:00Z");
        staffClock.now = () => at;
        const outsider = { userId: null, emailHash: "0".repeat(32) };
        const always = [
          "auth.login",
          "auth.lockout",
          "auth.password_reset_completed",
          "auth.session_expired",
        ] as const;
        const trx = await lockingTrx();
        try {
          await trx.raw("lock table staff_sign_in_log in access exclusive mode");
          for (let i = 0; i < SIGN_IN_LOG_MAX_WAITING + 500; i++) {
            recordSignIn(req, "auth.login_failed", outsider);
          }
          recordSignIn(req, "auth.login_failed", { userId: "user_flood" });
          for (const action of always) recordSignIn(req, action, { userId: "user_flood" });
          expect(errors).toHaveLength(1);
          expect(errors[0]).toMatch(/rows are waiting/);
          staffClock.now = () => at + 5 * MINUTE;
        } finally {
          await trx.rollback();
        }
        // 1,500 outsider rows: 100 written, the rest counted, those that never waited included.
        expect(await signIns("auth.login_failed")).toHaveLength(SIGN_IN_LOG_HOURLY_CAP);
        expect((await signIns(LEFT_OUT)).map((r) => r.detail).sort()).toEqual([
          "auth.login_failed 1",
          "no_staff_user 1400",
        ]);
        for (const action of always) {
          expect(await signIns(action)).toMatchObject([{ user_id: "user_flood" }]);
        }
        const times = await pg()("staff_sign_in_log").distinct("created_at");
        expect(times).toEqual([{ created_at: new Date(at) }]);
        expect(errors).toHaveLength(3); // too many waiting, and one per counter
      });

      it("the log goes on after a write that fails, also when its error cannot be logged", async () => {
        const container = getContainer();
        const errors: string[] = [];
        let logger: { error: (m: string) => void } = { error: (m) => errors.push(m) };
        let broken = true;
        const scope = {
          resolve: (key: string) => {
            if (key === ContainerRegistrationKeys.LOGGER) return logger;
            if (key === ContainerRegistrationKeys.PG_CONNECTION && broken) {
              return {
                raw: () =>
                  Promise.reject(Object.assign(new Error("secret text"), { code: "57P01" })),
              };
            }
            return container.resolve(key);
          },
        };
        const req = { scope, ip: "198.51.100.7", get: () => "TestBrowser/1.0" } as never;
        recordSignIn(req, "auth.login", { userId: "user_1" });
        await signInLogWritten();
        expect(errors).toEqual([
          "[staff login] sign-in log write failed (auth.login): Error 57P01",
        ]);
        logger = {
          error: () => {
            throw new Error("logger down");
          },
        };
        recordSignIn(req, "auth.login", { userId: "user_2" });
        await signInLogWritten();
        broken = false;
        recordSignIn(req, "auth.login", { userId: "user_3" });
        expect(await signIns("auth.login")).toMatchObject([{ user_id: "user_3" }]);
      });

      it("an address saved with capitals is a staff account like any other: log, reset link, old sessions", async () => {
        const container = getContainer();
        const { jwtSecret } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
          .projectConfig.http as { jwtSecret: string };
        const email = "Shop.Owner@Shop.test";
        const user = await staffLogin(email);
        const hour = Date.parse("2026-12-24T17:10:00Z");
        const now = staffClock.now;

        // Outsiders have used up their rows of this hour.
        staffClock.now = () => hour;
        const outside = { scope: container, ip: "198.51.100.7", get: () => "TestBrowser/1.0" };
        for (let i = 0; i <= SIGN_IN_LOG_HOURLY_CAP; i++) {
          recordSignIn(outside as never, "auth.login", { userId: null, emailHash: "0".repeat(32) });
        }
        expect((await login(email, WRONG)).status).toBe(401);
        expect((await login(email.toLowerCase(), WRONG)).status).toBe(401);
        const asked = await api.post(
          "/auth/user/emailpass/reset-password",
          { identifier: email },
          { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
        );
        expect(asked.status).toBe(201);
        await answeredWorkDone();
        await signInLogWritten();
        staffClock.now = now;
        expect(await signIns("auth.login_failed")).toMatchObject([
          { user_id: user.id, email_hash: null },
          { user_id: user.id, email_hash: null },
        ]);
        expect(await signIns("auth.password_reset_requested")).toMatchObject([
          { user_id: user.id, email_hash: null },
        ]);

        // The link asked for is one for this login, whatever spelling was typed.
        const links = async () => {
          await answeredWorkDone();
          return (
            await pg()("auth_password_reset_token").whereNull("deleted_at").select("entity_id")
          ).map((r) => r.entity_id);
        };
        expect(await links()).toEqual([email]);
        await pg()("auth_password_reset_token").del();
        const small = await api.post(
          "/auth/user/emailpass/reset-password",
          { identifier: email.toLowerCase() },
          { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
        );
        expect(small.status).toBe(201);
        expect(await links()).toEqual([email]);

        // Every spelling shares one count and one lock, and signs in with the right password.
        for (const typed of [email.toLowerCase(), email.toUpperCase(), ` ${email} `]) {
          expect((await login(typed, RIGHT)).status).toBe(200);
          expect(await lockRows(email)).toEqual([]);
        }
        for (let i = 0; i < 5; i++) await login(i % 2 ? email : email.toLowerCase(), WRONG, NET_B);
        expect((await login(email, RIGHT, NET_B)).status).toBe(401);
        expect((await login(email.toLowerCase(), RIGHT, NET_B)).status).toBe(401);

        const before = bearerOf(await login(email.toLowerCase(), RIGHT));
        expect((await me(before)).status).toBe(200);
        expect((await signIns("auth.login")).filter((r) => r.user_id === user.id)).toHaveLength(4);

        const { result } = await generateResetPasswordTokenWorkflow(container).run({
          input: { entityId: email, actorType: "user", provider: "emailpass", secret: jwtSecret },
        });
        // Found: it stops only at the email connector, which this shop has not set up.
        const event = { entity_id: email, actor_type: "user", token: result };
        const env = { STOREFRONT_URL: "https://shop.example" };
        expect(await sendStaffPasswordReset(container, event, env)).toBe("no_connector");
        const next = CHANGED;
        const done = await api.post(
          "/auth/user/emailpass/update",
          { password: next },
          {
            headers: { authorization: `Bearer ${result}`, "x-forwarded-for": from("192.0.2") },
            ...ok,
          },
        );
        expect(done.status).toBe(200);
        expect((await me(before)).status).toBe(401);
        expect(await signIns("auth.password_reset_completed")).toMatchObject([
          { user_id: user.id, email_hash: null },
        ]);
        await nextSecond();
        expect((await login(email, next)).status).toBe(200);

        // No second account for the same address in another case.
        const owner = await staffUser(container, "owner");
        for (const spelling of [email, email.toLowerCase(), email.toUpperCase()]) {
          const invite = await api.post(
            "/admin/staff/invites",
            { email: spelling, role: "support_readonly" },
            { headers: owner.headers, ...ok },
          );
          expect(invite.status).toBe(400);
          expect(invite.data.message).toBe("This email already has a staff account.");
        }
      });

      it("two accounts that differ only in case are never mixed up", async () => {
        const container = getContainer();
        const { jwtSecret } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
          .projectConfig.http as { jwtSecret: string };
        const upper = await staffLogin("Twin@shop.test");
        const lower = await staffLogin("twin@shop.test");
        const sessions = {
          upper: bearerOf(await login("Twin@shop.test", RIGHT)),
          lower: bearerOf(await login("twin@shop.test", RIGHT)),
        };
        expect((await signIns("auth.login")).map((r) => r.user_id)).toEqual([upper.id, lower.id]);

        // Neither of them: the row says so instead of naming one.
        expect((await login("TWIN@shop.test", RIGHT)).status).toBe(401);
        expect(await signIns("auth.login_failed")).toMatchObject([
          { user_id: null, email_hash: accountKey("twin@shop.test") },
        ]);
        const event = { entity_id: "TWIN@shop.test", actor_type: "user", token: "t" };
        expect(await sendStaffPasswordReset(container, event)).toBe("skipped");

        // A login of nobody on the staff, with a third spelling: its sign-in takes back its own
        // attempt only, and names nobody.
        await api.post(
          "/auth/user/emailpass/register",
          { email: "TWIN@shop.test", password: OTHER },
          { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
        );
        const counts = async () => (await lockRows("twin@shop.test")).map((r) => r.failures);
        expect(await counts()).toEqual([1, 1]);
        expect((await login("TWIN@shop.test", OTHER)).status).toBe(200);
        expect(await counts()).toEqual([1, 1]);
        expect((await signIns("auth.login")).at(-1)).toMatchObject({
          user_id: null,
          email_hash: accountKey("twin@shop.test"),
        });

        const { result } = await generateResetPasswordTokenWorkflow(container).run({
          input: {
            entityId: "Twin@shop.test",
            actorType: "user",
            provider: "emailpass",
            secret: jwtSecret,
          },
        });
        const done = await api.post(
          "/auth/user/emailpass/update",
          { password: CHANGED },
          {
            headers: { authorization: `Bearer ${result}`, "x-forwarded-for": from("192.0.2") },
            ...ok,
          },
        );
        expect(done.status).toBe(200);
        expect((await me(sessions.upper)).status).toBe(401);
        expect((await me(sessions.lower)).status).toBe(200);
      });

      for (const [what, email, variant] of [
        ["in capitals", "guarded1@shop.test", "GUARDED1@shop.test"],
        ["in small letters", "Guarded3@Shop.test", "guarded3@shop.test"],
        ["with a space before it", "guarded2@shop.test", " guarded2@shop.test"],
      ] as const) {
        it(`a staff login comes before another login with the same address ${what}`, async () => {
          const container = getContainer();
          const { jwtSecret } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
            .projectConfig.http as { jwtSecret: string };
          const user = await staffLogin(email);
          const reg = await api.post(
            "/auth/user/emailpass/register",
            { email: variant, password: OTHER },
            { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
          );
          expect(reg.status).toBe(200);
          // The history of the staff login holds its own password only.
          const history = () =>
            pg()("staff_password_history").where({ account_key: digest(email) });
          expect(await history()).toHaveLength(1);

          // Both spellings are the staff member's, for signing in and for the reset link.
          for (const typed of [email, variant]) {
            expect((await login(typed, RIGHT)).status).toBe(200);
            const asked = await api.post(
              "/auth/user/emailpass/reset-password",
              { identifier: typed },
              { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
            );
            expect(asked.status).toBe(201);
            await answeredWorkDone();
            const links = pg()("auth_password_reset_token").whereNull("deleted_at");
            expect((await links.select("entity_id")).map((r) => r.entity_id)).toEqual([email]);
          }
          expect((await signIns("auth.login")).map((r) => r.user_id)).toEqual([user.id, user.id]);

          // One network: the other login's password is a wrong one, on the same count.
          for (let i = 0; i < 4; i++) await login(email, WRONG);
          expect((await login(variant, OTHER)).status).toBe(401);
          expect((await login(email, RIGHT)).status).toBe(401);
          expect((await login(variant, RIGHT)).status).toBe(401);

          // Many networks: 50 wrong passwords lock the account everywhere.
          for (let net = 0; net < 15; net++) {
            const network = `10.9.${net}`;
            await login(email, WRONG, network);
            await login(variant, OTHER, network);
            await login(variant, WRONG, network);
          }
          expect((await login(email, RIGHT, "10.8.1")).status).toBe(401);

          // A reset link of the other login: no email, no lock cleared, no name, no session ended.
          const { result } = await generateResetPasswordTokenWorkflow(container).run({
            input: {
              entityId: variant,
              actorType: "user",
              provider: "emailpass",
              secret: jwtSecret,
            },
          });
          const event = { entity_id: variant, actor_type: "user", token: result };
          expect(await sendStaffPasswordReset(container, event)).toBe("skipped");
          const locks = await lockRows(email);
          const done = await api.post(
            "/auth/user/emailpass/update",
            { password: CHANGED },
            {
              headers: { authorization: `Bearer ${result}`, "x-forwarded-for": from("192.0.2") },
              ...ok,
            },
          );
          expect(done.status).toBe(200);
          expect(await lockRows(email)).toEqual(locks);
          expect(await signIns("auth.password_reset_completed")).toMatchObject([
            { user_id: null, email_hash: accountKey(email) },
          ]);
          const access = await container
            .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
            .getAccess(user.id);
          expect(access.sessions_revoked_at ?? null).toBeNull();
          expect(await history()).toHaveLength(1);

          // The staff member's own sign-in still starts the count again.
          later(16 * MINUTE);
          expect((await login(email, RIGHT, "10.8.2")).status).toBe(200);
          expect((await signIns("auth.login")).at(-1)).toMatchObject({ user_id: user.id });
        });
      }

      it("a letter that only looks like another one makes another address, with a count of its own", async () => {
        const email = "civil.indigo@shop.test";
        await staffLogin(email);
        // Capital I with a dot: lower() in PostgreSQL makes it an i, JavaScript does not.
        const typed = email.replaceAll("i", "\u0130");
        for (let i = 0; i < 5; i++) await login(email, WRONG);
        expect((await login(email, RIGHT)).status).toBe(401); // locked on this network
        const locks = await lockRows(email);
        for (const network of [NET_A, NET_B]) {
          expect((await login(typed, RIGHT, network)).status).toBe(401);
        }
        expect(await lockRows(email)).toEqual(locks);
        expect((await signIns("auth.login_failed")).slice(-2)).toMatchObject([
          { user_id: null, email_hash: accountKey(typed) },
          { user_id: null, email_hash: accountKey(typed) },
        ]);
      });

      it("an address with a NUL character is answered like an unknown one", async () => {
        const user = await staffLogin("nul@shop.test");
        const ask = (identifier: string) =>
          api.post(
            "/auth/user/emailpass/reset-password",
            { identifier },
            { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
          ) as Promise<Answer>;
        for (const typed of ["nul\0@shop.test", "nul@shop.test\0", "\0"]) {
          const unknown = await login("nobody-nul@shop.test", WRONG);
          expect(unknown.status).toBe(401);
          expect(shape(await login(typed, RIGHT))).toEqual(shape(unknown));
          expect((await ask(typed)).status).toBe(201);
        }
        // A login is not made for one either.
        const reg = await api.post(
          "/auth/user/emailpass/register",
          { email: "new\0nul@shop.test", password: RIGHT },
          { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
        );
        expect(reg.status).toBe(400);
        expect(reg.data.message).toBe("Enter a valid email address");
        // The customer sign-in: the same answer as for an address nobody has.
        const customer = (identifier: string) =>
          api.post(
            "/auth/customer/phonepass",
            { identifier, password: WRONG },
            { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
          ) as Promise<Answer>;
        const nobody = await customer("nobody-nul@shop.test");
        expect(nobody.status).toBe(401);
        expect(shape(await customer("nobody\0nul@shop.test"))).toEqual(shape(nobody));

        const rows = [
          ...(await signIns("auth.login_failed")),
          ...(await signIns("auth.password_reset_requested")),
        ];
        expect(rows).toHaveLength(9);
        expect(rows.filter((r) => r.user_id === user.id)).toEqual([]);
      });

      it("rows that are always written do not use up the waiting room of the others", async () => {
        const errors: string[] = [];
        const container = getContainer();
        const scope = {
          resolve: (key: string) =>
            key === ContainerRegistrationKeys.LOGGER
              ? { error: (m: string) => errors.push(m) }
              : container.resolve(key),
        };
        const req = { scope, ip: "198.51.100.7", get: () => "TestBrowser/1.0" } as never;
        const trx = await lockingTrx();
        try {
          await trx.raw("lock table staff_sign_in_log in access exclusive mode");
          for (let i = 0; i < SIGN_IN_LOG_MAX_WAITING + 1; i++) {
            recordSignIn(req, "auth.login", { userId: "user_busy" });
          }
          recordSignIn(req, "auth.login_failed", { userId: "user_busy" });
        } finally {
          await trx.rollback();
        }
        expect(await signIns("auth.login")).toHaveLength(SIGN_IN_LOG_MAX_WAITING + 1);
        expect(await signIns("auth.login_failed")).toHaveLength(1);
        expect(await signIns(LEFT_OUT)).toEqual([]);
        expect(errors).toEqual([]);
      });

      it("a server that stops writes the waiting rows and numbers first, but does not wait for ever", async () => {
        const container = getContainer();
        const at = Date.parse("2026-12-24T19:10:00Z");
        staffClock.now = () => at;
        const req = { scope: container, ip: "198.51.100.7", get: () => "TestBrowser/1.0" } as never;
        const outsiders = (n: number) => {
          for (let i = 0; i < n; i++) {
            recordSignIn(req, "auth.login_failed", { userId: null, emailHash: "0".repeat(32) });
          }
        };
        outsiders(SIGN_IN_LOG_HOURLY_CAP);
        await signInLogWritten();
        outsiders(4);
        // A reset link that is still being made: its rows come after its answer.
        afterAnswer(
          new Promise((done) => setTimeout(done, 200)).then(() =>
            recordSignIn(req, "auth.password_reset_requested", { userId: "user_last" }),
          ),
        );
        recordSignIn(req, "auth.login", { userId: "user_last" });
        // What core calls on every module when the server is asked to stop.
        const { __hooks } = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        await __hooks.onApplicationPrepareShutdown();
        const rows = await pg()("staff_sign_in_log").select("action", "detail");
        expect(rows).toHaveLength(SIGN_IN_LOG_HOURLY_CAP + 3);
        expect(rows).toContainEqual({ action: "auth.password_reset_requested", detail: null });
        expect(rows).toContainEqual({ action: "auth.login", detail: null });
        expect(rows).toContainEqual({ action: LEFT_OUT, detail: "no_staff_user 4" });

        const trx = await lockingTrx();
        try {
          await trx.raw("lock table staff_sign_in_log in access exclusive mode");
          recordSignIn(req, "auth.login", { userId: "user_last" });
          await signInLogBeforeStop(50); // resolves although the row cannot be written
        } finally {
          await trx.rollback();
        }
        expect(await signIns("auth.login")).toHaveLength(2);

        // Work after an answer that is stuck: the rows and numbers that wait are written anyway.
        let release = () => {};
        afterAnswer(new Promise<void>((done) => (release = done)));
        letGo.push(release);
        try {
          recordSignIn(req, "auth.login", { userId: "user_last" });
          outsiders(3);
          await signInLogBeforeStop(2000);
          // Read directly: `signIns` waits for the work that is stuck here.
          const logins = await pg()("staff_sign_in_log").where({ action: "auth.login" });
          expect(logins).toHaveLength(3);
          const numbers = await pg()("staff_sign_in_log")
            .select("detail")
            .where("action", LEFT_OUT);
          expect(numbers).toEqual([{ detail: "no_staff_user 7" }]);
        } finally {
          release();
        }
      });

      it("old sign-in log rows are deleted in batches; a prune that fails does not stop the others", async () => {
        const old = new Date(Date.now() - 181 * 24 * 60 * MINUTE);
        const add = () =>
          pg()("staff_sign_in_log").insert(
            Array.from({ length: 5 }, (_, i) => ({
              id: `ssil_b${i}`,
              action: "auth.login",
              created_at: i ? old : new Date(),
            })),
          );
        await add();
        expect(await pruneSignInLog(pgOf(getContainer()), Date.now(), 2)).toBe(4);
        expect(await pg()("staff_sign_in_log").select("id")).toEqual([{ id: "ssil_b0" }]);

        await pg()("staff_sign_in_log").del();
        await add();
        // The password history clean-up, which runs before it, fails.
        jest
          .spyOn(getContainer().resolve(Modules.USER), "listUsers")
          .mockRejectedValueOnce(new Error("no answer"));
        await pruneStaffLoginLocksJob(getContainer());
        expect(await pg()("staff_sign_in_log").select("id")).toEqual([{ id: "ssil_b0" }]);
      });

      it("the reset link: 15 minutes, stored hashed, works while locked, clears the lock, ends the sessions, single use, dies on switch-off; logged", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const email = "reset2@shop.test";
        const user = await staffLogin(email);
        const { jwtSecret } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
          .projectConfig.http as { jwtSecret: string };
        const link = async () => {
          const { result } = await generateResetPasswordTokenWorkflow(container).run({
            input: { entityId: email, actorType: "user", provider: "emailpass", secret: jwtSecret },
          });
          return { authorization: `Bearer ${result}` };
        };
        const update = (headers: object, password: string) =>
          api.post(
            "/auth/user/emailpass/update",
            { email, password },
            { headers: { ...headers, "x-forwarded-for": from("192.0.2") }, ...ok },
          );
        const liveLinks = () =>
          pg()("auth_password_reset_token").where({ entity_id: email }).whereNull("deleted_at");

        const before = bearerOf(await login(email, RIGHT, NET_B));
        expect((await me(before)).status).toBe(200);
        // Locked out on one network.
        for (let i = 0; i < 5; i++) await login(email, WRONG);
        expect((await login(email, RIGHT)).status).toBe(401);

        // "Forgot password": the same answer for a staff address and for any other; both logged.
        const ask = (identifier: string) =>
          api.post(
            "/auth/user/emailpass/reset-password",
            { identifier },
            { headers: { "x-forwarded-for": from("192.0.2") }, ...ok },
          ) as Promise<Answer>;
        const known = await ask(email);
        const unknown = await ask("nobody-reset@shop.test");
        expect(known.status).toBe(201);
        expect(shape(unknown)).toEqual(shape(known));
        const requested = await signIns("auth.password_reset_requested");
        expect(requested).toHaveLength(2);
        expect(requested[0]).toMatchObject({ user_id: user.id, email_hash: null });
        expect(requested[1]).toMatchObject({
          user_id: null,
          email_hash: accountKey("nobody-reset@shop.test"),
        });
        expect(requested[1]!.ip).toMatch(/^192\.0\.2\./);
        expect(JSON.stringify(requested)).not.toContain("nobody-reset@shop.test");

        // A newer link replaces the one the request made. 15 minutes; only its hash is stored.
        const first = await link();
        const token = first.authorization.slice(7);
        const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as {
          iat: number;
          exp: number;
        };
        expect(claims.exp - claims.iat).toBe(15 * 60);
        const stored = await liveLinks();
        expect(stored).toHaveLength(1);
        expect(stored[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
        expect(JSON.stringify(stored)).not.toContain(token);
        expect(JSON.stringify(stored)).not.toContain(token.split(".")[2]);

        // It works while the sign-in is locked.
        const next = CHANGED;
        expect((await update(first, next)).status).toBe(200);
        expect(await lockRows(email)).toEqual([]);
        expect(await liveLinks()).toHaveLength(0);
        // Used once.
        expect((await update(first, "other-pw-" + randomUUID())).status).toBe(401);
        // Every login from before the reset is over.
        const ended = await me(before);
        expect(ended.status).toBe(401);
        expect(ended.data.message).toMatch(/Sign in again/);
        // The new password signs in from the network that was locked.
        await nextSecond();
        const after = await login(email, next);
        expect(after.status).toBe(200);
        expect((await me(bearerOf(after))).status).toBe(200);
        expect((await login(email, RIGHT, NET_B)).status).toBe(401);

        const completed = await signIns("auth.password_reset_completed");
        expect(completed).toHaveLength(1);
        expect(completed[0]).toMatchObject({ user_id: user.id, email_hash: null });
        // Its session records are closed as well.
        const open = await pg()("staff_session").where({ user_id: user.id }).whereNull("ended_at");
        expect(open).toHaveLength(1); // the sign-in made after the reset
        const text = JSON.stringify([...requested, ...completed]);
        for (const secret of [next, RIGHT, token, email]) expect(text).not.toContain(secret);

        // A link not yet used dies when the account is switched off, also after switching on.
        const pending = await link();
        expect(await liveLinks()).toHaveLength(1);
        for (const to of ["disable", "enable"]) {
          const res = await api.post(
            `/admin/users/${user.id}/${to}`,
            {},
            { headers: owner.headers, ...ok },
          );
          expect(res.status).toBe(200);
        }
        expect(await liveLinks()).toHaveLength(0);
        expect((await update(pending, "late-pw-" + randomUUID())).status).toBe(401);
        await nextSecond();
        expect((await login(email, next, "10.3.3")).status).toBe(200);
        expect(await signIns("auth.password_reset_completed")).toHaveLength(1);
      });
    });
  },
});
