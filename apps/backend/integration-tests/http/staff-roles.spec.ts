import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { MATRIX } from "../../src/lib/rbac/matrix";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import {
  deleteRoleWorkflow,
  duplicateRoleWorkflow,
  resetRoleWorkflow,
  setRolePermissionsWorkflow,
} from "../../src/workflows/staff/roles";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const NAME = { en: "Shift lead", bn: "শিফট লিড" };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the shop's own roles (#287)", () => {
      let rbac: StaffRbacModuleService;
      let owner: Awaited<ReturnType<typeof staffUser>>;

      beforeEach(async () => {
        const container = getContainer();
        rbac = container.resolve(STAFF_RBAC_MODULE);
        await seedRoles(container);
        owner = await staffUser(container, "owner");
      });
      afterEach(() => jest.restoreAllMocks());

      const as = (headers: object) => {
        const opts = { headers, validateStatus: () => true };
        return {
          get: (path: string) => api.get(path, opts),
          post: (path: string, body: object = {}) => api.post(path, body, opts),
          del: (path: string) => api.delete(path, opts),
        };
      };
      const boss = () => as(owner.headers);
      const copy = async (key: string) => {
        const res = await boss().post(`/admin/roles/${key}/duplicate`, { name: NAME });
        expect(res.status).toBe(201);
        return res.data as {
          role: { key: string; permissions: string[]; base_role_key: string };
          left_out: string[];
        };
      };
      const stored = async (key: string) => {
        const [role] = await rbac.listRoles({ key }, { relations: ["permissions"] });
        return (
          role && { ...role, permissions: role.permissions.map((p) => p.permission_key).sort() }
        );
      };
      const audit = async (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action });
      const sorted = (keys: string[]) => [...keys].sort();

      it("a copy has the same permissions, its own names, and can be changed; it counts at once", async () => {
        const { role, left_out } = await copy("order_manager");
        expect(left_out).toEqual([]);
        expect(role).toMatchObject({
          key: expect.stringMatching(/^custom_[0-9a-f]{10}$/),
          name: NAME,
          is_default: false,
          base_role_key: "order_manager",
          permissions: sorted(MATRIX.roles.order_manager!.permissions),
        });
        expect((await boss().get("/admin/roles")).data.roles).toContainEqual(role);

        const person = await staffUser(getContainer());
        expect(
          (await boss().post(`/admin/users/${person.user.id}/role`, { role: role.key })).status,
        ).toBe(200);
        expect((await as(person.headers).get("/admin/orders")).status).toBe(200);
        expect((await as(person.headers).get("/admin/media")).status).toBe(403);

        const saved = await boss().post(`/admin/roles/${role.key}/permissions`, {
          permissions: ["media.view", "media.view"],
        });
        expect(saved.status).toBe(200);
        expect(saved.data.role.permissions).toEqual(["media.view"]);
        expect((await as(person.headers).get("/admin/orders")).status).toBe(403);
        expect((await as(person.headers).get("/admin/media")).status).toBe(200);

        // A copy of the copy goes back to the same default role.
        expect((await copy(role.key)).role.base_role_key).toBe("order_manager");
        // The seed (each deploy) leaves own roles alone.
        await seedRoles(getContainer());
        expect((await stored(role.key))!.permissions).toEqual(["media.view"]);
      });

      it("keys only a default role may have: left out of a copy, refused in the list", async () => {
        const { role, left_out } = await copy("accounts");
        const denied = MATRIX.custom_role_denied;
        expect(sorted(denied)).toEqual([
          "audit.export",
          "cost.edit",
          "customers.export",
          "refunds.create",
          "staff.manage",
        ]);
        expect(left_out).toEqual(
          sorted(MATRIX.roles.accounts!.permissions.filter((k) => denied.includes(k))),
        );
        expect(left_out.length).toBeGreaterThan(0);
        expect(role.permissions.filter((k) => denied.includes(k))).toEqual([]);

        const path = `/admin/roles/${role.key}/permissions`;
        for (const key of [...denied, "nope.nope", ""]) {
          const res = await boss().post(path, { permissions: ["orders.view", key] });
          expect([key, res.status]).toEqual([key, 400]);
        }
        for (const body of [{}, { permissions: "orders.view" }, { permissions: [], extra: 1 }]) {
          expect((await boss().post(path, body)).status).toBe(400);
        }
        expect((await stored(role.key))!.permissions).toEqual(role.permissions);
        expect(await audit("role.permissions")).toEqual([]);
      });

      it("default roles cannot be changed or deleted; Owner and Developer cannot be copied", async () => {
        const before = await stored("manager");
        expect((await boss().del("/admin/roles/manager")).status).toBe(400);
        expect(
          (await boss().post("/admin/roles/manager/permissions", { permissions: [] })).status,
        ).toBe(400);
        expect(await stored("manager")).toEqual(before);
        for (const key of ["owner", "developer"]) {
          const res = await boss().post(`/admin/roles/${key}/duplicate`, { name: NAME });
          expect([key, res.status]).toEqual([key, 400]);
        }
        for (const name of [
          { en: "Lead" },
          { en: " ", bn: "লিড" },
          { en: "x".repeat(61), bn: "ক" },
        ]) {
          expect((await boss().post("/admin/roles/manager/duplicate", { name })).status).toBe(400);
        }
        for (const [path, body] of [
          ["/admin/roles/nope/duplicate", { name: NAME }],
          ["/admin/roles/nope/permissions", { permissions: [] }],
          ["/admin/roles/nope/reset", {}],
        ] as const) {
          expect([path, (await boss().post(path, body)).status]).toEqual([path, 404]);
        }
        expect((await boss().del("/admin/roles/nope")).status).toBe(404);
        expect((await rbac.listRoles({ is_default: false })).length).toBe(0);
      });

      it("reset puts a default role back to the matrix; an own role has no default", async () => {
        const role = (await stored("writer"))!;
        await rbac.setRolePermissions(role.id, ["orders.view", "content.view"]);
        await rbac.updateRoles({ id: role.id, name: { en: "Other", bn: "অন্য" } });
        const res = await boss().post("/admin/roles/writer/reset");
        expect(res.status).toBe(200);
        expect(res.data.role).toMatchObject({
          key: "writer",
          name: MATRIX.roles.writer!.name,
          permissions: sorted(MATRIX.roles.writer!.permissions),
        });
        expect((await stored("writer"))!.permissions).toEqual(
          sorted(MATRIX.roles.writer!.permissions),
        );
        const { role: own } = await copy("writer");
        expect((await boss().post(`/admin/roles/${own.key}/reset`)).status).toBe(400);
      });

      it("a role in use, or on a waiting invite, is not deleted; a free one is", async () => {
        const { role } = await copy("order_manager");
        const path = `/admin/roles/${role.key}`;
        const person = await staffUser(getContainer(), role.key);
        const used = await boss().del(path);
        expect(used.status).toBe(400);
        expect(used.data.message).toBe(
          "Someone still has this role. Give them another role first.",
        );
        await rbac.setUserRole(person.user.id, "writer");

        const invite = await boss().post("/admin/staff/invites", {
          email: "waiting@example.test",
          role: role.key,
        });
        expect(invite.status).toBe(201);
        const waiting = await boss().del(path);
        expect(waiting.status).toBe(400);
        expect(waiting.data.message).toBe(
          "An invite with this role is still waiting. Cancel the invite first.",
        );
        expect((await boss().del(`/admin/invites/${invite.data.invite.id}`)).status).toBe(200);

        expect((await boss().del(path)).data).toEqual({
          id: role.key,
          object: "role",
          deleted: true,
        });
        expect(await stored(role.key)).toBeUndefined();
        expect(
          (await boss().post(`/admin/users/${person.user.id}/role`, { role: role.key })).status,
        ).toBe(400);
      });

      it("a copy of a Sales or Warehouse role keeps the location", async () => {
        const container = getContainer();
        const location = await container
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations({ name: "Showroom" });
        const { role } = await copy("sales_showroom");
        const { role: again } = await copy(role.key);
        for (const key of [role.key, again.key]) {
          const invite = { email: `${key}@example.test`, role: key };
          expect((await boss().post("/admin/staff/invites", invite)).status).toBe(400);
          expect(
            (await boss().post("/admin/staff/invites", { ...invite, location_id: location.id }))
              .status,
          ).toBe(201);
        }
        // A role change between the two kinds keeps the person's location.
        const person = await staffUser(container);
        await rbac.setUserRole(person.user.id, "sales_showroom", location.id);
        const changed = await boss().post(`/admin/users/${person.user.id}/role`, {
          role: role.key,
        });
        expect(changed.status).toBe(200);
        expect(await rbac.getAccess(person.user.id)).toMatchObject({
          role: role.key,
          location_id: location.id,
        });
        // Other copies have none.
        const { role: writer } = await copy("writer");
        expect(
          (
            await boss().post(`/admin/users/${person.user.id}/role`, {
              role: writer.key,
              location_id: location.id,
            })
          ).status,
        ).toBe(400);
      });

      it("only the Owner: every other role is refused; a Manager cannot give an own role", async () => {
        const container = getContainer();
        const { role } = await copy("sales_showroom");
        for (const key of [...Object.keys(MATRIX.roles).filter((r) => r !== "owner"), role.key]) {
          const who = as((await staffUser(container, key)).headers);
          const answers = [
            await who.post("/admin/roles/writer/duplicate", { name: NAME }),
            await who.post(`/admin/roles/${role.key}/permissions`, { permissions: [] }),
            await who.post("/admin/roles/writer/reset"),
            await who.del(`/admin/roles/${role.key}`),
          ];
          expect([key, answers.map((a) => a.status)]).toEqual([key, [403, 403, 403, 403]]);
        }
        const manager = as((await staffUser(container, "manager")).headers);
        const person = await staffUser(container);
        expect(
          (await manager.post(`/admin/users/${person.user.id}/role`, { role: role.key })).status,
        ).toBe(403);
        expect(
          (await manager.post("/admin/staff/invites", { email: "a@example.test", role: role.key }))
            .status,
        ).toBe(403);
      });

      it("each change is in the activity log with the old and new lists", async () => {
        const { role } = await copy("writer");
        await boss().post(`/admin/roles/${role.key}/permissions`, { permissions: ["orders.view"] });
        await boss().post("/admin/roles/writer/reset");
        await boss().del(`/admin/roles/${role.key}`);
        const writer = sorted(MATRIX.roles.writer!.permissions);
        const actor = { actor_user_id: owner.user.id, actor_role: "owner", entity_type: "role" };
        for (const [action, entry] of [
          [
            "role.duplicate",
            {
              entity_id: role.key,
              before: { copied_from: "writer" },
              after: { name: NAME, permissions: writer },
            },
          ],
          [
            "role.permissions",
            {
              entity_id: role.key,
              before: { permissions: writer },
              after: { permissions: ["orders.view"] },
            },
          ],
          [
            "role.reset",
            {
              entity_id: "writer",
              before: { permissions: writer },
              after: { permissions: writer },
            },
          ],
          [
            "role.delete",
            { entity_id: role.key, before: { name: NAME, permissions: ["orders.view"] } },
          ],
        ] as const) {
          const entries = await audit(action);
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({ ...actor, ...entry });
        }
      });

      it("nothing changes when the activity log cannot be written", async () => {
        const container = getContainer();
        const { role } = await copy("writer");
        const writer = (await stored("writer"))!;
        await rbac.setRolePermissions(writer.id, ["orders.view"]);
        const count = (await rbac.listRoles({})).length;
        const log = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        jest.spyOn(log, "createAuditEntries").mockRejectedValue(new Error("db down"));
        const actor = { user_id: null, role: "owner" };
        for (const run of [
          () =>
            duplicateRoleWorkflow(container).run({ input: { key: "writer", name: NAME, actor } }),
          () =>
            setRolePermissionsWorkflow(container).run({
              input: { key: role.key, permissions: [], actor },
            }),
          () => resetRoleWorkflow(container).run({ input: { key: "writer", actor } }),
          () => deleteRoleWorkflow(container).run({ input: { key: role.key, actor } }),
        ]) {
          await expect(run()).rejects.toThrow();
        }
        expect((await rbac.listRoles({})).length).toBe(count);
        expect((await stored(role.key))!.permissions).toEqual(role.permissions);
        expect((await stored("writer"))!.permissions).toEqual(["orders.view"]);
      });
    });
  },
});
