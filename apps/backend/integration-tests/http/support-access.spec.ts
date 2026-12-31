import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import endSupportAccessJob from "../../src/jobs/end-support-access";
import { recordAuditInTransaction } from "../../src/lib/audit/record";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { staffClock } from "../../src/lib/staff/login-settings";
import { desiredEmails } from "../../src/lib/staff/cf-access";
import { sendStaffPasswordReset } from "../../src/lib/staff/password-reset-email";
import { signInLogWritten } from "../../src/lib/staff/sign-in-log";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import { Migration20261224233500 } from "../../src/modules/staff-rbac/migrations/Migration20261224233500";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import staffUserDeleted from "../../src/subscribers/staff-user-deleted";
import { staffHeaders, staffUser } from "../helpers/staff";
import { totp } from "../helpers/totp";

jest.setTimeout(300 * 1000);

const ok = { validateStatus: () => true };
const HOUR = 3600_000;
const REASON = "Import of the new price list fails";
// Built at run time: a throwaway login for the throwaway test database, never a real secret.
const PW = "support-pw-" + randomUUID();
// Encrypts the two-factor secrets; read when medusa-config.ts loads, so set before the runner.
process.env.AUTH_MFA_ENCRYPTION_KEY = randomUUID() + randomUUID();

// Support access (issue 291): a Developer account works only while the Owner gives it access.
// The clock is `staffClock`: no test waits for an end time.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    let rbac: StaffRbacModuleService;
    let audit: AuditLogModuleService;
    let realNow: () => number;
    let owner: Awaited<ReturnType<typeof staffUser>>;

    beforeEach(async () => {
      resetRateLimits();
      const container = getContainer();
      await seedRoles(container);
      rbac = container.resolve(STAFF_RBAC_MODULE);
      audit = container.resolve(AUDIT_LOG_MODULE);
      realNow = staffClock.now;
      owner = await staffUser(container, "owner");
    });
    afterEach(async () => {
      await signInLogWritten();
      staffClock.now = realNow;
      jest.restoreAllMocks();
    });

    const get = (path: string, headers: object) => api.get(path, { headers, ...ok });
    const post = (path: string, body: object, headers: object) =>
      api.post(path, body, { headers, ...ok });
    const give = (id: string, body: object = {}, headers: object = owner.headers) =>
      post(
        `/admin/users/${id}/support-access`,
        { duration: "1h", reason: REASON, ...body },
        headers,
      );
    const end = (id: string, headers: object = owner.headers) =>
      post(`/admin/users/${id}/support-access/end`, {}, headers);
    const at = (ms: number) => {
      const fixed = ms;
      staffClock.now = () => fixed;
    };
    /** Past the second in which sessions were ended: a login made now counts. */
    const nextSecond = () => new Promise((r) => setTimeout(r, 1000 - (Date.now() % 1000) + 20));
    const signIn = async (id: string) => {
      await nextSecond();
      return staffHeaders(getContainer(), id);
    };
    /** A Developer account as the Owner makes it: switched off. */
    async function supportAccount() {
      const { user } = await staffUser(getContainer());
      expect(
        (await post(`/admin/users/${user.id}/role`, { role: "developer" }, owner.headers)).status,
      ).toBe(200);
      return user.id;
    }
    /** Gives the account a login with the password `PW`; returns its email. */
    async function withPassword(id: string) {
      const [{ email }] = await getContainer().resolve(Modules.USER).listUsers({ id });
      const reg = await api.post("/auth/user/emailpass/register", { email, password: PW }, ok);
      const claims = JSON.parse(
        Buffer.from(String(reg.data.token).split(".")[1]!, "base64url").toString(),
      ) as { auth_identity_id: string };
      await getContainer()
        .resolve(Modules.AUTH)
        .updateAuthIdentities({ id: claims.auth_identity_id, app_metadata: { user_id: id } });
      return email;
    }
    const entries = (action: string) =>
      audit.listAuditEntries({ action }, { order: { created_at: "ASC" } });
    const rowOf = async (id: string) => (await rbac.listStaffSecurities({ user_id: id }))[0]!;
    const NONE = {
      disabled: true,
      support_started_at: null,
      support_ends_at: null,
      support_reason: null,
      support_granted_by: null,
      support_extras: null,
    };

    it("without support access the account is off, whatever the switch says, and cannot be switched on", async () => {
      const id = await supportAccount();
      const headers = await signIn(id);
      expect((await get("/admin/products", headers)).status).toBe(403);

      const enable = await post(`/admin/users/${id}/enable`, {}, owner.headers);
      expect(enable.status).toBe(400);
      expect(enable.data.message).toMatch(/support access/);
      expect((await rowOf(id)).disabled).toBe(true);

      // An account that was on before this rule: off at once, and the job records it.
      await rbac.setUserDisabled(id, false);
      const again = await signIn(id);
      expect((await get("/admin/products", again)).status).toBe(403);
      expect((await post("/auth/session", {}, again)).status).toBe(401);
      await endSupportAccessJob(getContainer());
      expect(await rowOf(id)).toMatchObject(NONE);
      expect((await entries("breakglass.end")).map((e) => e.after)).toEqual([
        { ended: "not_given" },
      ]);
      await endSupportAccessJob(getContainer());
      expect(await entries("breakglass.end")).toHaveLength(1);
    });

    it("a real sign-in works only while support access runs", async () => {
      const id = await supportAccount();
      const email = await withPassword(id);
      const session = async () => {
        await nextSecond();
        const res = await api.post("/auth/user/emailpass", { email, password: PW }, ok);
        return post("/auth/session", {}, { authorization: `Bearer ${res.data.token}` });
      };
      // Cloudflare Access and the reset email follow the support access too.
      const reachable = async () => ({
        cloudflare: (await desiredEmails(getContainer())).includes(email),
        // No email connector here: "no_connector" is as far as an account that is on gets.
        reset: await sendStaffPasswordReset(getContainer(), {
          entity_id: email,
          actor_type: "user",
          token: "made-for-a-test",
        }),
      });
      const OFF = { cloudflare: false, reset: "skipped" };
      expect((await session()).status).toBe(401);
      expect(await reachable()).toEqual(OFF);
      expect((await give(id)).status).toBe(200);
      expect(await reachable()).toEqual({ cloudflare: true, reset: "no_connector" });
      const signedIn = await session();
      expect(signedIn.status).toBe(200);
      const cookie = { cookie: String(signedIn.headers["set-cookie"]).split(";")[0]! };
      expect((await get("/admin/products", cookie)).status).toBe(200);
      expect((await end(id)).status).toBe(200);
      expect((await get("/admin/products", cookie)).status).not.toBe(200);
      expect((await session()).status).toBe(401);
      expect(await reachable()).toEqual(OFF);
    });

    it("the sign-in log shows a support sign-in as switched off, except while support access runs", async () => {
      const id = await supportAccount();
      const email = await withPassword(id);
      const signInNow = async () => {
        resetRateLimits();
        await nextSecond();
        return api.post("/auth/user/emailpass", { email, password: PW }, ok);
      };
      const bearer = (res: { data: { token?: string } }) => ({
        authorization: `Bearer ${res.data.token}`,
      });
      /** The details of the sign-ins since the last call, oldest first. */
      let seen = 0;
      const logged = async () => {
        await signInLogWritten();
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const rows = (await pg("staff_sign_in_log")
          .where({ action: "auth.login", user_id: id })
          .orderBy("created_at")
          .select("detail")) as { detail: string | null }[];
        const fresh = rows.slice(seen).map((r) => r.detail);
        seen = rows.length;
        return fresh;
      };

      await signInNow();
      expect(await logged()).toEqual(["switched_off"]);
      // The stored switch alone does not make it a normal sign-in.
      await rbac.setUserDisabled(id, false);
      await signInNow();
      expect(await logged()).toEqual(["switched_off"]);

      expect((await give(id)).status).toBe(200);
      const first = bearer(await signInNow());
      expect(await logged()).toEqual([null]);

      const started = await post("/auth/mfa/factors", { provider: "totp" }, first);
      expect(started.status).toBe(200);
      const code = () => totp(String(started.data.secret));
      const factor = `/auth/mfa/factors/${started.data.mfa_factor.id}/verify`;
      expect((await post(factor, { code: await code() }, first)).status).toBe(200);
      const bothSteps = async () => {
        const pending = await signInNow();
        expect(pending.data).toMatchObject({ mfa_required: true });
        const path = `/auth/mfa/challenges/${pending.data.mfa_challenge.id}/verify`;
        const answer = await post(path, { method: "totp", code: await code() }, bearer(pending));
        expect(answer.status).toBe(200);
        return logged();
      };
      expect(await bothSteps()).toEqual(["two_factor_pending", "two_factor"]);
      expect((await end(id)).status).toBe(200);
      expect(await bothSteps()).toEqual(["switched_off", "switched_off"]);
    });

    it("the stored switch stays off during support access, so the account is off without the columns", async () => {
      const id = await supportAccount();
      expect((await give(id)).status).toBe(200);
      expect((await get("/admin/products", await signIn(id))).status).toBe(200);
      expect((await rowOf(id)).disabled).toBe(true);

      const down = new Migration20261224233500(undefined as never, undefined as never);
      await down.down();
      const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
      const trx = await pg.transaction();
      try {
        for (const query of down.getQueries()) await trx.raw(String(query));
        const { rows } = await trx.raw(`select * from staff_security where user_id = ?`, [id]);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ disabled: true });
        expect(rows[0]).not.toHaveProperty("support_ends_at");
      } finally {
        await trx.rollback();
      }
    });

    it("the database refuses more than 72 hours, a switched-on account and a short reason", async () => {
      const id = await supportAccount();
      expect((await give(id, { duration: "72h" })).status).toBe(200);
      const row = await rowOf(id);
      const start = row.support_started_at!.getTime();
      for (const bad of [
        { support_ends_at: new Date(start + 73 * HOUR) },
        { support_ends_at: new Date(start - HOUR) },
        { disabled: false },
        { support_reason: "short" },
        { support_reason: null },
      ]) {
        await expect(rbac.updateStaffSecurities({ id: row.id, ...bad })).rejects.toThrow(
          /staff_security_support_check/,
        );
      }
      expect(await rowOf(id)).toMatchObject({ disabled: true, support_reason: REASON });
    });

    it("a support account deleted during its access: the end is recorded, nothing stays stored", async () => {
      const id = await supportAccount();
      expect((await give(id)).status).toBe(200);
      const deleted = { event: { data: { id } }, container: getContainer() } as never;
      await staffUserDeleted(deleted);
      await staffUserDeleted(deleted);
      expect(await rowOf(id)).toMatchObject(NONE);
      expect(await rbac.listUserRoles({ user_id: id })).toEqual([]);
      expect((await entries("breakglass.end")).map((e) => e.after)).toEqual([
        { ended: "account_deleted" },
      ]);
    });

    it("an access that has run out is ended whatever the role", async () => {
      const id = await supportAccount();
      expect((await give(id)).status).toBe(200);
      const roles = await rbac.listUserRoles({ user_id: id });
      await rbac.deleteUserRoles(roles.map((r) => r.id));
      at(Date.now() + 2 * HOUR);
      await endSupportAccessJob(getContainer());
      expect(await rowOf(id)).toMatchObject(NONE);
    });

    it("the Owner gives it with a reason; the server sets the end; logins from before are ended", async () => {
      const id = await supportAccount();
      const old = await staffHeaders(getContainer(), id);
      const t0 = Date.now();
      at(t0);
      for (const [duration, hours] of [
        ["1h", 1],
        ["24h", 24],
        ["72h", 72],
      ] as const) {
        const res = await give(id, { duration });
        expect(res.status).toBe(200);
        expect(res.data.support_access).toEqual({
          user_id: id,
          started_at: new Date(t0).toISOString(),
          ends_at: new Date(t0 + hours * HOUR).toISOString(),
          extras: [],
        });
        // One at a time: end it first.
        expect((await give(id)).status).toBe(400);
        expect((await get("/admin/products", old)).status).toBe(401);
        expect((await end(id)).status).toBe(200);
      }
      const [start] = await entries("breakglass.start");
      expect(start).toMatchObject({
        actor_user_id: owner.user.id,
        entity_type: "user",
        entity_id: id,
        breakglass: true,
        after: {
          reason: REASON,
          duration: "1h",
          ends_at: new Date(t0 + HOUR).toISOString(),
          extras: [],
        },
      });
      // One entry per change: the generic one of the write middleware is not added.
      expect(await audit.listAuditEntries({ entity_id: id, action: { $like: "user.%" } })).toEqual(
        [],
      );
    });

    it("refused: a missing or short reason, an own end time, an unknown extra, refunds, other roles, unknown accounts", async () => {
      const id = await supportAccount();
      for (const bad of [
        { reason: undefined },
        { reason: "too short" },
        { reason: "         x         " },
        { reason: "x".repeat(501) },
        { duration: "2h" },
        { duration: undefined },
        { ends_at: "2099-01-01T00:00:00Z" },
        { extras: ["refunds.create"] },
        { extras: ["staff.manage"] },
        { extras: "settings.edit" },
      ]) {
        expect([bad, (await give(id, bad)).status]).toEqual([bad, 400]);
      }
      const manager = await staffUser(getContainer(), "manager");
      expect((await give(manager.user.id)).status).toBe(400);
      expect((await give(owner.user.id)).status).toBe(400);
      expect((await give("user_missing")).status).toBe(404);
      expect((await end(id)).status).toBe(400); // nothing to end
      expect((await rowOf(id)).disabled).toBe(true);
      expect(await entries("breakglass.start")).toEqual([]);
    });

    it("only staff.manage gives and ends it; nobody signed out", async () => {
      const id = await supportAccount();
      const developer = await staffUser(getContainer(), "developer");
      const others = [developer];
      for (const role of ["manager", "accounts", "support_readonly"]) {
        others.push(await staffUser(getContainer(), role));
      }
      for (const who of others) {
        expect((await give(id, {}, who.headers)).status).toBe(403);
        expect((await end(id, who.headers)).status).toBe(403);
      }
      expect((await give(developer.user.id, {}, developer.headers)).status).toBe(403);
      expect((await give(id, {}, {})).status).toBe(401);
      expect((await end(id, {})).status).toBe(401);
      expect((await rowOf(id)).disabled).toBe(true);
    });

    it("runs out by itself: refused from the end time on, then the job ends it once", async () => {
      const id = await supportAccount();
      expect((await give(id, { extras: ["settings.edit"] })).status).toBe(200);
      const ends = (await rowOf(id)).support_ends_at!.getTime();
      const headers = await signIn(id);
      expect((await get("/admin/products", headers)).status).toBe(200);
      // Kept alive in between: the 30 minute idle limit is not what ends it.
      at(ends - 30 * 60_000);
      expect((await get("/admin/me/permissions", headers)).data).toMatchObject({
        support_ends_at: new Date(ends).toISOString(),
      });
      at(ends - 60_000);
      const late = await staffHeaders(getContainer(), id);
      expect((await get("/admin/products", late)).status).toBe(200);
      await endSupportAccessJob(getContainer());
      expect((await get("/admin/products", late)).status).toBe(200);

      at(ends);
      const gone = await get("/admin/products", late);
      expect(gone.status).toBe(403);
      expect((await rowOf(id)).support_ends_at).not.toBeNull(); // the job has not run yet
      // Not a way round it: the role stays until the access is closed.
      const ownerNow = await staffHeaders(getContainer(), owner.user.id);
      expect((await post(`/admin/users/${id}/role`, { role: "manager" }, ownerNow)).status).toBe(
        400,
      );

      await endSupportAccessJob(getContainer());
      await endSupportAccessJob(getContainer());
      expect(await rowOf(id)).toMatchObject(NONE);
      const open = await rbac.listStaffSessions({ user_id: id, ended_at: null });
      expect(open).toEqual([]);
      const ended = await entries("breakglass.end");
      expect(ended).toHaveLength(1);
      expect(ended[0]).toMatchObject({
        actor_user_id: null,
        entity_id: id,
        source: "system",
        breakglass: true,
        before: { ends_at: new Date(ends).toISOString() },
        after: { ended: "time" },
      });
    });

    it("one account that cannot be ended does not stop the others", async () => {
      const first = await staffUser(getContainer(), "developer");
      const second = await staffUser(getContainer(), "developer");
      at(Date.now() + 25 * HOUR);
      const real = rbac.setUserDisabled.bind(rbac);
      let failed = "";
      jest.spyOn(rbac, "setUserDisabled").mockImplementation((id: string, off: boolean) => {
        if (failed) return real(id, off);
        failed = id;
        return Promise.reject(new Error("forced"));
      });
      await endSupportAccessJob(getContainer());
      const other = failed === first.user.id ? second.user.id : first.user.id;
      expect(await rowOf(other)).toMatchObject(NONE);
      expect((await rowOf(failed)).support_ends_at).not.toBeNull();
      await endSupportAccessJob(getContainer());
      expect(await rowOf(failed)).toMatchObject(NONE);
    });

    it("extras hold for that access only; without them the role has no keys, settings or export", async () => {
      const id = await supportAccount();
      const EXTRAS = ["integrations.keys.edit", "settings.edit", "customers.export"];
      const keysOf = async (headers: object) =>
        (await get("/admin/me/permissions", headers)).data.permissions as string[];
      const saveSetting = (headers: object) =>
        post("/admin/settings/delivery", { value: { free_over: 5000 } }, headers);

      // A shop installed before this rule still has these in its stored role.
      const [developer] = await rbac.listRoles({ key: "developer" });
      await rbac.createRolePermissions(
        ["settings.edit", "integrations.keys.edit"].map((permission_key) => ({
          role_id: developer!.id,
          permission_key,
        })),
      );
      expect((await give(id)).status).toBe(200);
      const plain = await signIn(id);
      for (const key of [...EXTRAS, "refunds.create"])
        expect(await keysOf(plain)).not.toContain(key);
      expect((await saveSetting(plain)).status).toBe(403);
      const ga4 = { values: { measurement_id: "G-TEST123456" } };
      expect((await post("/admin/integrations/ga4", ga4, plain)).status).toBe(403);
      expect((await get("/admin/customers?limit=50&offset=200", plain)).status).toBe(403);
      expect((await end(id)).status).toBe(200);

      expect((await give(id, { extras: [...EXTRAS, "settings.edit"] })).status).toBe(200);
      expect((await rowOf(id)).support_extras).toEqual(EXTRAS);
      const more = await signIn(id);
      expect(await keysOf(more)).toEqual(expect.arrayContaining(EXTRAS));
      expect(await keysOf(more)).not.toContain("refunds.create");
      expect((await saveSetting(more)).status).toBe(200);
      expect((await post("/admin/integrations/ga4", ga4, more)).status).toBe(200);
      // Owner-only connectors stay Owner only.
      expect((await post("/admin/integrations/email", { values: {} }, more)).status).toBe(403);
      expect((await get("/admin/customers?limit=50&offset=200", more)).status).toBe(200);
      expect((await post("/admin/payments/pay_x/refund", {}, more)).status).toBe(403);
      expect((await end(id)).status).toBe(200);

      expect((await give(id)).status).toBe(200);
      const after = await signIn(id);
      expect((await saveSetting(after)).status).toBe(403);
      for (const key of EXTRAS) expect(await keysOf(after)).not.toContain(key);
    });

    it("the Owner ends it at once, keeping two-factor; switching off as a leaver ends it too", async () => {
      const id = await supportAccount();
      expect((await give(id)).status).toBe(200);
      const headers = await signIn(id);
      expect((await get("/admin/products", headers)).status).toBe(200);
      const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
      const [identity] = await getContainer()
        .resolve(Modules.AUTH)
        .createAuthIdentities([{ app_metadata: { user_id: id } }]);
      await pg.raw(
        `insert into auth_mfa_factor (id, auth_identity_id, provider, status) values (?, ?, 'totp', 'enabled')`,
        ["authmfa_support", identity!.id],
      );
      const staffRow = async (as: object) =>
        (await get("/admin/staff", as)).data.staff.find((s: { id: string }) => s.id === id);
      expect(await staffRow(owner.headers)).toMatchObject({
        disabled: false,
        two_factor: true,
        support: { reason: REASON, granted_by: owner.user.id, extras: [] },
      });

      expect((await end(id)).status).toBe(200);
      expect((await get("/admin/products", headers)).status).toBe(403);
      expect(await rowOf(id)).toMatchObject(NONE);
      expect(await staffRow(owner.headers)).toMatchObject({
        disabled: true,
        two_factor: true,
        support: null,
      });
      expect((await entries("breakglass.end"))[0]).toMatchObject({
        actor_user_id: owner.user.id,
        after: { ended: "owner" },
      });

      expect((await give(id)).status).toBe(200);
      expect((await post(`/admin/users/${id}/disable`, {}, owner.headers)).status).toBe(200);
      expect(await rowOf(id)).toMatchObject(NONE);
      expect((await entries("breakglass.end")).at(-1)).toMatchObject({
        after: { ended: "account_off" },
      });
    });

    it("the reason is for staff.manage only: not for support, other readers of the log or the file", async () => {
      const id = await supportAccount();
      expect((await give(id)).status).toBe(200);
      const support = await signIn(id);
      const accounts = await staffUser(getContainer(), "accounts"); // audit.view and audit.export
      const manager = await staffUser(getContainer(), "manager"); // sees the staff list
      const log = "/admin/audit?action=breakglass.start";
      expect((await get(log, owner.headers)).data.entries[0].after.reason).toBe(REASON);
      for (const headers of [support, accounts.headers]) {
        const { entries: seen } = (await get(log, headers)).data;
        expect(seen).toHaveLength(1);
        expect(seen[0].after).toMatchObject({ duration: "1h" });
      }
      const file = "/admin/audit/export?action=breakglass.start";
      expect((await get(file, accounts.headers)).data).toContain("breakglass.start");
      const answers = [
        await get(log, support),
        await get(log, accounts.headers),
        await get(file, accounts.headers),
        await get("/admin/staff", manager.headers),
        await get("/admin/me/permissions", support),
      ];
      for (const res of answers) {
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.data)).not.toContain(REASON);
      }
      expect((await get(file, owner.headers)).data).toContain(REASON);
      const listed = (await get("/admin/staff", manager.headers)).data.staff;
      expect(listed.find((s: { id: string }) => s.id === id)).toMatchObject({ disabled: false });
      expect(listed.find((s: { id: string }) => s.id === id)).not.toHaveProperty("support");
    });

    it("what support does is marked and can be filtered, in the list and in the file", async () => {
      const id = await supportAccount();
      expect((await give(id, { extras: ["settings.edit"] })).status).toBe(200);
      const support = await signIn(id);
      const value = { value: { free_over: 7000 } };
      expect((await post("/admin/settings/delivery", value, support)).status).toBe(200);
      expect((await post("/admin/settings/delivery", value, owner.headers)).status).toBe(200);
      // The raw insert used inside other transactions carries the mark too.
      const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
      await pg.transaction((trx) =>
        recordAuditInTransaction(trx, {
          actor: { user_id: id, role: "developer" },
          action: "test.in_transaction",
          entity_type: "user",
        }),
      );
      expect((await end(id)).status).toBe(200);

      const list = async (query: string) =>
        (await get(`/admin/audit?limit=200&${query}`, owner.headers)).data as {
          count: number;
          entries: { action: string; breakglass: boolean; actor_user_id: string }[];
        };
      const marked = await list("breakglass=true");
      expect(marked.entries.every((e) => e.breakglass)).toBe(true);
      expect(marked.entries.map((e) => e.action)).toEqual(
        expect.arrayContaining([
          "breakglass.start",
          "breakglass.end",
          "settings.delivery.update",
          "test.in_transaction",
        ]),
      );
      expect(marked.entries.filter((e) => e.actor_user_id === owner.user.id)).toHaveLength(2);
      const rest = await list("breakglass=false");
      expect(rest.entries.some((e) => e.actor_user_id === id)).toBe(false);
      expect(rest.count + marked.count).toBe((await list("")).count);
      expect((await get("/admin/audit?breakglass=maybe", owner.headers)).status).toBe(400);
      const file = await get("/admin/audit/export?breakglass=true", owner.headers);
      expect(file.data.trim().split("\r\n")).toHaveLength(marked.count + 1);
    });

    it("start is undone when it cannot be recorded; an end is kept", async () => {
      const id = await supportAccount();
      const write = jest
        .spyOn(audit, "createAuditEntries")
        .mockRejectedValue(new Error("log down") as never);
      expect((await give(id)).status).toBeGreaterThanOrEqual(400);
      write.mockRestore();
      expect(await rowOf(id)).toMatchObject(NONE);

      expect((await give(id)).status).toBe(200);
      const down = jest
        .spyOn(audit, "createAuditEntries")
        .mockRejectedValueOnce(new Error("log down") as never);
      expect((await end(id)).status).toBe(200);
      down.mockRestore();
      expect(await rowOf(id)).toMatchObject(NONE);
      expect(await entries("breakglass.end")).toHaveLength(1);
    });

    it("two Owners at once: one support access, one entry", async () => {
      const id = await supportAccount();
      const results = await Promise.all([give(id), give(id, { duration: "72h" })]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
      expect(await entries("breakglass.start")).toHaveLength(1);
    });
  },
});
