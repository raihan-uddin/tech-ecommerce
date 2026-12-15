import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { builderCatalogue, builderSettings, engine, engineInput } from "../../src/lib/builder";
import { seedStore } from "../../src/lib/seed-store";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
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
        const product = (title: string, amount: number, tracked = false) => ({
          title,
          status: ProductStatus.PUBLISHED,
          options: [{ title: "Default", values: ["Default"] }],
          variants: [
            {
              title: "Default",
              sku: title.replace(/\W+/g, "-").toUpperCase(),
              options: { Default: "Default" },
              // Tracked with no stock = out of stock; untracked = always sellable.
              manage_inventory: tracked,
              prices: [{ currency_code: "bdt", amount }],
            },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("HDCVI Dome 2MP", 1450),
              product("HDCVI Dome 2MP cheap", 1300, true), // out of stock
              product("XVR 4-Channel", 3300),
              product("SkyHawk 1TB", 3500),
              product("Video Balun", 150),
              product("Draft Camera", 900),
            ],
          },
        });
        const [cam, cheap, xvr, disk, balun, draft] = result;
        for (const [k, p] of Object.entries({ cam, cheap, xvr, disk, balun, draft })) {
          variant[k] = p!.variants![0]!.id;
        }
        await container
          .resolve("product")
          .updateProducts(draft!.id, { status: ProductStatus.DRAFT });

        const attrs = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const enumOf = (values: string[]) =>
          values.map((value) => ({ value, label: { en: value, bn: value } })) as unknown as Record<
            string,
            unknown
          >;
        const created = await attrs.createAttributes([
          {
            key: "signal",
            label: { en: "Signal", bn: "" },
            type: "enum",
            options: enumOf(["hd_analog", "ip", "hybrid"]),
          },
          { key: "resolution_mp", label: { en: "Resolution", bn: "" }, type: "number" },
          {
            key: "indoor_outdoor",
            label: { en: "Indoor / outdoor", bn: "" },
            type: "enum",
            options: enumOf(["indoor", "outdoor", "both"]),
          },
          { key: "channels", label: { en: "Channels", bn: "" }, type: "number" },
          { key: "hdd_bays", label: { en: "HDD bays", bn: "" }, type: "number" },
          { key: "max_hdd_tb", label: { en: "Max HDD", bn: "" }, type: "number" },
          { key: "storage_tb", label: { en: "Storage", bn: "" }, type: "number" },
        ]);
        const id = Object.fromEntries(created.map((a) => [a.key, a.id]));
        const text = (product_id: string, key: string, value_text: string) => ({
          product_id,
          attribute_id: id[key]!,
          value_text,
        });
        const number = (product_id: string, key: string, value_number: number) => ({
          product_id,
          attribute_id: id[key]!,
          value_number,
        });
        const camera = (p: { id: string }) => [
          text(p.id, "signal", "hd_analog"),
          number(p.id, "resolution_mp", 2),
          text(p.id, "indoor_outdoor", "indoor"),
        ];
        await attrs.createProductAttributeValues([
          ...camera(cam!),
          ...camera(cheap!),
          ...camera(draft!),
          text(xvr!.id, "signal", "hd_analog"),
          number(xvr!.id, "channels", 4),
          number(xvr!.id, "hdd_bays", 1),
          number(xvr!.id, "max_hdd_tb", 6),
          number(disk!.id, "storage_tb", 1),
        ] as never);
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const value = {
          ...(await builderSettings(container)),
          accessories: {
            balun: variant.balun!,
            power_adapter_12v: null,
            cat6_per_m: null,
            coax_per_m: null,
            conduit_per_m: null,
          },
        };
        const [row] = await settings.listShopSettings({ key: "builder" });
        if (row) await settings.updateShopSettings({ id: row.id, value });
        else await settings.createShopSettings({ key: "builder", value });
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
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const [row] = await settings.listShopSettings({ key: "theme" });
        const theme = (row?.value ?? {}) as { flags?: Record<string, boolean> };
        const value = { ...theme, flags: { ...theme.flags, package_builder: true } };
        if (row) await settings.updateShopSettings({ id: row.id, value });
        else await settings.createShopSettings({ key: "theme", value });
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
