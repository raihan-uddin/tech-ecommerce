import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import { Migration20261225060000 } from "../../src/modules/staff-rbac/migrations/Migration20261225060000";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { totp } from "../helpers/totp";

jest.setTimeout(300 * 1000);

// Built at run time: a throwaway login and key for the throwaway test database.
const PASSWORD = `${randomUUID()}-pw`;
// Read when medusa-config.ts loads, so set before the runner.
process.env.AUTH_MFA_ENCRYPTION_KEY = randomUUID() + randomUUID();

const SETUP = "Your role requires two-factor authentication. Set it up in your profile first.";
/** Since Medusa 2.25 a login from before the setup is refused by Medusa itself, on every route. */
const OLD_LOGIN = [401, "MFA verification is required to complete this request", undefined];

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("two-factor authentication per role (issue 289)", () => {
      type Role = { key: string; mfa_required: boolean };
      type Answer = {
        status: number;
        headers: Record<string, unknown>;
        data: {
          token?: string;
          message?: string;
          code?: string;
          two_factor?: string | null;
          mfa_required?: boolean;
          mfa_challenge: { id: string };
          mfa_factor: { id: string };
          secret?: string;
          recovery_codes?: string[];
          role: Role;
          roles: Role[];
          support_ends_at?: string | null;
          new_admin?: { url: string; catalogue_modern: boolean } | null;
          staff: {
            id: string;
            mfa: boolean | null;
            two_factor?: boolean;
            support?: { ends_at: string } | null;
          }[];
        };
      };
      type Headers = { authorization: string };
      let rbac: StaffRbacModuleService;
      let n = 0;

      beforeEach(async () => {
        resetRateLimits();
        rbac = getContainer().resolve(STAFF_RBAC_MODULE);
        await seedRoles(getContainer());
      });
      afterEach(() => jest.restoreAllMocks());

      const call = (
        method: "get" | "post" | "delete",
        path: string,
        headers: object = {},
        data?: object,
      ) =>
        api.request({
          method,
          url: path,
          data,
          // A new address for every request: the limits per IP never fire.
          headers: {
            "x-forwarded-for": `198.51.${100 + (n % 100)}.${(n++ % 250) + 1}`,
            ...headers,
          },
          validateStatus: () => true,
        }) as Promise<Answer>;
      const bearer = (res: Answer): Headers => {
        expect(res.data.token).toEqual(expect.any(String));
        return { authorization: `Bearer ${res.data.token}` };
      };
      const login = (email: string) =>
        call("post", "/auth/user/emailpass", {}, { email, password: PASSWORD });

      /** A staff member who signed in with the password, as after an accepted invite. */
      async function staff(role: string) {
        const email = `${role}-${++n}@shop.test`;
        const reg = await call(
          "post",
          "/auth/user/emailpass/register",
          {},
          {
            email,
            password: PASSWORD,
          },
        );
        const claims = JSON.parse(
          Buffer.from(String(reg.data.token).split(".")[1]!, "base64url").toString(),
        ) as { auth_identity_id: string };
        const user = await getContainer().resolve(Modules.USER).createUsers({ email });
        await getContainer()
          .resolve(Modules.AUTH)
          .updateAuthIdentities({
            id: claims.auth_identity_id,
            app_metadata: { user_id: user.id },
          });
        await rbac.setUserRole(user.id, role);
        return { id: user.id, email, headers: bearer(await login(email)) };
      }

      /** Sets it up as the profile page does; Medusa answers with the recovery codes. */
      async function setUp(headers: Headers) {
        const started = await call("post", "/auth/mfa/factors", headers, { provider: "totp" });
        expect(started.status).toBe(200);
        const secret = String(started.data.secret);
        const factor = String(started.data.mfa_factor.id);
        const verified = await call("post", `/auth/mfa/factors/${factor}/verify`, headers, {
          code: await totp(secret),
        });
        expect(verified.status).toBe(200);
        expect(verified.data.recovery_codes).toHaveLength(10);
        return { secret, factor, recovery: verified.data.recovery_codes! };
      }

      async function codeLogin(email: string, code: string, method = "totp") {
        const pending = await login(email);
        expect(pending.data).toMatchObject({ mfa_required: true });
        return call(
          "post",
          `/auth/mfa/challenges/${pending.data.mfa_challenge.id}/verify`,
          bearer(pending),
          { method, code },
        );
      }

      /** An Owner with a working code, signed in with it. */
      async function owner() {
        const me = await staff("owner");
        const mfa = await setUp(me.headers);
        return {
          ...me,
          ...mfa,
          headers: bearer(await codeLogin(me.email, await totp(mfa.secret))),
        };
      }
      const requires = (headers: object, role: string, required: unknown) =>
        call("post", `/admin/roles/${role}/mfa`, headers, { required } as object);
      const audits = (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action }, { order: { created_at: "ASC" } });
      const isRequired = async (key: string) => (await rbac.listRoles({ key }))[0]!.mfa_required;
      const failAudit = () =>
        jest
          .spyOn(
            getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE),
            "createAuditEntries",
          )
          .mockRejectedValue(new Error("db down"));

      it("is off for every role at first, and then nothing changes for anyone", async () => {
        const boss = await staff("owner");
        const manager = await staff("manager");
        const { data } = await call("get", "/admin/roles", boss.headers);
        expect(data.roles.length).toBeGreaterThan(5);
        for (const role of data.roles) expect(role.mfa_required).toBe(false);
        expect((await call("get", "/admin/products", manager.headers)).status).toBe(200);
        const me = await call("get", "/admin/me/permissions", manager.headers);
        expect(me.data.two_factor).toBeNull();
      });

      it("says where the new admin is: only while it is on, and to who can sign in there (issue 384)", async () => {
        const before = { ...process.env };
        const newAdmin = async (headers: object) => {
          const me = await call("get", "/admin/me/permissions", headers);
          expect(me.status).toBe(200);
          return me.data.new_admin;
        };
        try {
          process.env.STOREFRONT_URL = "https://shop.example";
          process.env.COMPOSE_PROFILES = "storefront,cms";
          const boss = await owner();
          const manager = await staff("manager");
          const writer = await staff("writer");
          expect(await newAdmin(manager.headers)).toBeNull();

          process.env.COMPOSE_PROFILES = "storefront,cms,admin";
          const there = { url: "https://panel.shop.example", catalogue_modern: false };
          expect(await newAdmin(manager.headers)).toEqual(there);
          expect(await newAdmin(writer.headers)).toEqual(there);
          process.env.ADMIN_CATALOGUE_MODERN = "on";
          expect(await newAdmin(writer.headers)).toEqual({ ...there, catalogue_modern: true });

          // The new admin cannot ask for a code yet (issue 2309): a link would end at its sign-in.
          expect(await newAdmin(boss.headers)).toBeNull();
          expect((await requires(boss.headers, "manager", true)).status).toBe(200);
          expect(await newAdmin(manager.headers)).toBeNull();
          expect((await call("get", "/admin/me/permissions")).status).toBe(401);
        } finally {
          process.env = before;
        }
      });

      it("a role that requires it: set up, sign in with a code, then everything works", async () => {
        const boss = await owner();
        const manager = await staff("manager");
        const other = await staff("writer");
        const on = await requires(boss.headers, "manager", true);
        expect(on.status).toBe(200);
        expect(on.data.role).toMatchObject({ key: "manager", mfa_required: true });

        // At their next click, with the session they already have.
        for (const path of ["/admin/products", "/ADMIN/products", "/admin/notifications"]) {
          const res = await call("get", path, manager.headers);
          expect([res.status, res.data.message, res.data.code]).toEqual([
            403,
            SETUP,
            "two_factor_setup",
          ]);
        }
        const step = async (headers: object) =>
          (await call("get", "/admin/me/permissions", headers)).data.two_factor;
        expect(await step(manager.headers)).toBe("setup");
        for (const path of ["/admin/users/me", "/admin/stores", "/admin/login-brand"]) {
          expect((await call("get", path, manager.headers)).status).toBe(200);
        }
        // Reading only.
        for (const path of ["/admin/users/me", "/admin/stores"]) {
          const res = await call("post", path, manager.headers, {});
          expect(res.data.code).toBe("two_factor_setup");
        }
        expect((await call("get", "/admin/products", other.headers)).status).toBe(200);

        const { secret, factor } = await setUp(manager.headers);
        for (const path of ["/admin/products", "/admin/me/permissions"]) {
          const old = await call("get", path, manager.headers);
          expect([old.status, old.data.message, old.data.code]).toEqual(OLD_LOGIN);
        }

        const signedIn = bearer(await codeLogin(manager.email, await totp(secret)));
        expect((await call("get", "/admin/products", signedIn)).status).toBe(200);
        expect(await step(signedIn)).toBeNull();
        const fresh = await call("post", "/auth/token/refresh", signedIn);
        expect((await call("get", "/admin/products", bearer(fresh))).status).toBe(200);

        // Who has it: for those who manage staff only.
        const list = async (headers: object) =>
          Object.fromEntries(
            (await call("get", "/admin/staff", headers)).data.staff.map((s) => [s.id, s.mfa]),
          );
        expect(await list(boss.headers)).toEqual({
          [boss.id]: true,
          [manager.id]: true,
          [other.id]: false,
        });
        expect(Object.values(await list(signedIn))).toEqual([null, null, null]);

        // Removing one's own asks for a code, and leads straight back to the set-up.
        const remove = (body: object) =>
          call("delete", `/auth/mfa/factors/${factor}`, signedIn, body);
        expect((await remove({})).status).toBe(400);
        expect((await call("get", "/admin/products", signedIn)).status).toBe(200);
        expect((await remove({ method: "totp", code: await totp(secret) })).status).toBe(200);
        expect((await call("get", "/admin/products", signedIn)).data.code).toBe("two_factor_setup");

        expect((await requires(boss.headers, "manager", false)).status).toBe(200);
        expect((await call("get", "/admin/products", signedIn)).status).toBe(200);
        const name = expect.objectContaining({ en: "Manager" });
        expect(await audits("role.mfa_required")).toMatchObject([
          {
            entity_id: "manager",
            before: { name, mfa_required: false },
            after: { name, mfa_required: true },
          },
          { before: { mfa_required: true }, after: { mfa_required: false } },
        ]);
      });

      it("a recovery code signs in once", async () => {
        const boss = await owner();
        await requires(boss.headers, "owner", true);
        const [code] = boss.recovery;
        const once = await codeLogin(boss.email, code!, "recovery_code");
        expect((await call("get", "/admin/products", bearer(once))).status).toBe(200);
        expect((await codeLogin(boss.email, code!, "recovery_code")).status).toBe(400);
      });

      it("recovery codes are made once per setup; new ones need a code from the app", async () => {
        const boss = await owner();
        await requires(boss.headers, "owner", true);
        // Medusa asks for a code from the app here; refused before it is read.
        const body = { method: "totp", code: "000000" };
        const make = async (headers: object) => {
          const res = await call("post", "/auth/mfa/recovery-codes", headers, body);
          return [res.status, res.data.message ?? null];
        };
        const refused = [
          403,
          'No new recovery codes were made: they are shown only once, during setup. To get new ones, press "Disable" under "Two-factor authentication" in your profile, type a code from the app, then set up two-factor authentication again. No phone any more? Ask another Owner to remove the setup.',
        ];
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const stored = () =>
          pg("auth_mfa_recovery_code").whereNull("deleted_at").orderBy("id").pluck("id");
        const before = await stored();
        expect(before).toHaveLength(10);
        expect(await make(boss.headers)).toEqual(refused);
        const anywhere = await call("post", "/AUTH/mfa/recovery-codes/", boss.headers, body);
        expect(anywhere.status).toBe(403);
        // Nothing was made or replaced: the codes of before still work.
        expect(await stored()).toEqual(before);
        // An open session, as the admin has it, cannot remove the setup with codes of its own.
        const session = await call("post", "/auth/session", boss.headers);
        const cookie = { cookie: String(session.headers["set-cookie"]).split(";")[0]! };
        expect((await call("get", "/admin/products", cookie)).status).toBe(200);
        expect(await make(cookie)).toEqual(refused);
        const byHand = await call("delete", `/auth/mfa/factors/${boss.factor}`, cookie, {
          method: "recovery_code",
          code: "AAAA-BBBB-CCCC",
        });
        expect(byHand.status).toBe(400);
        expect((await login(boss.email)).data.mfa_required).toBe(true);
        expect((await codeLogin(boss.email, boss.recovery[0]!, "recovery_code")).status).toBe(200);

        // Disable and set up again, with the role requiring it, in the same session.
        const disabled = await call("delete", `/auth/mfa/factors/${boss.factor}`, boss.headers, {
          method: "totp",
          code: await totp(boss.secret),
        });
        expect(disabled.status).toBe(200);
        expect(await stored()).toEqual([]);
        expect((await call("get", "/admin/products", boss.headers)).data.code).toBe(
          "two_factor_setup",
        );
        expect(await make(boss.headers)).toEqual(refused); // nothing switched on: no codes
        const anew = await setUp(boss.headers);
        expect(anew.recovery).toHaveLength(10);
        // Removing the old setup again asks for no code and changes nothing.
        const current = await stored();
        expect(current).toHaveLength(10);
        const old = await call("delete", `/auth/mfa/factors/${boss.factor}`, boss.headers, {});
        expect(old.status).toBe(200);
        expect(await stored()).toEqual(current);
        expect(await make(boss.headers)).toEqual(refused);
        expect((await call("get", "/admin/products", boss.headers)).status).toBe(200);

        // Not even without codes, right after it was switched on.
        await pg("auth_mfa_recovery_code").delete();
        expect(await make(boss.headers)).toEqual(refused);
      });

      it("the Owner role: only an Owner whose own code works can require it", async () => {
        const boss = await staff("owner");
        const refused = async (headers: object) => {
          const res = await requires(headers, "owner", true);
          expect([res.status, res.data.message]).toEqual([
            400,
            "Set up two-factor authentication for yourself first and sign in with a code. Then you can require it for the Owner role.",
          ]);
        };
        await refused(boss.headers); // not set up
        const { secret } = await setUp(boss.headers);
        // Set up, but signed in without a code.
        const old = await requires(boss.headers, "owner", true);
        expect([old.status, old.data.message, old.data.code]).toEqual(OLD_LOGIN);
        expect(await isRequired("owner")).toBe(false);
        const signedIn = bearer(await codeLogin(boss.email, await totp(secret)));
        expect((await requires(signedIn, "owner", true)).status).toBe(200);
        expect((await call("get", "/admin/products", signedIn)).status).toBe(200);

        // A second Owner without one is led to the set-up, never shut out.
        const second = await staff("owner");
        expect((await call("get", "/admin/products", second.headers)).data.code).toBe(
          "two_factor_setup",
        );
        const mine = await setUp(second.headers);
        const back = bearer(await codeLogin(second.email, await totp(mine.secret)));
        expect((await call("get", "/admin/products", back)).status).toBe(200);

        // The first Owner loses the phone and the codes: the second one helps, with the role still
        // requiring it, and the first one sets it up again.
        const helped = await call("post", `/admin/users/${boss.id}/mfa/reset`, back, {});
        expect(helped.status).toBe(200);
        // Every session of before ends, up to the end of the second it happens in.
        await new Promise((r) => setTimeout(r, 1100));
        const again = bearer(await login(boss.email));
        expect((await call("get", "/admin/products", again)).data.code).toBe("two_factor_setup");
        const anew = await setUp(again);
        const inAgain = bearer(await codeLogin(boss.email, await totp(anew.secret)));
        expect((await call("get", "/admin/products", inAgain)).status).toBe(200);
      });

      it("cannot be switched on while the server has no key for it; switching off always works", async () => {
        const boss = await owner();
        expect((await requires(boss.headers, "writer", true)).status).toBe(200);
        const key = process.env.AUTH_MFA_ENCRYPTION_KEY;
        delete process.env.AUTH_MFA_ENCRYPTION_KEY;
        try {
          const res = await requires(boss.headers, "manager", true);
          expect([res.status, res.data.message]).toEqual([
            400,
            "This cannot be switched on yet: the server is not ready for two-factor authentication. Tell our support.",
          ]);
          expect((await requires(boss.headers, "writer", false)).status).toBe(200);
        } finally {
          process.env.AUTH_MFA_ENCRYPTION_KEY = key;
        }
      });

      it("only the Owner changes it or resets someone; bad input is refused", async () => {
        const boss = await owner();
        const manager = await staff("manager");
        expect((await requires(manager.headers, "writer", true)).status).toBe(403);
        const reset = `/admin/users/${boss.id}/mfa/reset`;
        expect((await call("post", reset, manager.headers, {})).status).toBe(403);
        for (const body of ["yes", undefined]) {
          expect((await requires(boss.headers, "writer", body)).status).toBe(400);
        }
        expect((await requires(boss.headers, "nope", true)).status).toBe(404);

        const own = await call("post", reset, boss.headers, {});
        expect([own.status, own.data.message]).toEqual([
          400,
          'You cannot remove your own two-factor setup here. Use "Disable" in your profile.',
        ]);
        const none = await call("post", `/admin/users/${manager.id}/mfa/reset`, boss.headers, {});
        expect([none.status, none.data.message]).toEqual([
          400,
          "This person has not set up two-factor authentication.",
        ]);
        expect(await audits("user.mfa_reset")).toEqual([]);
      });

      it("a reset removes the setup and ends every session; undone when it cannot be recorded", async () => {
        const boss = await owner();
        const manager = await staff("manager");
        const { secret } = await setUp(manager.headers);
        const signedIn = bearer(await codeLogin(manager.email, await totp(secret)));
        const reset = () => call("post", `/admin/users/${manager.id}/mfa/reset`, boss.headers, {});

        const audit = failAudit();
        expect((await reset()).status).toBe(500);
        audit.mockRestore();
        expect((await login(manager.email)).data.mfa_required).toBe(true);

        expect((await reset()).status).toBe(200);
        expect((await call("get", "/admin/products", signedIn)).status).toBe(401);
        const again = await login(manager.email);
        expect(again.data.mfa_required).toBeUndefined();
        const entries = await audits("user.mfa_reset");
        expect(entries).toMatchObject([
          {
            entity_id: manager.id,
            before: { factors: 1 },
            after: { factors: 0, reason: "reset" },
          },
        ]);
        expect(JSON.stringify(entries)).not.toContain(secret);
      });

      it("the Developer role: set up during support access, refused again when that ends", async () => {
        const boss = await owner();
        const dev = await staff("developer");
        expect((await requires(boss.headers, "developer", true)).status).toBe(200);
        const nextSecond = () => new Promise((r) => setTimeout(r, 1100));
        const OFF = "This staff account is switched off. Ask the Owner.";
        const answer = async (path: string, headers: object) => {
          const { status, data } = await call("get", path, headers);
          return [status, data.message, data.code];
        };
        const isOff = async (headers: object) => {
          // Also what is open before two-factor authentication is set up.
          for (const path of ["/admin/products", "/admin/me/permissions", "/admin/users/me"])
            expect(await answer(path, headers)).toEqual([403, OFF, undefined]);
        };
        const support = (path: string, body: object) =>
          call("post", `/admin/users/${dev.id}/support-access${path}`, boss.headers, body);
        const row = async () =>
          (await call("get", "/admin/staff", boss.headers)).data.staff.find((s) => s.id === dev.id);

        await isOff(dev.headers);
        expect(await row()).toMatchObject({ mfa: false, two_factor: false, support: null });

        const given = await support("", { duration: "1h", reason: "A test of the set-up" });
        expect(given.status).toBe(200);
        await nextSecond();
        const first = bearer(await login(dev.email));
        expect(await answer("/admin/products", first)).toEqual([403, SETUP, "two_factor_setup"]);
        const me = await call("get", "/admin/me/permissions", first);
        expect(me.data).toMatchObject({
          two_factor: "setup",
          support_ends_at: expect.any(String),
        });
        const { secret } = await setUp(first);
        expect(await answer("/admin/products", first)).toEqual(OLD_LOGIN);
        const works = bearer(await codeLogin(dev.email, await totp(secret)));
        expect((await call("get", "/admin/products", works)).status).toBe(200);
        expect(await row()).toMatchObject({
          mfa: true,
          two_factor: true,
          support: { ends_at: expect.any(String) },
        });

        expect((await support("/end", {})).status).toBe(200);
        expect(await answer("/admin/products", first)).toEqual(OLD_LOGIN);
        await isOff(works);
        await nextSecond();
        await isOff(bearer(await codeLogin(dev.email, await totp(secret))));
      });

      it("a copy takes the switch over; it survives a failed change, a reset and the seed", async () => {
        const boss = await owner();
        await requires(boss.headers, "writer", true);
        const copy = await call("post", "/admin/roles/writer/duplicate", boss.headers, {
          name: { en: "Night writer", bn: "রাতের লেখক" },
        });
        const key = String(copy.data.role.key);
        expect(copy.data.role.mfa_required).toBe(true);
        expect((await audits("role.duplicate"))[0]!.after).toMatchObject({ mfa_required: true });

        const audit = failAudit();
        expect((await call("delete", `/admin/roles/${key}`, boss.headers)).status).toBe(500);
        expect((await requires(boss.headers, key, false)).status).toBe(500);
        audit.mockRestore();
        expect(await isRequired(key)).toBe(true);

        expect((await call("post", "/admin/roles/writer/reset", boss.headers, {})).status).toBe(
          200,
        );
        await seedRoles(getContainer());
        expect(await isRequired("writer")).toBe(true);
        expect((await call("delete", `/admin/roles/${key}`, boss.headers)).status).toBe(200);
        expect((await audits("role.delete"))[0]!.before).toMatchObject({ mfa_required: true });
      });

      it("the migration goes down and up again; every switch is then off", async () => {
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const [role] = await rbac.listRoles({ key: "writer" });
        await rbac.updateRoles({ id: role!.id, mfa_required: true });
        const run = async (direction: "up" | "down") => {
          const migration = new Migration20261225060000(null as never, null as never);
          await migration[direction]();
          await pg.transaction(async (trx) => {
            for (const query of migration.getQueries()) await trx.raw(String(query));
          });
        };
        await run("down");
        expect(await pg.schema.hasColumn("staff_role", "mfa_required")).toBe(false);
        await run("up");
        expect(await isRequired("writer")).toBe(false);
      });
    });
  },
});
