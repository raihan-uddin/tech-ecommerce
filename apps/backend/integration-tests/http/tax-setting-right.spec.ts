import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { withLocks } from "../../src/lib/stock-lock";
import { TAX_LOCK } from "../../src/lib/tax-setting-guard";
import { CURRENCY_LIST_REFUSED, TAX_BUSY, TAX_OWNER_ONLY } from "../../src/lib/tax-setting-text";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// The VAT values Medusa keeps in regions and price preferences: only the Owner changes them, as in
// Settings → Tax. A save that sends them as they are goes on. The seeded shop has prices with VAT.

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("VAT values in Medusa's own settings", () => {
      let container: MedusaContainer;
      let regionId: string;
      let storeId: string;
      let owner: object;
      let manager: object;
      /** Who may save settings, but is not the Owner. */
      let editors: [string, object][];

      beforeEach(async () => {
        container = getContainer();
        await seedRoles(container);
        regionId = (await seedStore(container, loadAllClients()[0]!)).regionId;
        storeId = (await container.resolve(Modules.STORE).listStores({}))[0]!.id;
        owner = (await staffUser(container, "owner")).headers;
        manager = (await staffUser(container, "manager")).headers;
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const role = await rbac.createRoles({
          key: "custom_settings",
          name: { en: "Settings", bn: "সেটিংস" },
          description: { en: "", bn: "" },
          base_role_key: "manager",
        });
        await rbac.createRolePermissions(
          ["settings.view", "settings.edit"].map((permission_key) => ({
            role_id: role.id,
            permission_key,
          })),
        );
        const custom = await staffUser(container, "manager");
        await rbac.setUserRole(custom.user.id, role.key);
        const developer = await staffUser(container, "developer", ["settings.edit"]);
        editors = [
          ["custom", custom.headers],
          ["developer", developer.headers],
        ];
      });

      const post = (path: string, body: object, headers: object) =>
        api.post(path, body, { headers, validateStatus: () => true });
      const pricing = () => container.resolve(Modules.PRICING);
      const pref = async (attribute: string, value: string) =>
        (await pricing().listPricePreferences({ attribute: [attribute], value: [value] }))[0];
      const values = async () => ({
        automatic: (await container.resolve(Modules.REGION).retrieveRegion(regionId))
          .automatic_taxes,
        region: (await pref("region_id", regionId))?.is_tax_inclusive,
        currency: (await pref("currency_code", "bdt"))?.is_tax_inclusive,
      });
      /** Everything a save of these values can write. */
      const stored = async () => ({
        setting: await container
          .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
          .getSetting("tax"),
        region: await container
          .resolve(Modules.REGION)
          .retrieveRegion(regionId, { relations: ["countries"] }),
        store: await container
          .resolve(Modules.STORE)
          .retrieveStore(storeId, { relations: ["supported_currencies"] }),
        preferences: await pricing().listPricePreferences({}, { order: { id: "ASC" } }),
      });
      const SEEDED = { automatic: true, region: true, currency: true };
      const refused = async (path: string, body: object) => {
        for (const [who, headers] of editors) {
          const res = await post(path, body, headers);
          expect([who, res.status, res.data.message]).toEqual([who, 403, TAX_OWNER_ONLY]);
        }
        expect((await post(path, body, manager)).status).toBe(403);
      };
      const allowed = async (path: string, body: object) => {
        for (const [who, headers] of editors) {
          expect([who, (await post(path, body, headers)).status]).toEqual([who, 200]);
        }
        expect((await post(path, body, manager)).status).toBe(403);
      };

      it("a region: the same values go through with the other fields, a change is the Owner's", async () => {
        const path = `/admin/regions/${regionId}`;
        expect(await values()).toEqual(SEEDED);
        await allowed(path, {
          name: "Bangladesh 2",
          automatic_taxes: true,
          is_tax_inclusive: true,
        });
        await allowed(path, { name: "Bangladesh 3" });
        await refused(path, { name: "No", automatic_taxes: false, is_tax_inclusive: true });
        await refused(path, { name: "No", is_tax_inclusive: false });
        expect(await values()).toEqual(SEEDED);
        const region = await container.resolve(Modules.REGION).retrieveRegion(regionId);
        expect(region.name).toBe("Bangladesh 3");

        const body = { automatic_taxes: false, is_tax_inclusive: false };
        expect((await post(path, body, owner)).status).toBe(200);
        expect(await values()).toEqual({ automatic: false, region: false, currency: true });
      });

      it("a region without a preference counts as prices without VAT, as its form shows it", async () => {
        const path = `/admin/regions/${regionId}`;
        await pricing().deletePricePreferences([(await pref("region_id", regionId))!.id]);
        await allowed(path, { name: "B", automatic_taxes: true, is_tax_inclusive: false });
        await refused(path, { is_tax_inclusive: true });
      });

      it("a region's countries and currency; making and deleting a region", async () => {
        const path = `/admin/regions/${regionId}`;
        await allowed(path, { name: "B", countries: ["BD"], currency_code: "BDT" });
        await refused(path, { countries: [] });
        await refused(path, { countries: ["bd", "in"] });
        await refused(path, { currency_code: "usd" });

        const made = { name: "Two", currency_code: "bdt", is_tax_inclusive: true };
        for (const headers of [manager, ...editors.map(([, h]) => h)]) {
          expect((await post("/admin/regions", made, headers)).status).toBe(403);
          const del = await api.delete(path, { headers, validateStatus: () => true });
          expect(del.status).toBe(403);
        }
        const two = await post("/admin/regions", made, owner);
        expect(two.status).toBe(200);
        const change = { countries: ["in"], currency_code: "usd" };
        expect((await post(`/admin/regions/${two.data.region.id}`, change, owner)).status).toBe(
          200,
        );
        const gone = await api.delete(`/admin/regions/${two.data.region.id}`, { headers: owner });
        expect(gone.status).toBe(200);
      });

      it("the store's currencies", async () => {
        const path = `/admin/stores/${storeId}`;
        const currency = (is_tax_inclusive?: boolean, currency_code = "bdt") => ({
          currency_code,
          is_default: currency_code === "bdt",
          ...(is_tax_inclusive === undefined ? {} : { is_tax_inclusive }),
        });
        await allowed(path, { supported_currencies: [currency(true)] });
        await allowed(path, { supported_currencies: [currency()] });
        await refused(path, { supported_currencies: [currency(false)] });
        // A currency more, one fewer, or another default is the Owner's too.
        const usd = { currency_code: "usd", is_default: false };
        await refused(path, { name: "No", supported_currencies: [] });
        await refused(path, { supported_currencies: [{ ...usd, is_default: true }] });
        await refused(path, { supported_currencies: [currency(), usd] });
        const both = [currency(), { ...usd, is_tax_inclusive: false }];
        expect((await post(path, { supported_currencies: both }, owner)).status).toBe(200);
        await allowed(path, {
          supported_currencies: [usd, { ...currency(true), currency_code: "BDT" }],
        });
        // Its VAT value is kept under the one code.
        const upper = [
          { ...currency(true), currency_code: "BDT" },
          { ...usd, is_tax_inclusive: false },
        ];
        expect((await post(path, { supported_currencies: upper }, owner)).status).toBe(200);
        expect(await pref("currency_code", "BDT")).toBeUndefined();
        await refused(path, { supported_currencies: [currency()] });
        await refused(path, { supported_currencies: [currency(), currency(true, "usd")] });
        await refused(path, {
          supported_currencies: [
            { ...usd, is_default: true },
            { ...currency(), is_default: false },
          ],
        });
        // Not a list anybody means to send, so not even the Owner's.
        for (const list of [
          [currency(), currency()],
          [currency(), { ...usd, currency_code: "BDT" }],
          [{ ...currency(), currency_code: " bdt" }],
        ]) {
          for (const headers of [owner, editors[0]![1]]) {
            const res = await post(path, { supported_currencies: list }, headers);
            expect([res.status, res.data.message]).toEqual([400, CURRENCY_LIST_REFUSED]);
          }
        }
        const { store } = await stored();
        expect(
          store.supported_currencies!.map((c) => [c.currency_code, c.is_default]).sort(),
        ).toEqual([
          ["bdt", true],
          ["usd", false],
        ]);
        expect(store.name).not.toBe("No");
        expect(await values()).toEqual(SEEDED);
        expect((await post(path, { name: "Shop" }, editors[0]![1])).status).toBe(200);

        const off = { supported_currencies: [currency(false)] };
        expect((await post(path, off, owner)).status).toBe(200);
        expect(await values()).toEqual({ ...SEEDED, currency: false });
      });

      it("price preferences: every write is the Owner's, also with the same value", async () => {
        const own = (await pref("region_id", regionId))!;
        const path = `/admin/price-preferences/${own.id}`;
        const made = { attribute: "region_id", value: regionId, is_tax_inclusive: true };
        for (const headers of [manager, ...editors.map(([, h]) => h)]) {
          for (const res of [
            await post(path, { is_tax_inclusive: true }, headers),
            await post(path, { value: "reg_other" }, headers),
            await post("/admin/price-preferences", made, headers),
            await api.delete(path, { headers, validateStatus: () => true }),
          ]) {
            expect(res.status).toBe(403);
          }
        }
        expect(await values()).toEqual(SEEDED);
        expect((await post(path, { is_tax_inclusive: false }, owner)).status).toBe(200);
        expect((await api.delete(path, { headers: owner })).status).toBe(200);
        expect((await post("/admin/price-preferences", made, owner)).status).toBe(200);
        expect(await values()).toEqual(SEEDED);
      });

      it("the minimum margin: only the Owner changes it, others read it", async () => {
        const body = { value: { min_margin_pct: 10 } };
        for (const headers of [manager, ...editors.map(([, h]) => h)]) {
          for (const key of ["pricing", "Pricing"]) {
            expect((await post(`/admin/settings/${key}`, body, headers)).status).toBe(403);
          }
          const read = await api.get("/admin/settings/pricing", { headers });
          expect(read.data.value?.min_margin_pct).not.toBe(10);
        }
        expect((await post("/admin/settings/pricing", body, owner)).status).toBe(200);
        const now = await api.get("/admin/settings/pricing", { headers: editors[0]![1] });
        expect(now.data.value).toEqual({ min_margin_pct: 10 });
      });

      it("the order alert addresses: only the Owner changes them, others read them", async () => {
        const body = { value: { emails: ["orders@example.test"] } };
        for (const headers of [manager, ...editors.map(([, h]) => h)]) {
          for (const key of ["order_alerts", "Order_Alerts"]) {
            expect((await post(`/admin/settings/${key}`, body, headers)).status).toBe(403);
          }
          const read = await api.get("/admin/settings/order_alerts", { headers });
          expect(read.data.value?.emails ?? []).toEqual([]);
        }
        expect((await post("/admin/settings/order_alerts", body, owner)).status).toBe(200);
        const now = await api.get("/admin/settings/order_alerts", { headers: editors[0]![1] });
        expect(now.data.value).toEqual(body.value);
      });

      it("the couriers' tracking links: only the Owner changes them, others read them", async () => {
        const body = {
          value: {
            tracking_url_templates: { pathao: "https://track.example.test/{tracking_number}" },
          },
        };
        const before = (await api.get("/admin/settings/couriers", { headers: owner })).data.value;
        for (const headers of [manager, ...editors.map(([, h]) => h)]) {
          for (const key of ["couriers", "Couriers"]) {
            expect((await post(`/admin/settings/${key}`, body, headers)).status).toBe(403);
          }
          const read = await api.get("/admin/settings/couriers", { headers });
          expect(read.data.value).toEqual(before);
        }
        expect((await post("/admin/settings/couriers", body, owner)).status).toBe(200);
        const now = await api.get("/admin/settings/couriers", { headers: editors[0]![1] });
        expect(now.data.value).toEqual(body.value);
      });

      it("the stored value is read under the lock that Settings → Tax holds too", async () => {
        let release!: () => void;
        const released = new Promise<void>((r) => (release = r));
        let holding!: Promise<void>;
        await new Promise<void>((locked) => {
          holding = withLocks(
            container,
            [TAX_LOCK],
            () => {
              locked();
              return released;
            },
            () => new Error("busy"),
          );
        });
        let answered = 0;
        const count = <T>(res: T) => (answered++, res);
        // Sent while VAT is included; the Owner's change is saved first.
        const stale = post(
          `/admin/regions/${regionId}`,
          { is_tax_inclusive: true },
          editors[0]![1],
        ).then(count);
        await new Promise((r) => setTimeout(r, 500));
        expect(answered).toBe(0);
        await pricing().updatePricePreferences(
          { attribute: ["region_id"], value: [regionId] },
          { is_tax_inclusive: false },
        );
        release();
        await holding;
        expect((await stale).status).toBe(403);
        expect((await values()).region).toBe(false);
      });

      it("Settings → Tax waits for the lock, and both saves at once end as the Owner's", async () => {
        const save = () =>
          post(
            "/admin/settings/tax",
            { value: { vat_rate_pct: 0, prices_include_tax: false } },
            owner,
          );
        await withLocks(
          container,
          [TAX_LOCK],
          async () => {
            const before = await stored();
            // Every route that says it is busy gives up after 3 seconds, and has saved nothing.
            const waiting = await Promise.all([
              save(),
              post(`/admin/regions/${regionId}`, { name: "New", is_tax_inclusive: false }, owner),
              post(
                `/admin/stores/${storeId}`,
                {
                  name: "New",
                  supported_currencies: [
                    { currency_code: "bdt", is_default: true, is_tax_inclusive: false },
                  ],
                },
                owner,
              ),
              post(
                "/admin/price-preferences",
                { attribute: "currency_code", value: "usd", is_tax_inclusive: true },
                owner,
              ),
              post(
                `/admin/price-preferences/${before.preferences[0]!.id}`,
                { is_tax_inclusive: false },
                owner,
              ),
              api
                .delete(`/admin/price-preferences/${before.preferences[1]!.id}`, {
                  headers: owner,
                })
                .catch((e: { response: unknown }) => e.response),
            ]);
            for (const res of waiting) {
              expect([res.status, res.data.message]).toEqual([409, TAX_BUSY]);
            }
            expect(await stored()).toEqual(before);
          },
          () => new Error("busy"),
        );
        const [tax, same] = await Promise.all([
          save(),
          post(`/admin/regions/${regionId}`, { is_tax_inclusive: true }, editors[1]![1]),
        ]);
        expect(tax.status).toBe(200);
        expect([200, 403]).toContain(same.status);
        expect(await values()).toEqual({ automatic: true, region: false, currency: false });
      });
    });
  },
});
