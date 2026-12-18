import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const client = loadAllClients()[0]!;

type Theme = {
  palette: string;
  hero: string;
  flags: Record<string, boolean>;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("theme drafts, versions and rollback (issue 354)", () => {
      let store: { "x-publishable-api-key": string };
      let defaults: Theme;
      let palettes: { id: string }[];
      let owner: Awaited<ReturnType<typeof staffUser>>;
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      const storeTheme = async () =>
        (await api.get("/store/settings/storefront", { headers: store })).data.storefront.theme;
      const audits = (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action }, { order: { created_at: "DESC" } });

      /** A staff member whose custom role has exactly `permissions`. */
      let custom = 0;
      const withKeys = async (permissions: string[]) => {
        const rbac = getContainer().resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const key = `custom_theme_${++custom}`;
        const role = await rbac.createRoles({
          key,
          name: { en: key, bn: key },
          description: { en: "", bn: "" },
          base_role_key: "support_readonly",
        });
        for (const permission_key of permissions) {
          await rbac.createRolePermissions({ role_id: role.id, permission_key });
        }
        return staffUser(getContainer(), key);
      };

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client);
        store = { "x-publishable-api-key": seeded.publishableKey };
        await seedRoles(container);
        await seedSettings(container, client);
        owner = await staffUser(container, "owner");
        const options = (await api.get("/admin/theme/options", opts(owner.headers))).data;
        defaults = options.defaults;
        palettes = options.palettes;
      });

      it("a draft does not change the live shop; publish replaces it, versions it and clears the draft", async () => {
        const before = await storeTheme();
        const draftValue = { ...defaults, palette: palettes[1]!.id, hero: "b" };

        const saved = await api.post(
          "/admin/theme/draft",
          { value: draftValue },
          opts(owner.headers),
        );
        expect(saved.status).toBe(200);
        expect(saved.data.draft).toMatchObject({
          value: draftValue,
          updated_by: owner.user.id,
          updated_by_email: owner.user.email,
        });
        expect(await storeTheme()).toEqual(before);
        expect((await api.get("/admin/theme/draft", opts(owner.headers))).data.draft.value).toEqual(
          draftValue,
        );
        // Not reachable through the generic settings route.
        expect(
          (await api.get("/admin/settings/theme_draft", opts(owner.headers))).status,
        ).toBeGreaterThanOrEqual(400);
        expect((await audits("settings.theme_draft.save"))[0]).toMatchObject({
          actor_user_id: owner.user.id,
          entity_id: "theme",
          after: draftValue,
        });

        // Curated options only, for drafts too.
        for (const bad of [
          { ...defaults, palette: "no-such-palette" },
          { ...defaults, radius: "soft" },
          { ...defaults, hero: "z" },
        ]) {
          expect(
            (await api.post("/admin/theme/draft", { value: bad }, opts(owner.headers))).status,
          ).toBe(400);
        }

        // Publish needs a note; without a value it publishes the saved draft.
        expect((await api.post("/admin/theme/publish", {}, opts(owner.headers))).status).toBe(400);
        const published = await api.post(
          "/admin/theme/publish",
          { note: "Eid colours" },
          opts(owner.headers),
        );
        expect(published.status).toBe(200);
        expect(published.data).toMatchObject({ value: draftValue, version: 1 });
        expect(await storeTheme()).toEqual(draftValue);
        expect((await api.get("/admin/theme/draft", opts(owner.headers))).data.draft).toBeNull();
        const versions = (await api.get("/admin/theme/versions", opts(owner.headers))).data
          .versions;
        expect(versions).toEqual([
          expect.objectContaining({
            version: 1,
            note: "Eid colours",
            value: draftValue,
            by: owner.user.id,
            by_email: owner.user.email,
            rollback_of: null,
          }),
        ]);
        expect((await audits("settings.theme.publish"))[0]).toMatchObject({
          actor_user_id: owner.user.id,
          before: expect.objectContaining({ palette: before.palette }),
          after: expect.objectContaining({ ...draftValue, version: 1, note: "Eid colours" }),
        });

        // Nothing left to publish.
        expect(
          (await api.post("/admin/theme/publish", { note: "again" }, opts(owner.headers))).status,
        ).toBe(400);
      });

      it("publishing replaces the whole value: a flag left out is gone", async () => {
        const withFlag = { ...defaults, flags: { ...defaults.flags, package_builder: true } };
        const flags = { ...defaults.flags };
        delete flags.package_builder;
        const without = { ...defaults, flags };
        for (const [value, note] of [
          [withFlag, "on"],
          [without, "off"],
        ] as const) {
          expect(
            (await api.post("/admin/theme/publish", { value, note }, opts(owner.headers))).status,
          ).toBe(200);
        }
        expect((await storeTheme()).flags).not.toHaveProperty("package_builder");
      });

      it("rollback publishes an old version as a new one, audited; a draft is kept", async () => {
        const v1 = { ...defaults, palette: palettes[1]!.id };
        const v2 = { ...defaults, hero: "c" };
        for (const [value, note] of [
          [v1, "first"],
          [v2, "second"],
        ] as const) {
          await api.post("/admin/theme/publish", { value, note }, opts(owner.headers));
        }
        const draftValue = { ...defaults, hero: "b" };
        await api.post("/admin/theme/draft", { value: draftValue }, opts(owner.headers));
        expect(await storeTheme()).toEqual(v2);

        expect((await api.post("/admin/theme/rollback/99", {}, opts(owner.headers))).status).toBe(
          404,
        );
        expect((await api.post("/admin/theme/rollback/x", {}, opts(owner.headers))).status).toBe(
          404,
        );
        const rolled = await api.post("/admin/theme/rollback/1", {}, opts(owner.headers));
        expect(rolled.status).toBe(200);
        expect(rolled.data).toMatchObject({ value: v1, version: 3 });
        expect(await storeTheme()).toEqual(v1);
        const versions = (await api.get("/admin/theme/versions", opts(owner.headers))).data
          .versions;
        expect(versions.map((v: { version: number }) => v.version)).toEqual([3, 2, 1]);
        expect(versions[0]).toMatchObject({ note: "Rollback to v1", rollback_of: 1, value: v1 });
        expect((await api.get("/admin/theme/draft", opts(owner.headers))).data.draft.value).toEqual(
          draftValue,
        );
        expect((await audits("settings.theme.rollback"))[0]).toMatchObject({
          actor_user_id: owner.user.id,
          before: expect.objectContaining({ hero: "c" }),
          after: expect.objectContaining({ palette: v1.palette, version: 3 }),
        });
      });

      it("keeps the last 20 versions", async () => {
        for (let i = 1; i <= 22; i++) {
          const value = { ...defaults, hero: ["a", "b", "c"][i % 3] };
          expect(
            (await api.post("/admin/theme/publish", { value, note: `n${i}` }, opts(owner.headers)))
              .status,
          ).toBe(200);
        }
        const versions = (await api.get("/admin/theme/versions", opts(owner.headers))).data
          .versions;
        expect(versions).toHaveLength(20);
        expect(versions[0].version).toBe(22);
        expect(versions[19].version).toBe(3);
      });

      it("the old direct save still works and is kept as a version (no note)", async () => {
        const value = { ...defaults, hero: "b" };
        const res = await api.post("/admin/settings/theme", { value }, opts(owner.headers));
        expect(res.status).toBe(200);
        expect(await storeTheme()).toEqual(value);
        const [v] = (await api.get("/admin/theme/versions", opts(owner.headers))).data.versions;
        expect(v).toMatchObject({ version: 1, note: "", value });
        expect((await audits("settings.theme.update"))[0]).toMatchObject({
          after: expect.objectContaining({ hero: "b", version: 1 }),
        });
      });

      it("discard removes the draft, audited; the live shop does not change", async () => {
        const before = await storeTheme();
        const draftValue = { ...defaults, hero: "c" };
        await api.post("/admin/theme/draft", { value: draftValue }, opts(owner.headers));
        const res = await api.delete("/admin/theme/draft", opts(owner.headers));
        expect(res.status).toBe(200);
        expect((await api.get("/admin/theme/draft", opts(owner.headers))).data.draft).toBeNull();
        expect(await storeTheme()).toEqual(before);
        expect((await audits("settings.theme_draft.discard"))[0]).toMatchObject({
          actor_user_id: owner.user.id,
          before: draftValue,
          after: null,
        });
      });

      it("RBAC: view reads; edit saves drafts only; publish and rollback need edit + publish", async () => {
        const viewer = await withKeys(["theme.view"]);
        const editor = await withKeys(["theme.view", "theme.edit"]);
        const publisherOnly = await withKeys(["theme.view", "theme.publish"]);
        const none = await staffUser(getContainer(), "accounts"); // no theme key
        const value = { ...defaults, hero: "b" };
        await api.post("/admin/theme/publish", { value, note: "seed" }, opts(owner.headers));
        const live = await storeTheme();

        for (const who of [viewer, editor, publisherOnly]) {
          expect((await api.get("/admin/theme/draft", opts(who.headers))).status).toBe(200);
          expect((await api.get("/admin/theme/versions", opts(who.headers))).status).toBe(200);
        }
        expect((await api.get("/admin/theme/draft", opts(none.headers))).status).toBe(403);
        expect((await api.get("/admin/theme/versions", opts(none.headers))).status).toBe(403);

        // Draft: theme.edit.
        const draftValue = { ...defaults, hero: "c" };
        for (const who of [viewer, publisherOnly, none]) {
          expect(
            (await api.post("/admin/theme/draft", { value: draftValue }, opts(who.headers))).status,
          ).toBe(403);
          expect((await api.delete("/admin/theme/draft", opts(who.headers))).status).toBe(403);
        }
        expect(
          (await api.post("/admin/theme/draft", { value: draftValue }, opts(editor.headers)))
            .status,
        ).toBe(200);

        // Publish and rollback: theme.edit + theme.publish.
        for (const who of [viewer, editor, publisherOnly, none]) {
          expect(
            (await api.post("/admin/theme/publish", { note: "x" }, opts(who.headers))).status,
          ).toBe(403);
          expect((await api.post("/admin/theme/rollback/1", {}, opts(who.headers))).status).toBe(
            403,
          );
          // The old direct save needs both keys too.
          expect(
            (await api.post("/admin/settings/theme", { value: draftValue }, opts(who.headers)))
              .status,
          ).toBe(403);
        }
        expect(await storeTheme()).toEqual(live);
        expect((await api.get("/admin/theme/draft", opts(owner.headers))).data.draft.value).toEqual(
          draftValue,
        );

        // The editor's draft is published by the Owner.
        const res = await api.post(
          "/admin/theme/publish",
          { note: "editor's draft" },
          opts(owner.headers),
        );
        expect(res.status).toBe(200);
        expect(await storeTheme()).toEqual(draftValue);
      });
    });
  },
});
