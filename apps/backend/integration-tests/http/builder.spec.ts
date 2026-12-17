import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import {
  builderCatalogue,
  builderFlags,
  builderSettings,
  engine,
  engineInput,
} from "../../src/lib/builder";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import { replaceSettingValue } from "../../src/lib/shop-setting-value";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { seedStore } from "../../src/lib/seed-store";
import { seedBuilderCatalogue, setPackageBuilderSwitch } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

// CCTV Package Builder on the server (#551): today's catalogue from Medusa (published products
// with builder attributes, calculated BDT price, sellable units) through the shared engine.

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("package builder catalogue and routes (#551)", () => {
      let store: Record<string, string>;
      const variant: Record<string, string> = {};

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        Object.assign(variant, await seedBuilderCatalogue(container));
      });

      it("reads published parts with their attributes, today's BDT price and stock", async () => {
        const container = getContainer();
        const catalogue = await builderCatalogue(container, await builderSettings(container));
        const by = (v: string) => catalogue.find((p) => p.variant_id === v);
        expect(by(variant.cam!)).toMatchObject({
          price: 1450,
          stock: "in",
          available: null,
          attributes: { signal: "hd_analog", resolution_mp: 2, indoor_outdoor: "indoor" },
        });
        expect(by(variant.cheap!)).toMatchObject({ stock: "out", available: 0 });
        expect(by(variant.xvr!)!.attributes).toEqual({
          signal: "hd_analog",
          channels: 4,
          hdd_bays: 1,
          max_hdd_tb: 6,
        });
        expect(by(variant.draft!)).toBeUndefined();
        // The balun has no builder attribute: it is loaded because the settings name it.
        expect(by(variant.balun!)).toMatchObject({ price: 150 });
      });

      it("the engine builds a package from it, never with the out-of-stock camera", async () => {
        const { catalogue, ctx } = await engineInput(getContainer());
        const r = engine.evaluate(
          { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 }, target_days: 5 } },
          catalogue,
          ctx,
        );
        expect(r.status).toBe("ok");
        expect(r.lines.map((l) => [l.role, l.variant_id, l.quantity])).toEqual(
          expect.arrayContaining([
            ["camera", variant.cam, 2],
            ["recorder", variant.xvr, 1],
            ["disk", variant.disk, 1],
          ]),
        );
        expect(r.lines.map((l) => l.variant_id)).not.toContain(variant.cheap);
        expect(r.totals.total).toBe(
          r.lines.reduce((n, l) => n + l.total, 0) + (r.installation.amount ?? 0),
        );
      });

      it("installation pricing (#1328): a saved value without one follows the client's preset; phone gives no amount", async () => {
        const container = getContainer();
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const [row] = await settings.listShopSettings({ key: "builder" });
        const saved = row!.value as { installation: Record<string, unknown> };
        // A value saved before the field existed.
        const installation = { ...saved.installation };
        delete installation.pricing;
        // Replace, not update: the module's update deep-merges, so \`pricing\` would stay (#1401).
        await replaceSettingValue(container, row!.id, { ...saved, installation });
        const preset = (await builderFlags()).installationPricing;
        expect((await builderSettings(container)).installation.pricing).toBe(preset);

        for (const pricing of ["bands", "phone"] as const) {
          await settings.updateShopSettings({
            id: row!.id,
            value: { ...saved, installation: { ...installation, pricing } },
          });
          const { catalogue, ctx } = await engineInput(container);
          const r = engine.evaluate(
            { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 }, target_days: 5 } },
            catalogue,
            ctx,
          );
          const items = r.lines.reduce((n, l) => n + l.total, 0);
          if (pricing === "phone") {
            expect(r.installation).toMatchObject({ mode: "phone", amount: null });
            expect(r.totals).toMatchObject({ items, installation: null, total: items });
          } else {
            expect(r.installation.mode).toBe("band");
            expect(r.totals.total).toBe(items + r.installation.amount!);
          }
        }
      });

      it("the Store API routes do not exist while features.packageBuilder is off", async () => {
        const res = await api.post(
          "/store/builder/cctv/quick-quote",
          { place: "home", cameras: 2, mount: "indoor" },
          { headers: store, ...ok },
        );
        expect(res.status).toBe(404);
        expect(
          (
            await api.get("/store/builder/cctv/options/recorder?answers={}", {
              headers: store,
              ...ok,
            })
          ).status,
        ).toBe(404);
      });

      it("the theme's package_builder switch turns the Store API on, as it does the pages", async () => {
        await setPackageBuilderSwitch(getContainer(), true);
        const res = await api.post(
          "/store/builder/cctv/quick-quote",
          { place: "home", cameras: 2, mount: "indoor" },
          { headers: store, ...ok },
        );
        expect(res.status).toBe(200);
        expect(res.data.builder).toBe("cctv");
      });
    });
  },
});
