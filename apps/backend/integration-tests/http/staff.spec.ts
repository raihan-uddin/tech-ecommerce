import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner, TestEventUtils } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { emailOutbox } from "../../src/lib/email/outbox";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_INVITE_MODULE } from "../../src/modules/staff-invite";
import type StaffInviteModuleService from "../../src/modules/staff-invite/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { sessionsRevokedStamp } from "../../src/modules/staff-rbac/service";
import staffInviteAccepted from "../../src/subscribers/staff-invite-accepted";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };
// Built at run time: a throwaway login for the throwaway test database, never a real secret.
const TEST_PW = "test-pw-" + randomUUID();

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("staff list and invites with a role (#282, #286)", () => {
      let rbac: StaffRbacModuleService;
      let tried: number;

      beforeEach(async () => {
        tried = 0;
        // Every test registers from one IP: start each with fresh sign-in counters (#1474).
        resetRateLimits();
        const container = getContainer();
        await seedRoles(container);
        rbac = container.resolve(STAFF_RBAC_MODULE);
      });

      /**
       * After an invite was made or sent again: without email the subscriber stores a row (#2137).
       * It must be there before the database is reset for the next test.
       */
      const emailTried = async () => {
        tried++;
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        for (let i = 0; i < 200; i++) {
          const { rows } = await pg.raw(
            "select count(*)::int as n from notification where template = 'staff-invite'",
          );
          if (rows[0].n >= tried) return;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error("The unsent invite email was not counted");
      };

      const invite = async (body: object, headers: object) => {
        const res = await api.post("/admin/staff/invites", body, { headers, ...ok });
        if (res.status === 201) await emailTried();
        return res;
      };

      const createLocation = async (name: string) =>
        getContainer().resolve(Modules.STOCK_LOCATION).createStockLocations({ name });

      /** The invite token, as the invite email would carry it. */
      const tokenOf = async (inviteId: string) =>
        (await getContainer().resolve(Modules.USER).retrieveInvite(inviteId)).token;

      /** Registers an emailpass identity and posts to /admin/invites/accept without asserting status. */
      async function tryAccept(token: string, email: string, bodyEmail?: string) {
        const reg = await api.post(
          "/auth/user/emailpass/register",
          { email, password: TEST_PW },
          ok,
        );
        expect(reg.status).toBe(200);
        return api.post(
          `/admin/invites/accept?token=${token}`,
          { first_name: "New", last_name: "Staff", ...(bodyEmail ? { email: bodyEmail } : {}) },
          { headers: { authorization: `Bearer ${reg.data.token}` }, ...ok },
        );
      }

      /** Registers an emailpass identity and accepts the invite with it (as the admin UI does). */
      async function accept(token: string, email: string, bodyEmail?: string) {
        const eventBus = getContainer().resolve(Modules.EVENT_BUS);
        const done = TestEventUtils.waitSubscribersExecution("invite.accepted", eventBus);
        const res = await tryAccept(token, email, bodyEmail);
        expect(res.status).toBe(200);
        await done;
        return res.data.user as { id: string; email: string };
      }

      it("GET /admin/staff lists accounts with role and disabled; staff keys only", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager"); // staff.invite_limited
        const sales = await staffUser(container, "sales_showroom");
        const noRole = await staffUser(container);
        await rbac.setUserDisabled(sales.user.id, true);

        const res = await api.get("/admin/staff", { headers: manager.headers, ...ok });
        expect(res.status).toBe(200);
        const byId = Object.fromEntries(res.data.staff.map((s: { id: string }) => [s.id, s]));
        expect(Object.keys(byId[owner.user.id]).sort()).toEqual(
          [
            "created_at",
            "disabled",
            "email",
            "first_name",
            "id",
            "last_name",
            "location_id",
            "locked",
            "mfa",
            "role",
          ].sort(),
        );
        expect(byId[owner.user.id]).toMatchObject({
          role: "owner",
          location_id: null,
          disabled: false,
          locked: null,
          mfa: null, // for `staff.manage` only
        });
        expect(byId[sales.user.id]).toMatchObject({ role: "sales_showroom", disabled: true });
        expect(byId[noRole.user.id]).toMatchObject({ role: null, disabled: false });

        const accounts = await staffUser(container, "accounts"); // no staff keys
        const denied = await api.get("/admin/staff", { headers: accounts.headers, ...ok });
        expect(denied.status).toBe(403);
        expect(denied.data.required).toEqual(["staff.manage", "staff.invite_limited"]);
      });

      it("invite: role checked against the inviter; never Owner; validated", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const accounts = await staffUser(container, "accounts");

        expect(
          (await invite({ email: "a@shop.test", role: "manager" }, manager.headers)).status,
        ).toBe(403);
        expect((await invite({ email: "a@shop.test", role: "owner" }, owner.headers)).status).toBe(
          403,
        );
        expect(
          (await invite({ email: "a@shop.test", role: "owner" }, manager.headers)).status,
        ).toBe(403);
        expect(
          (await invite({ email: "a@shop.test", role: "sales_showroom" }, accounts.headers)).status,
        ).toBe(403);
        expect(
          (await invite({ email: "nope", role: "sales_showroom" }, owner.headers)).status,
        ).toBe(400);
        expect((await invite({ email: "a@shop.test", role: "ghost" }, owner.headers)).status).toBe(
          400,
        );
        expect((await invite({ email: "a@shop.test" }, owner.headers)).status).toBe(400);
        // An existing staff account cannot be invited again.
        expect(
          (await invite({ email: owner.user.email, role: "writer" }, owner.headers)).status,
        ).toBe(400);

        const warehouse = await createLocation("Main Warehouse");
        // Location-scoped roles require an existing shop location; non-scoped roles reject one.
        expect(
          (await invite({ email: "noloc@shop.test", role: "warehouse_stock" }, manager.headers))
            .status,
        ).toBe(400);
        expect(
          (
            await invite(
              { email: "badloc@shop.test", role: "sales_showroom", location_id: "sloc_missing" },
              owner.headers,
            )
          ).status,
        ).toBe(400);
        expect(
          (
            await invite(
              { email: "extra@shop.test", role: "writer", location_id: warehouse.id },
              owner.headers,
            )
          ).status,
        ).toBe(400);

        const res = await invite(
          { email: " Rafiq@Shop.test ", role: "warehouse_stock", location_id: warehouse.id },
          manager.headers,
        );
        expect(res.status).toBe(201);
        expect(res.data.invite).toMatchObject({
          email: "rafiq@shop.test",
          role: "warehouse_stock",
          location_id: warehouse.id,
          accepted: false,
        });
        expect(res.data.invite.id).toBeTruthy();
        expect(res.data.invite.expires_at).toBeTruthy();

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({ entity_id: res.data.invite.id });
        expect(entries).toHaveLength(1); // ours only, not also the generic core-write entry
        expect(entries[0]).toMatchObject({
          action: "staff.invite",
          actor_user_id: manager.user.id,
          actor_role: "manager",
          after: { email: "rafiq@shop.test", role: "warehouse_stock", location_id: warehouse.id },
        });
        expect(res.data.invite).not.toHaveProperty("token"); // the invite email carries it
        expect(JSON.stringify(entries[0]!.after)).not.toContain(await tokenOf(res.data.invite.id));
      });

      it("GET /admin/staff/invites gives each waiting invite's role; staff keys only", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const writer = await staffUser(container, "writer");
        const made = await invite(
          { email: "role-shown@shop.test", role: "manager" },
          owner.headers,
        );
        expect(made.status).toBe(201);
        const id = made.data.invite.id as string;

        expect(
          (await api.get("/admin/staff/invites", { headers: writer.headers, ...ok })).status,
        ).toBe(403);
        const res = await api.get("/admin/staff/invites", { headers: owner.headers, ...ok });
        expect(res.status).toBe(200);
        expect(res.data.roles[id]).toBe("manager");
        // Never the token.
        expect(JSON.stringify(res.data)).not.toContain(await tokenOf(id));
      });

      /** What the invite page sends first: the login, with the invite's token. */
      const register = (email: string, password: string, invite_token?: string) =>
        api.post("/auth/user/emailpass/register", { email, password, invite_token }, ok);

      it("a refused password uses up no try, and a whole office accepts on one day (#2137)", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const people = Array.from({ length: 7 }, (_, i) => `office${i}@shop.test`);
        for (const email of people) {
          const made = await invite({ email, role: "writer" }, owner.headers);
          const link = await tokenOf(made.data.invite.id);
          for (let i = 0; i < 11 && email === people[0]; i++) {
            const weak = await register(email, "short", link);
            expect(weak.status).toBe(400);
            expect(weak.data.message).toMatch(/^Use at least 12 characters\./);
          }
          expect((await register(email, TEST_PW, link)).status).toBe(200);
        }
      });

      it("an old, wrong or somebody else's invite is refused with the reason, 5 an hour (#2137)", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const email = "late@shop.test";
        const made = await invite({ email, role: "writer" }, owner.headers);
        const id = made.data.invite.id as string;
        const old = await tokenOf(id);
        // Tokens carry whole seconds: another second, another token.
        await new Promise((r) => setTimeout(r, 1100));
        await getContainer().resolve(Modules.USER).refreshInviteTokens([id]);
        const link = await tokenOf(id);
        expect(link).not.toBe(old);

        for (const [to, sent] of [
          [email, old],
          [email, "nonsense"],
          ["other@shop.test", link],
          [email, old],
          [email, old],
        ] as const) {
          const res = await register(to, TEST_PW, sent);
          expect(res.status).toBe(400);
          expect(res.data.message).toMatch(/^This invite link has expired/);
        }
        const over = await register(email, TEST_PW, old);
        expect(over.status).toBe(429);
        expect(over.data.message).toMatch(/Wait one hour/);
        // No login was made, and the good link still works from the same address.
        for (const entity_id of [email, "other@shop.test"]) {
          const logins = await getContainer()
            .resolve(Modules.AUTH)
            .listProviderIdentities({ entity_id });
          expect(logins).toEqual([]);
        }
        expect((await register(email, TEST_PW, link)).status).toBe(200);
      });

      it("one invite: 10 tries an hour that the password rules let through (#2137)", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const email = "tries@shop.test";
        const made = await invite({ email, role: "writer" }, owner.headers);
        const link = await tokenOf(made.data.invite.id);
        const codes = [];
        for (let i = 0; i < 11; i++) {
          codes.push((await register(email, `${TEST_PW}-${i}`, link)).status);
        }
        expect(codes).toEqual([200, ...Array<number>(9).fill(401), 429]);
      });

      it("without email: staff are told, it is counted, and copying the link is logged (#2137)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const writer = await staffUser(container, "writer");
        const before = (await emailOutbox(container)).failed;
        const made = await invite({ email: "copy@shop.test", role: "writer" }, owner.headers);
        const id = made.data.invite.id as string;
        const list = await api.get("/admin/staff/invites", { headers: owner.headers, ...ok });
        expect(list.data.email_ready).toBe(false);
        expect((await emailOutbox(container)).failed).toBe(before + 1);

        const copy = (headers: object, invite = id) =>
          api.post(`/admin/staff/invites/${invite}/link`, {}, { headers, ...ok });
        expect((await copy(writer.headers)).status).toBe(403);
        // The same rule as inviting: a Manager may not invite a Writer, so no link either.
        expect((await copy(manager.headers)).status).toBe(403);
        const res = await copy(owner.headers);
        expect(res.status).toBe(200);
        expect(res.data).toEqual({ token: await tokenOf(id) });
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({
          entity_id: id,
          action: "staff.invite_link",
        });
        expect(entries.map((e) => e.actor_user_id)).toEqual([owner.user.id]);
        expect(JSON.stringify(entries)).not.toContain(await tokenOf(id));
        expect((await copy(owner.headers, "invite_none")).status).toBe(404);
      });

      it("copying an invite link follows the same rule as inviting (#2137)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const scoped = await staffUser(container, "manager");
        const own = await createLocation("Uttara Showroom");
        const other = await createLocation("Mirpur Showroom");
        await rbac.setUserRole(scoped.user.id, "manager", own.id);
        const made = async (email: string, role: string, location_id?: string) =>
          (await invite({ email, role, location_id }, owner.headers)).data.invite.id as string;
        const writer = await made("w@shop.test", "writer");
        const here = await made("here@shop.test", "sales_showroom", own.id);
        const there = await made("there@shop.test", "warehouse_stock", other.id);
        // Made through core: no role is kept for it, so only `staff.manage` may copy it.
        const [plain] = await container
          .resolve(Modules.USER)
          .createInvites([{ email: "plain@shop.test" }]);
        const all = [writer, here, there, plain!.id];

        for (const [who, may] of [
          [owner, all],
          [manager, [here, there]],
          [scoped, [here]],
        ] as const) {
          for (const id of all) {
            const res = await api.post(
              `/admin/staff/invites/${id}/link`,
              {},
              { headers: who.headers, ...ok },
            );
            expect([id, res.status]).toEqual([id, may.includes(id) ? 200 : 403]);
            if (res.status === 403) expect(res.data).not.toHaveProperty("token");
          }
          // The page shows the button for the same ones.
          const list = await api.get("/admin/staff/invites", { headers: who.headers, ...ok });
          expect(all.filter((id) => list.data.link_ids.includes(id)).sort()).toEqual(
            may.filter((id) => id !== plain!.id).sort(),
          );
        }
      });

      it("core's invite answers never carry the token; the new link after a resend works", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const email = "resent@shop.test";
        const { id } = (await invite({ email, role: "writer" }, owner.headers)).data.invite;
        const old = await tokenOf(id);
        for (const { headers } of [owner, manager]) {
          for (const fields of ["", "?fields=id,email,token", "?fields=%2Btoken"]) {
            const list = await api.get(`/admin/invites${fields}`, { headers, ...ok });
            const one = await api.get(`/admin/invites/${id}${fields}`, { headers, ...ok });
            expect([list.status, one.status]).toEqual([200, 200]);
            expect(list.data.invites).toContainEqual(expect.objectContaining({ id, email }));
            expect(one.data.invite).toMatchObject({ id, email });
            expect(JSON.stringify([list.data, one.data])).not.toContain(old);
          }
        }
        const again = await api.post(
          `/admin/invites/${id}/resend`,
          {},
          {
            // The Owner: a Manager may resend only the invites a Manager may send (invite-write-guard).
            headers: owner.headers,
            ...ok,
          },
        );
        expect(again.status).toBe(200);
        await emailTried();
        expect(again.data.invite).toMatchObject({ id, email });
        expect(again.data.invite).not.toHaveProperty("token");
        const link = await api.post(
          `/admin/staff/invites/${id}/link`,
          {},
          {
            headers: owner.headers,
            ...ok,
          },
        );
        expect(link.data.token).toBe(await tokenOf(id));
        await accept(link.data.token, email);
      });

      it("accepting the invite gives the recorded role, with the invited email", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const res = await invite({ email: "writer@shop.test", role: "writer" }, owner.headers);
        // The accepting client tries another email: the account still gets the invited one.
        const user = await accept(
          await tokenOf(res.data.invite.id),
          "writer@shop.test",
          "boss@shop.test",
        );
        expect(user.email).toBe("writer@shop.test");
        expect(await rbac.getAccess(user.id)).toMatchObject({ role: "writer", disabled: false });

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const [entry] = await audit.listAuditEntries({ action: "role.change", entity_id: user.id });
        expect(entry).toMatchObject({ actor_user_id: owner.user.id, after: { role: "writer" } });
      });

      it("a repeated invite.accepted event (a retry) gives the role once (issue 25)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const res = await invite({ email: "again@shop.test", role: "writer" }, owner.headers);
        const inviteId = res.data.invite.id as string;
        const user = await accept(await tokenOf(inviteId), "again@shop.test");
        // The first attempt gave the role and failed before it marked the invite as used; the
        // Owner changed the role before the event bus tried again.
        const invites = container.resolve<StaffInviteModuleService>(STAFF_INVITE_MODULE);
        const [record] = await invites.listStaffInviteRoles({ invite_id: inviteId });
        await invites.updateStaffInviteRoles({ id: record!.id, accepted_user_id: null });
        await rbac.setUserRole(user.id, "manager", null);

        await staffInviteAccepted({
          event: { name: "invite.accepted", data: { id: inviteId } },
          container,
          pluginOptions: {},
        } as Parameters<typeof staffInviteAccepted>[0]);

        expect(await rbac.getAccess(user.id)).toMatchObject({ role: "manager" });
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        expect(
          await audit.listAuditEntries({ action: "role.change", entity_id: user.id }),
        ).toHaveLength(1);
        const [after] = await invites.listStaffInviteRoles({ invite_id: inviteId });
        expect(after!.accepted_user_id).toBe(user.id);
      });

      it("an invite made through core /admin/invites (metadata) gives no role", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        // Managers must use /admin/staff/invites (role checked); core invites need staff.manage.
        const viaCore = await api.post(
          "/admin/invites",
          { email: "m@shop.test" },
          { headers: manager.headers, ...ok },
        );
        expect(viaCore.status).toBe(403);
        expect(viaCore.data.required).toEqual(["staff.manage"]);
        const core = await api.post(
          "/admin/invites",
          { email: "sneaky@shop.test", metadata: { role: "owner" } },
          { headers: owner.headers, ...ok },
        );
        expect(core.status).toBe(200);
        await emailTried();
        const user = await accept(core.data.invite.token, "sneaky@shop.test");
        expect(await rbac.getAccess(user.id)).toMatchObject({ role: null });
      });

      it("a Developer invite starts switched off", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const res = await invite({ email: "dev@shop.test", role: "developer" }, owner.headers);
        const user = await accept(await tokenOf(res.data.invite.id), "dev@shop.test");
        expect(await rbac.getAccess(user.id)).toMatchObject({ role: "developer", disabled: true });
      });

      it("Owner invites Sales / Showroom with location in one step; scoped inviter stays within own location (#752)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const showroomA = await createLocation("Elephant Road Showroom");
        const showroomB = await createLocation("Banani Showroom");

        const res = await invite(
          { email: "sales@shop.test", role: "sales_showroom", location_id: showroomA.id },
          owner.headers,
        );
        expect(res.status).toBe(201);
        expect(res.data.invite).toMatchObject({
          email: "sales@shop.test",
          role: "sales_showroom",
          location_id: showroomA.id,
        });

        const token = await tokenOf(res.data.invite.id);
        const user = await accept(token, "sales@shop.test");
        expect(await rbac.getAccess(user.id)).toMatchObject({
          role: "sales_showroom",
          location_id: showroomA.id,
          disabled: false,
        });

        const staffList = await api.get("/admin/staff", { headers: owner.headers, ...ok });
        expect(staffList.status).toBe(200);
        const row = staffList.data.staff.find((s: { id: string }) => s.id === user.id);
        expect(row).toMatchObject({ role: "sales_showroom", location_id: showroomA.id });

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const [roleEntry] = await audit.listAuditEntries({
          action: "role.change",
          entity_id: user.id,
        });
        expect(roleEntry).toMatchObject({
          actor_user_id: owner.user.id,
          after: { role: "sales_showroom", location_id: showroomA.id },
        });
        expect(JSON.stringify(roleEntry)).not.toContain(token);

        // Single use: the same token cannot be accepted a second time.
        const replay = await tryAccept(token, "sales-replay@shop.test");
        expect(replay.status).toBeGreaterThanOrEqual(400);

        // A location-scoped inviter cannot invite staff to a different location.
        const scopedManager = await staffUser(container, "manager");
        await rbac.setUserRole(scopedManager.user.id, "manager", showroomA.id);
        expect(
          (
            await invite(
              { email: "cross@shop.test", role: "sales_showroom", location_id: showroomB.id },
              scopedManager.headers,
            )
          ).status,
        ).toBe(403);
        expect(
          (
            await invite(
              { email: "same@shop.test", role: "sales_showroom", location_id: showroomA.id },
              scopedManager.headers,
            )
          ).status,
        ).toBe(201);
      });

      it("role change: location kept, checked and within the changer's own location (#752)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const showroomA = await createLocation("Gulshan Showroom");
        const showroomB = await createLocation("Motijheel Showroom");
        const assign = (userId: string, body: object, headers: object) =>
          api.post(`/admin/users/${userId}/role`, body, { headers, ...ok });

        // The Owner: a location with a scoped role, none for another role, never an unknown one.
        const person = await staffUser(container);
        expect(
          (
            await assign(
              person.user.id,
              { role: "sales_showroom", location_id: showroomA.id },
              owner.headers,
            )
          ).status,
        ).toBe(200);
        expect(await rbac.getAccess(person.user.id)).toMatchObject({
          role: "sales_showroom",
          location_id: showroomA.id,
        });
        expect(
          (
            await assign(
              person.user.id,
              { role: "writer", location_id: showroomA.id },
              owner.headers,
            )
          ).status,
        ).toBe(400);
        expect(
          (
            await assign(
              person.user.id,
              { role: "sales_showroom", location_id: "sloc_missing" },
              owner.headers,
            )
          ).status,
        ).toBe(400);
        // Sales to Warehouse without a location sent keeps the one they have.
        expect(
          (await assign(person.user.id, { role: "warehouse_stock" }, owner.headers)).status,
        ).toBe(200);
        expect(await rbac.getAccess(person.user.id)).toMatchObject({
          role: "warehouse_stock",
          location_id: showroomA.id,
        });
        // "All locations" is an explicit null: the Owner clears the scope on purpose.
        expect(
          (
            await assign(
              person.user.id,
              { role: "warehouse_stock", location_id: null },
              owner.headers,
            )
          ).status,
        ).toBe(200);
        expect(await rbac.getAccess(person.user.id)).toMatchObject({
          role: "warehouse_stock",
          location_id: null,
        });
        expect(
          (
            await assign(
              person.user.id,
              { role: "sales_showroom", location_id: showroomA.id },
              owner.headers,
            )
          ).status,
        ).toBe(200);
        // To another role the location goes.
        expect((await assign(person.user.id, { role: "writer" }, owner.headers)).status).toBe(200);
        expect(await rbac.getAccess(person.user.id)).toMatchObject({
          role: "writer",
          location_id: null,
        });

        // A Manager limited to showroom A: only A, always with a location, nobody from B.
        await rbac.setUserRole(manager.user.id, "manager", showroomA.id);
        const newbie = await staffUser(container);
        expect(
          (await assign(newbie.user.id, { role: "sales_showroom" }, manager.headers)).status,
        ).toBe(400);
        expect(
          (
            await assign(
              newbie.user.id,
              { role: "sales_showroom", location_id: showroomB.id },
              manager.headers,
            )
          ).status,
        ).toBe(403);
        expect(
          (
            await assign(
              newbie.user.id,
              { role: "sales_showroom", location_id: showroomA.id },
              manager.headers,
            )
          ).status,
        ).toBe(200);
        const other = await staffUser(container);
        await rbac.setUserRole(other.user.id, "sales_showroom", showroomB.id);
        expect(
          (
            await assign(
              other.user.id,
              { role: "warehouse_stock", location_id: showroomA.id },
              manager.headers,
            )
          ).status,
        ).toBe(403);
        expect(await rbac.getAccess(other.user.id)).toMatchObject({
          role: "sales_showroom",
          location_id: showroomB.id,
        });
      });

      it("an expired invite cannot be accepted (#752)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const showroom = await createLocation("Dhaka Showroom");
        const res = await invite(
          { email: "expired@shop.test", role: "sales_showroom", location_id: showroom.id },
          owner.headers,
        );
        expect(res.status).toBe(201);
        const inviteId = res.data.invite.id as string;
        const token = await tokenOf(inviteId);
        await container
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw('update "invite" set expires_at = ? where id = ?', [
            new Date(Date.now() - 60_000),
            inviteId,
          ]);

        const accepted = await tryAccept(token, "expired@shop.test");
        expect(accepted.status).toBeGreaterThanOrEqual(400);
        const users = await container
          .resolve(Modules.USER)
          .listUsers({ email: "expired@shop.test" });
        expect(users).toHaveLength(0);
      });

      it("a revoked invite cannot be accepted and revocation is audited without the token (#752)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const showroom = await createLocation("Uttara Showroom");
        const res = await invite(
          { email: "revoked@shop.test", role: "sales_showroom", location_id: showroom.id },
          owner.headers,
        );
        expect(res.status).toBe(201);
        const inviteId = res.data.invite.id as string;
        const token = await tokenOf(inviteId);

        const del = await api.delete(`/admin/invites/${inviteId}`, {
          headers: owner.headers,
          ...ok,
        });
        expect(del.status).toBe(200);

        const accepted = await tryAccept(token, "revoked@shop.test");
        expect(accepted.status).toBeGreaterThanOrEqual(400);
        const users = await container
          .resolve(Modules.USER)
          .listUsers({ email: "revoked@shop.test" });
        expect(users).toHaveLength(0);

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({ entity_id: inviteId });
        const revokeEntry = entries.find((e) => e.action === "invites.delete");
        expect(revokeEntry).toBeTruthy();
        expect(JSON.stringify(revokeEntry)).not.toContain(token);
      });

      describe("offboarding: switching an account off (#290)", () => {
        type Headers = Record<string, string>;
        const login = async (email: string) => {
          const res = await api.post("/auth/user/emailpass", { email, password: TEST_PW }, ok);
          expect(res.status).toBe(200);
          return { authorization: `Bearer ${res.data.token}` };
        };
        /** The admin's own sign-in: the token becomes a session cookie. */
        const cookieOf = async (headers: Headers) => {
          const res = await api.post("/auth/session", {}, { headers, ...ok });
          expect(res.status).toBe(200);
          return { cookie: String(res.headers["set-cookie"]).split(";")[0]! };
        };
        const me = (headers: Headers) => api.get("/admin/users/me", { headers, ...ok });
        const switchAccount = (userId: string, to: "disable" | "enable", headers: object) =>
          api.post(`/admin/users/${userId}/${to}`, {}, { headers, ...ok });
        /** A staff member with a real login (invite, then password), as the admin makes one. */
        const joined = async (owner: { headers: object }, email: string) => {
          const res = await invite({ email, role: "support_readonly" }, owner.headers);
          expect(res.status).toBe(201);
          return accept(await tokenOf(res.data.invite.id), email);
        };
        const iatOf = (headers: Headers) =>
          JSON.parse(Buffer.from(headers.authorization!.split(".")[1]!, "base64url").toString())
            .iat as number;

        const nextSecond = () => new Promise((r) => setTimeout(r, 1000 - (Date.now() % 1000) + 20));
        const refresh = (headers: Headers) =>
          api.post("/auth/token/refresh", {}, { headers, ...ok });
        const toSession = (headers: Headers) => api.post("/auth/session", {}, { headers, ...ok });

        it("a session or token issued before the switch-off is refused, also after switching on again", async () => {
          const owner = await staffUser(getContainer(), "owner");
          const user = await joined(owner, "leaver@shop.test");
          const bearer = await login("leaver@shop.test");
          const cookie = await cookieOf(bearer);
          expect((await me(bearer)).status).toBe(200);
          expect((await me(cookie)).status).toBe(200);

          expect((await switchAccount(user.id, "disable", owner.headers)).status).toBe(200);
          for (const headers of [bearer, cookie]) {
            const off = await me(headers);
            expect(off.status).toBe(403);
            expect(off.data.message).toMatch(/switched off/);
          }
          // While the account is off nothing can be minted, not even from a new sign-in.
          for (const headers of [bearer, await login("leaver@shop.test")]) {
            const refreshed = await refresh(headers);
            expect(refreshed.status).toBe(401);
            expect(refreshed.data.token).toBeUndefined();
            expect((await toSession(headers)).status).toBe(401);
          }
          // A login made while the account is off, after the second of the switch-off (issue 1636).
          await nextSecond();
          const whileOff = await login("leaver@shop.test");
          expect((await me(whileOff)).status).toBe(403);

          expect((await switchAccount(user.id, "enable", owner.headers)).status).toBe(200);
          // Switching on ends the sessions again: that login dies too.
          for (const headers of [bearer, cookie, whileOff]) {
            const ended = await me(headers);
            expect(ended.status).toBe(401);
            expect(ended.data.type).toBe("unauthorized");
            expect(ended.data.message).toMatch(/Sign in again/);
            // Nor can it be traded for a new token or a new session.
            const refreshed = await refresh(headers);
            expect(refreshed.status).toBe(401);
            expect(refreshed.data.token).toBeUndefined();
          }
          expect((await toSession(bearer)).status).toBe(401);
          expect((await toSession(whileOff)).status).toBe(401);
          expect((await me(cookie)).status).toBe(401);

          // Signing in again works once the second of the switch-off is over, with the old
          // cookie still in the browser.
          await nextSecond();
          const again = await login("leaver@shop.test");
          expect((await me(again)).status).toBe(200);
          const session = await toSession({ ...again, ...cookie });
          expect(session.status).toBe(200);
          const set = session.headers["set-cookie"];
          const fresh = set ? { cookie: String(set).split(";")[0]! } : cookie;
          expect((await me(fresh)).status).toBe(200);
        });

        it("a token issued in the second of the revoke is refused everywhere (review of PR 1610, B1)", async () => {
          const owner = await staffUser(getContainer(), "owner");
          const user = await joined(owner, "same-second@shop.test");
          // The switch-off stamps the start of the next second.
          const before = Date.now();
          await rbac.setUserDisabled(user.id, true);
          await rbac.setUserDisabled(user.id, false);
          const [security] = await rbac.listStaffSecurities({ user_id: user.id });
          const stamp = security!.sessions_revoked_at!.getTime();
          expect(stamp % 1000).toBe(0);
          expect(stamp).toBeGreaterThan(before);
          expect(stamp - before).toBeLessThanOrEqual(2000);

          // A sign-in after that second works.
          await new Promise((r) => setTimeout(r, Math.max(0, stamp - Date.now()) + 20));
          const bearer = await login("same-second@shop.test");
          const cookie = await cookieOf(bearer);
          expect((await me(bearer)).status).toBe(200);
          expect((await me(cookie)).status).toBe(200);

          // Now a revoke in the very second this token was issued in, stamped as a switch-off does.
          await rbac.updateStaffSecurities({
            id: security!.id,
            sessions_revoked_at: sessionsRevokedStamp(iatOf(bearer) * 1000),
          });
          expect((await me(bearer)).status).toBe(401);
          expect((await me(cookie)).status).toBe(401);
          for (const headers of [bearer, cookie]) {
            const refreshed = await refresh(headers);
            expect(refreshed.status).toBe(401);
            expect(refreshed.data.token).toBeUndefined();
          }
          expect((await toSession(bearer)).status).toBe(401);
        });

        it("the invites they sent and their two-factor setup go too; audited without secrets; staff.manage only", async () => {
          const container = getContainer();
          const owner = await staffUser(container, "owner");
          const leaver = await staffUser(container, "owner");
          const manager = await staffUser(container, "manager");
          const users = container.resolve(Modules.USER);
          const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);

          const idOf = async (email: string, headers: object) => {
            const res = await invite({ email, role: "writer" }, headers);
            expect(res.status).toBe(201);
            return res.data.invite.id as string;
          };
          const waiting = await idOf("waiting@shop.test", leaver.headers);
          const taken = await idOf("taken@shop.test", leaver.headers);
          const others = await idOf("others@shop.test", owner.headers);
          const waitingToken = await tokenOf(waiting);
          const joinedUser = await accept(await tokenOf(taken), "taken@shop.test");

          // The leaver's login with two-factor switched on (rows as Medusa's Auth Module keeps them).
          const secret = "mfa-secret-" + randomUUID();
          const identity = await container.resolve(Modules.AUTH).createAuthIdentities({
            provider_identities: [{ provider: "emailpass", entity_id: leaver.user.email }],
            app_metadata: { user_id: leaver.user.id },
          });
          await pg.raw(
            `insert into auth_mfa_factor (id, auth_identity_id, provider, status, provider_metadata)
             values (?, ?, 'totp', 'enabled', ?::jsonb)`,
            ["authmfa_test", identity.id, JSON.stringify({ secret })],
          );
          await pg.raw(
            `insert into auth_mfa_recovery_code (id, auth_identity_id, code_hash) values (?, ?, ?)`,
            ["authmfarec_test", identity.id, secret],
          );
          const mfaRows = async () => {
            const { rows } = await pg.raw(
              `select (select count(*) from auth_mfa_factor
                        where auth_identity_id = ? and deleted_at is null)::int as factors,
                      (select count(*) from auth_mfa_recovery_code
                        where auth_identity_id = ? and deleted_at is null)::int as codes`,
              [identity.id, identity.id],
            );
            return rows[0];
          };

          // Without staff.manage: refused, and nothing changes.
          expect((await switchAccount(leaver.user.id, "disable", manager.headers)).status).toBe(
            403,
          );
          expect((await rbac.getAccess(leaver.user.id)).disabled).toBe(false);
          expect(await users.listInvites({ id: [waiting] })).toHaveLength(1);
          expect(await mfaRows()).toEqual({ factors: 1, codes: 1 });

          // The audit entry cannot be written: the switch-off is undone, invites and two-factor too.
          const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          const down = jest
            .spyOn(audit, "createAuditEntries")
            .mockRejectedValueOnce(new Error("audit down"));
          const failed = await switchAccount(leaver.user.id, "disable", owner.headers);
          down.mockRestore();
          expect(failed.status).toBeGreaterThanOrEqual(400);
          expect((await rbac.getAccess(leaver.user.id)).disabled).toBe(false);
          expect(await users.listInvites({ id: [waiting] })).toHaveLength(1);
          expect(await mfaRows()).toEqual({ factors: 1, codes: 1 });

          const off = await switchAccount(leaver.user.id, "disable", owner.headers);
          expect(off.status).toBe(200);
          expect(off.data).toEqual({ user_id: leaver.user.id, disabled: true });

          // Their waiting invite is gone; someone else's stays; the one already accepted stands.
          const left = await users.listInvites({ id: [waiting, others] });
          expect(left.map((i) => i.id)).toEqual([others]);
          expect(
            (await tryAccept(waitingToken, "waiting@shop.test")).status,
          ).toBeGreaterThanOrEqual(400);
          expect(await users.listUsers({ email: "waiting@shop.test" })).toHaveLength(0);
          expect(await rbac.getAccess(joinedUser.id)).toMatchObject({
            role: "writer",
            disabled: false,
          });
          expect(await mfaRows()).toEqual({ factors: 0, codes: 0 });

          const entries = await audit.listAuditEntries({
            action: ["user.disable", "staff.invite.revoke", "user.mfa_reset"],
          });
          const byAction = (action: string) => entries.filter((e) => e.action === action);
          expect(byAction("user.disable")).toHaveLength(1);
          expect(byAction("user.disable")[0]).toMatchObject({
            actor_user_id: owner.user.id,
            entity_id: leaver.user.id,
            before: { disabled: false },
            after: { disabled: true },
          });
          expect(byAction("staff.invite.revoke")).toHaveLength(1);
          expect(byAction("staff.invite.revoke")[0]).toMatchObject({
            actor_user_id: owner.user.id,
            entity_id: waiting,
            before: { email: "waiting@shop.test", role: "writer" },
          });
          expect(byAction("user.mfa_reset")).toHaveLength(1);
          expect(byAction("user.mfa_reset")[0]).toMatchObject({
            entity_id: leaver.user.id,
            before: { factors: 1 },
          });
          expect(JSON.stringify(entries)).not.toContain(waitingToken);
          expect(JSON.stringify(entries)).not.toContain(secret);

          // Switching on again brings none of it back, and revokes nothing more.
          expect((await switchAccount(leaver.user.id, "enable", owner.headers)).status).toBe(200);
          expect(await users.listInvites({ id: [waiting, others] })).toHaveLength(1);
          expect(await mfaRows()).toEqual({ factors: 0, codes: 0 });
        });
      });
    });
  },
});
