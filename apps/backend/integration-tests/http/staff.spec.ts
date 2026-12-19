import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner, TestEventUtils } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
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

      beforeEach(async () => {
        // Every test registers from one IP: start each with fresh sign-in counters (#1474).
        resetRateLimits();
        const container = getContainer();
        await seedRoles(container);
        rbac = container.resolve(STAFF_RBAC_MODULE);
      });

      const invite = (body: object, headers: object) =>
        api.post("/admin/staff/invites", body, { headers, ...ok });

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
            "role",
          ].sort(),
        );
        expect(byId[owner.user.id]).toMatchObject({
          role: "owner",
          location_id: null,
          disabled: false,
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
    });
  },
});
