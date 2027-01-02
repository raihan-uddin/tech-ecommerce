import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { seedStore } from "../../src/lib/seed-store";
import { THEME_LOCK_BUSY } from "../../src/lib/theme-history";
import { replaceSettingValue } from "../../src/lib/shop-setting-value";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { THEME_LOCK } from "../../src/workflows/settings/theme-history";
import { loadAllClients } from "../helpers/clients";
import { withConnectionsLeft } from "../helpers/connections";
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

        const saved = await withConnectionsLeft<{ status: number; data: { draft: object } }>(
          getContainer(),
          2,
          () => api.post("/admin/theme/draft", { value: draftValue }, opts(owner.headers)),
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
        // v1 is the look that was live before versions (so the first publish can be rolled back).
        expect(published.data).toMatchObject({
          value: draftValue,
          version: 2,
          draft_cleared: true,
        });
        expect(await storeTheme()).toEqual(draftValue);
        expect((await api.get("/admin/theme/draft", opts(owner.headers))).data.draft).toBeNull();
        const versions = (await api.get("/admin/theme/versions", opts(owner.headers))).data
          .versions;
        expect(versions).toEqual([
          expect.objectContaining({
            version: 2,
            note: "Eid colours",
            value: draftValue,
            by: owner.user.id,
            by_email: owner.user.email,
            rollback_of: null,
          }),
          expect.objectContaining({
            version: 1,
            note: "Live before versions",
            value: before,
            by: null,
            rollback_of: null,
          }),
        ]);
        expect((await audits("settings.theme.publish"))[0]).toMatchObject({
          actor_user_id: owner.user.id,
          before: expect.objectContaining({ palette: before.palette }),
          after: expect.objectContaining({ ...draftValue, version: 2, note: "Eid colours" }),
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
        // The live look before versions: this shop's own defaults (the seed may use another
        // client's palette when CLIENT differs from the first client).
        const container = getContainer();
        const [row] = await container
          .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
          .listShopSettings({ key: "theme" });
        await replaceSettingValue(container, row!.id, defaults);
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
        const rolled = await api.post("/admin/theme/rollback/2", {}, opts(owner.headers));
        expect(rolled.status).toBe(200);
        expect(rolled.data).toMatchObject({ value: v1, version: 4 });
        expect(await storeTheme()).toEqual(v1);
        const versions = (await api.get("/admin/theme/versions", opts(owner.headers))).data
          .versions;
        expect(versions.map((v: { version: number }) => v.version)).toEqual([4, 3, 2, 1]);
        expect(versions[0]).toMatchObject({ note: "Rollback to v2", rollback_of: 2, value: v1 });
        expect((await api.get("/admin/theme/draft", opts(owner.headers))).data.draft.value).toEqual(
          draftValue,
        );
        expect((await audits("settings.theme.rollback"))[0]).toMatchObject({
          actor_user_id: owner.user.id,
          before: expect.objectContaining({ hero: "c" }),
          after: expect.objectContaining({ palette: v1.palette, version: 4 }),
        });

        // The look live before the first publish can be restored too.
        const seeded = versions.find((v: { version: number }) => v.version === 1).value;
        expect((await api.post("/admin/theme/rollback/1", {}, opts(owner.headers))).status).toBe(
          200,
        );
        expect(await storeTheme()).toEqual(seeded);
      });

      it("rollback refuses a version whose palette is no longer this shop's; live unchanged", async () => {
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        await settings.createShopSettings({
          key: "theme_versions",
          value: {
            next: 2,
            items: [
              {
                version: 1,
                value: { ...defaults, palette: "no-such-palette" },
                note: "old",
                by: null,
                by_email: null,
                at: new Date().toISOString(),
                rollback_of: null,
              },
            ],
          },
        });
        const before = await storeTheme();
        const res = await api.post("/admin/theme/rollback/1", {}, opts(owner.headers));
        expect(res.status).toBe(400);
        expect(res.data.message).toMatch(/palette/);
        expect(await storeTheme()).toEqual(before);
        expect(
          (await api.get("/admin/theme/versions", opts(owner.headers))).data.versions,
        ).toHaveLength(1);
      });

      it("the draft and version rows are not reachable through /admin/settings/:key", async () => {
        for (const key of ["theme_draft", "theme_versions"]) {
          expect((await api.get(`/admin/settings/${key}`, opts(owner.headers))).status).toBe(400);
          expect(
            (
              await api.post(
                `/admin/settings/${key}`,
                { value: { next: 1, items: [] } },
                opts(owner.headers),
              )
            ).status,
          ).toBe(400);
        }
      });

      it("publish clears only the draft it published: a newer draft is kept", async () => {
        const a = { ...defaults, hero: "b" };
        const b = { ...defaults, hero: "c" };
        const first = (await api.post("/admin/theme/draft", { value: a }, opts(owner.headers))).data
          .draft;
        await new Promise((r) => setTimeout(r, 5));
        await api.post("/admin/theme/draft", { value: b }, opts(owner.headers));

        // The screen still showed draft A when it published.
        const stale = await api.post(
          "/admin/theme/publish",
          { value: a, note: "A", draft_updated_at: first.updated_at },
          opts(owner.headers),
        );
        expect(stale.status).toBe(200);
        expect(stale.data.draft_cleared).toBe(false);
        expect(stale.data.draft_kept).toBe(true);
        expect(await storeTheme()).toEqual(a);
        const kept = (await api.get("/admin/theme/draft", opts(owner.headers))).data.draft;
        expect(kept.value).toEqual(b);

        // A value sent without draft_updated_at never clears a draft.
        const plain = await api.post(
          "/admin/theme/publish",
          { value: a, note: "again" },
          opts(owner.headers),
        );
        expect(plain.data.draft_cleared).toBe(false);

        // Publishing with the current draft's time clears it.
        const current = await api.post(
          "/admin/theme/publish",
          { value: b, note: "B", draft_updated_at: kept.updated_at },
          opts(owner.headers),
        );
        expect(current.data.draft_cleared).toBe(true);
        expect((await api.get("/admin/theme/draft", opts(owner.headers))).data.draft).toBeNull();
      });

      it("publish says when the draft it started from was discarded meanwhile (issue 1420)", async () => {
        const a = { ...defaults, hero: "b" };
        const draft = (await api.post("/admin/theme/draft", { value: a }, opts(owner.headers))).data
          .draft;
        await api.delete("/admin/theme/draft", opts(owner.headers));
        const res = await api.post(
          "/admin/theme/publish",
          { value: a, note: "A", draft_updated_at: draft.updated_at },
          opts(owner.headers),
        );
        expect(res.status).toBe(200);
        expect(res.data).toMatchObject({ draft_cleared: false, draft_kept: false });
        expect(await storeTheme()).toEqual(a);
      });

      it("a failed publish at 20 versions restores the dropped oldest one (issue 1420)", async () => {
        for (let i = 1; i <= 19; i++) {
          const value = { ...defaults, hero: ["a", "b", "c"][i % 3] };
          await api.post("/admin/theme/publish", { value, note: `n${i}` }, opts(owner.headers));
        }
        const versions = async () =>
          (await api.get("/admin/theme/versions", opts(owner.headers))).data.versions;
        const before = await versions();
        // 19 publishes + the look live before versions: full.
        expect(before).toHaveLength(20);
        expect(before[19].version).toBe(1);
        const live = await storeTheme();

        // The audit write (the last step) fails: the whole publish is undone.
        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("db down"));
        try {
          const res = await api.post(
            "/admin/theme/publish",
            { value: { ...defaults, hero: "c", palette: palettes[1]!.id }, note: "fails" },
            opts(owner.headers),
          );
          expect(res.status).toBeGreaterThanOrEqual(500);
        } finally {
          spy.mockRestore();
        }
        expect(await versions()).toEqual(before);
        expect(await storeTheme()).toEqual(live);
      });

      it("publish and draft save answer 409 while another publish holds the lock (issue 1420)", async () => {
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          transaction<T>(
            fn: (trx: { raw(sql: string, b?: unknown[]): Promise<unknown> }) => Promise<T>,
          ): Promise<T>;
        };
        /** Holds the theme lock on its own connection, as a running publish does. */
        const holdLock = async () => {
          let release!: () => void;
          const released = new Promise<void>((r) => (release = r));
          let locked!: () => void;
          const ready = new Promise<void>((r) => (locked = r));
          const done = pg.transaction(async (trx) => {
            await trx.raw("select pg_advisory_xact_lock(?)", [THEME_LOCK]);
            locked();
            await released;
          });
          await ready;
          return async () => {
            release();
            await done;
          };
        };
        const live = await storeTheme();
        const draftValue = { ...defaults, hero: "c" };

        let release = await holdLock();
        const blocked = await Promise.all([
          api.post(
            "/admin/theme/publish",
            { value: { ...defaults, hero: "b" }, note: "blocked" },
            opts(owner.headers),
          ),
          // The old direct save publishes too.
          api.post(
            "/admin/settings/theme",
            { value: { ...defaults, hero: "b" } },
            opts(owner.headers),
          ),
          api.post("/admin/theme/draft", { value: draftValue }, opts(owner.headers)),
        ]);
        await release();
        for (const res of blocked) {
          expect(res.status).toBe(409);
          expect(res.data.message).toBe(THEME_LOCK_BUSY);
        }
        expect(await storeTheme()).toEqual(live);
        expect((await api.get("/admin/theme/draft", opts(owner.headers))).data.draft).toBeNull();

        // A short wait is fine: the draft save goes through once the lock is free.
        release = await holdLock();
        const pending = api.post("/admin/theme/draft", { value: draftValue }, opts(owner.headers));
        await new Promise((r) => setTimeout(r, 1_000));
        await release();
        expect((await pending).status).toBe(200);
        expect((await api.get("/admin/theme/draft", opts(owner.headers))).data.draft.value).toEqual(
          draftValue,
        );
      });

      it("concurrent publishes each get their own version", async () => {
        // More than the pool's connections (knex default max 10): a waiting publish does not hold
        // one, so the holder is never starved (issue 1420).
        const values = ["a", "b", "c", "b", "a", "c", "a", "b", "c", "b", "a", "c"].map((hero) => ({
          ...defaults,
          hero,
        }));
        const results = await Promise.all(
          values.map((value, i) =>
            api.post("/admin/theme/publish", { value, note: `p${i}` }, opts(owner.headers)),
          ),
        );
        expect(results.map((r) => r.status)).toEqual(values.map(() => 200));
        const numbers = results.map((r) => r.data.version);
        expect(new Set(numbers).size).toBe(values.length);
        const versions = (await api.get("/admin/theme/versions", opts(owner.headers))).data
          .versions;
        // Every publish + the look live before versions, none lost.
        expect(versions).toHaveLength(values.length + 1);
        expect(versions.map((v: { note: string }) => v.note).sort()).toEqual(
          ["Live before versions", ...values.map((_, i) => `p${i}`)].sort(),
        );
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
        // 22 publishes + the look live before versions = 23; the newest 20 are kept.
        expect(versions).toHaveLength(20);
        expect(versions[0].version).toBe(23);
        expect(versions[19].version).toBe(4);
      });

      it("the old direct save still works and is kept as a version (no note)", async () => {
        const value = { ...defaults, hero: "b" };
        const res = await api.post("/admin/settings/theme", { value }, opts(owner.headers));
        expect(res.status).toBe(200);
        expect(await storeTheme()).toEqual(value);
        const [v] = (await api.get("/admin/theme/versions", opts(owner.headers))).data.versions;
        expect(v).toMatchObject({ version: 2, note: "", value });
        expect((await audits("settings.theme.update"))[0]).toMatchObject({
          after: expect.objectContaining({ hero: "b", version: 2 }),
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
