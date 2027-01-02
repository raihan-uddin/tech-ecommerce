import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MigrationScriptsMigrator } from "@medusajs/framework/migrations";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { applyDefaultRoleChange } from "../../src/lib/rbac/default-role-changes";
import { MATRIX, type Matrix } from "../../src/lib/rbac/matrix";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import firstRelease from "../../src/lib/rbac/__tests__/first-release-roles.json";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const SCRIPTS = join(__dirname, "../../src/migration-scripts");
const OLD_ROLES: Record<string, string[]> = firstRelease.roles;

/** The default roles as the first release set them up. */
const FIRST_RELEASE: Matrix = {
  ...MATRIX,
  roles: Object.fromEntries(
    Object.entries(MATRIX.roles).map(([key, def]) => [
      key,
      { ...def, permissions: OLD_ROLES[key]! },
    ]),
  ),
};

/** What the deploy session runs on a server to list the stored rights (docs/runbooks/deploy.md). */
const LIST_SQL = `select r.key, r.is_default, (select count(*) from public.staff_user_role u where u.role_id = r.id and u.deleted_at is null), coalesce(string_agg(p.permission_key, ',' order by p.permission_key), '') from public.staff_role r left join public.staff_role_permission p on p.role_id = r.id and p.deleted_at is null where r.deleted_at is null group by r.id order by r.created_at`;

type Raw = { raw(sql: string, bindings?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    let container: MedusaContainer;
    let rbac: StaffRbacModuleService;
    const pg = () => container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Raw;
    const stored = async () =>
      Object.fromEntries(
        (await rbac.listRoles({}, { relations: ["permissions"] })).map((r) => [
          r.key,
          r.permissions.map((p) => p.permission_key).sort(),
        ]),
      );
    const entries = () =>
      container
        .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
        .listAuditEntries({ action: "role.defaults_update" }, { take: null });
    const today = (role: string) => [...MATRIX.roles[role]!.permissions].sort();
    /** `medusa db:migrate` runs the steps like this. */
    const runSteps = async (paths = [SCRIPTS]) => {
      const migrator = new MigrationScriptsMigrator({ container });
      await migrator.ensureMigrationsTable();
      await migrator.run(paths);
    };

    beforeEach(() => {
      container = getContainer();
      rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
    });

    it("a shop installed from the first release gets the new rights once; a right taken away there stays away", async () => {
      await seedRoles(container, FIRST_RELEASE);
      // The Owner had `prices.edit` taken from Manager, and made a role of the shop's own.
      const [manager] = await rbac.listRoles({ key: "manager" }, { relations: ["permissions"] });
      await rbac.deleteRolePermissions(
        manager!.permissions.find((p) => p.permission_key === "prices.edit")!.id,
      );
      const own = await rbac.createRoles({
        key: "custom_1",
        name: MATRIX.roles.manager!.name, // the same name as a default role
        description: MATRIX.roles.manager!.description,
        is_default: false,
        base_role_key: "manager",
      });
      await rbac.createRolePermissions({ role_id: own.id, permission_key: "orders.view" });

      const owner = await staffUser(container, "owner");
      const writer = await staffUser(container, "writer");
      const accounts = await staffUser(container, "accounts");
      const refused = { validateStatus: () => true };
      expect((await api.get("/admin/media", { ...refused, headers: writer.headers })).status).toBe(
        403,
      );
      expect(
        (await api.get("/admin/audit/export", { ...refused, headers: accounts.headers })).status,
      ).toBe(403);

      await runSteps();

      const after = await stored();
      for (const role of Object.keys(MATRIX.roles)) {
        expect(after[role]).toEqual(
          role === "manager" ? today(role).filter((k) => k !== "prices.edit") : today(role),
        );
      }
      expect(after.custom_1).toEqual(["orders.view"]);

      // The same sign-in works at once: rights are read on every request.
      expect((await api.get("/admin/media", { headers: writer.headers })).status).toBe(200);
      expect((await api.get("/admin/audit/export", { headers: accounts.headers })).status).toBe(
        200,
      );

      // One entry per role and step that changed, with the old and the new list.
      const log = await entries();
      expect(log.map((e) => `${(e.after as { step: string }).step} ${e.entity_id}`).sort()).toEqual(
        [
          ...Object.keys(MATRIX.roles).map((r) => `2026-12-17-media-library ${r}`),
          "2026-12-17-audit-export accounts",
          "2026-12-23-builder-rules developer",
          "2026-12-23-builder-rules owner",
          "2026-12-25-support-access developer",
          "2027-01-01-sales-reports accounts",
          "2027-01-01-sales-reports manager",
          "2027-01-01-sales-reports owner",
        ].sort(),
      );
      const entry = log.find((e) => e.entity_id === "writer")!;
      expect(entry).toMatchObject({
        actor_user_id: null,
        source: "system",
        entity_type: "role",
        before: { permissions: [...OLD_ROLES.writer!].sort() },
        after: { permissions: today("writer"), added: ["media.edit", "media.view"], removed: [] },
      });

      // A second run finds every step finished; and a step run again by hand changes nothing.
      await runSteps();
      const { change } = jest.requireActual(
        join(SCRIPTS, "20261217-default-roles-media-library.ts"),
      );
      const again = await applyDefaultRoleChange(container, change);
      expect(again.every((r) => !r.added.length && !r.removed.length)).toBe(true);
      expect(await stored()).toEqual(after);
      expect(await entries()).toHaveLength(log.length);

      // The read-only list for a server: keys, a staff count and right keys, nothing personal.
      const { rows } = await pg().raw(LIST_SQL);
      expect(rows).toHaveLength(11);
      const row = rows.find((r) => r.key === "writer")!;
      expect(row).toMatchObject({ is_default: true, count: "1" });
      expect(row.coalesce).toBe(today("writer").join(","));
      expect(JSON.stringify(rows)).not.toContain("@");
      expect(owner.user.id).toBeTruthy();
    });

    it("changes nothing in a shop that already has today's default roles, and writes no entry", async () => {
      // A new shop: the steps run before the store set-up and find no roles.
      await runSteps();
      expect(await stored()).toEqual({});
      await seedRoles(container);
      const before = await stored();
      // A shop where the store set-up was run again by hand after the release.
      for (const file of [
        "20261217-default-roles-media-library.ts",
        "20261217-default-roles-audit-export.ts",
        "20261223-default-roles-builder-rules.ts",
        "20261225-default-roles-support-access.ts",
      ]) {
        await applyDefaultRoleChange(container, jest.requireActual(join(SCRIPTS, file)).change);
      }
      expect(await stored()).toEqual(before);
      expect(await entries()).toHaveLength(0);
    });

    it("never touches a role of the shop's own that has a default role's key", async () => {
      const own = await rbac.createRoles({
        key: "writer",
        name: MATRIX.roles.writer!.name,
        description: MATRIX.roles.writer!.description,
        is_default: false,
      });
      await rbac.createRolePermissions({ role_id: own.id, permission_key: "content.view" });
      await seedRoles(container, FIRST_RELEASE); // leaves that role alone as well
      await runSteps();
      expect((await stored()).writer).toEqual(["content.view"]);
      expect((await entries()).map((e) => e.entity_id)).not.toContain("writer");
    });

    it("takes away a right that left the defaults, and never adds one the defaults do not give", async () => {
      await seedRoles(container);
      const safer: Matrix = structuredClone(MATRIX);
      safer.roles.developer!.permissions = safer.roles.developer!.permissions.filter(
        (k) => k !== "theme.publish",
      );
      const result = await applyDefaultRoleChange(
        container,
        {
          id: "2099-01-01-test",
          // refunds.create is the Owner's only; cost.view is still a default of Manager.
          add: { accounts: ["refunds.create"] },
          remove: { developer: ["theme.publish"], manager: ["cost.view"] },
        },
        safer,
      );
      expect(result).toEqual([
        { role: "accounts", added: [], removed: [], skipped: ["refunds.create"] },
        { role: "developer", added: [], removed: ["theme.publish"], skipped: [] },
        { role: "manager", added: [], removed: [], skipped: ["cost.view"] },
      ]);
      const after = await stored();
      expect(after.accounts).toEqual(today("accounts"));
      expect(after.manager).toEqual(today("manager"));
      expect(after.developer).toEqual(today("developer").filter((k) => k !== "theme.publish"));
      const log = await entries();
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        entity_id: "developer",
        after: { step: "2099-01-01-test", added: [], removed: ["theme.publish"] },
      });
    });

    it("support access: the Developer loses exactly two rights, once; one the Owner gave back stays (issue 291)", async () => {
      // A shop on the last release: every earlier step is done, and Developer still has both.
      const KEYS = ["integrations.keys.edit", "settings.edit"];
      const last: Matrix = structuredClone(MATRIX);
      last.roles.developer!.permissions.push(...KEYS);
      await seedRoles(container, last);
      const before = await stored();
      expect(before.developer).toEqual([...today("developer"), ...KEYS].sort());

      await runSteps();
      expect(await stored()).toEqual({ ...before, developer: today("developer") });
      const log = await entries();
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        entity_id: "developer",
        actor_user_id: null,
        after: { step: "2026-12-25-support-access", added: [], removed: KEYS },
      });

      const [developer] = await rbac.listRoles({ key: "developer" });
      await rbac.createRolePermissions({
        role_id: developer!.id,
        permission_key: "settings.edit",
      });
      await runSteps(); // the next deploy
      expect((await stored()).developer).toEqual([...today("developer"), "settings.edit"].sort());
      expect(await entries()).toHaveLength(1);
    });

    it("a step that fails in the middle leaves nothing behind", async () => {
      await seedRoles(container, FIRST_RELEASE);
      const before = await stored();
      // Accounts is written first; then Writer fails in the database (no right key).
      const broken = structuredClone(MATRIX);
      broken.roles.writer!.permissions.push(null as unknown as string);
      await expect(
        applyDefaultRoleChange(
          container,
          {
            id: "2099-01-02-test",
            add: { accounts: ["audit.export"], writer: [null as unknown as string] },
          },
          broken,
        ),
      ).rejects.toThrow();
      expect(await stored()).toEqual(before);
      expect(await entries()).toHaveLength(0);
    });

    it("a failed step is not marked as finished and runs again at the next deploy", async () => {
      const dir = mkdtempSync(join(tmpdir(), "role-steps-"));
      writeFileSync(
        join(dir, "20990101-default-roles-fails.js"),
        `exports.default = async () => { throw new Error("stop here"); };`,
      );
      await expect(runSteps([dir])).rejects.toThrow("stop here");
      const { rows } = await pg().raw(
        `select finished_at from script_migrations where script_name = ?`,
        ["20990101-default-roles-fails.js"],
      );
      expect(rows.every((r) => r.finished_at === null)).toBe(true);
      expect(await new MigrationScriptsMigrator({ container }).getPendingMigrations([dir])).toEqual(
        [join(dir, "20990101-default-roles-fails.js")],
      );
    });

    it("two runs of one step at the same time change each role once", async () => {
      await seedRoles(container, FIRST_RELEASE);
      const { change } = jest.requireActual(
        join(SCRIPTS, "20261217-default-roles-media-library.ts"),
      );
      await Promise.all([
        applyDefaultRoleChange(container, change),
        applyDefaultRoleChange(container, change),
      ]);
      expect((await stored()).writer).toEqual(today("writer"));
      expect(await entries()).toHaveLength(Object.keys(MATRIX.roles).length);
    });
  },
});
