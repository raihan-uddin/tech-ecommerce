import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner, TestEventUtils } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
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
        const container = getContainer();
        await seedRoles(container);
        rbac = container.resolve(STAFF_RBAC_MODULE);
      });

      const invite = (body: object, headers: object) =>
        api.post("/admin/staff/invites", body, { headers, ...ok });

      /** The invite token, as the invite email would carry it. */
      const tokenOf = async (inviteId: string) =>
        (await getContainer().resolve(Modules.USER).retrieveInvite(inviteId)).token;

      /** Registers an emailpass identity and accepts the invite with it (as the admin UI does). */
      async function accept(token: string, email: string, bodyEmail?: string) {
        const reg = await api.post(
          "/auth/user/emailpass/register",
          { email, password: TEST_PW },
          ok,
        );
        expect(reg.status).toBe(200);
        const eventBus = getContainer().resolve(Modules.EVENT_BUS);
        const done = TestEventUtils.waitSubscribersExecution("invite.accepted", eventBus);
        const res = await api.post(
          `/admin/invites/accept?token=${token}`,
          { first_name: "New", last_name: "Staff", ...(bodyEmail ? { email: bodyEmail } : {}) },
          { headers: { authorization: `Bearer ${reg.data.token}` }, ...ok },
        );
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
          ["created_at", "disabled", "email", "first_name", "id", "last_name", "role"].sort(),
        );
        expect(byId[owner.user.id]).toMatchObject({ role: "owner", disabled: false });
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

        const res = await invite(
          { email: " Rafiq@Shop.test ", role: "warehouse_stock" },
          manager.headers,
        );
        expect(res.status).toBe(201);
        expect(res.data.invite).toMatchObject({
          email: "rafiq@shop.test",
          role: "warehouse_stock",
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
          after: { email: "rafiq@shop.test", role: "warehouse_stock" },
        });
        expect(res.data.invite).not.toHaveProperty("token"); // the invite email carries it
        expect(JSON.stringify(entries[0]!.after)).not.toContain(await tokenOf(res.data.invite.id));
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
    });
  },
});
