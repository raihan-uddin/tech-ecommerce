import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
  seedStore,
} from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";

jest.setTimeout(120 * 1000);

const clients = loadAllClients();

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("GET /store/carts/:id/payment-methods (#625)", () => {
      it.each(clients.map((c) => [c.id, c] as const))(
        "%s: nothing before shipping, COD for delivery, pay at showroom for pickup",
        async (_id, client) => {
          const container = getContainer();
          const seeded = await seedStore(container, client);
          const {
            result: [product],
          } = await createProductsWorkflow(container).run({
            input: {
              products: [
                {
                  title: "Test camera",
                  status: ProductStatus.PUBLISHED,
                  options: [{ title: "Default", values: ["Default"] }],
                  sales_channels: [{ id: seeded.salesChannelId }],
                  variants: [
                    {
                      title: "Default",
                      options: { Default: "Default" },
                      manage_inventory: false,
                      prices: [{ currency_code: "bdt", amount: 5000 }],
                    },
                  ],
                },
              ],
            },
          });
          const headers = { "x-publishable-api-key": seeded.publishableKey };
          const {
            data: { cart },
          } = await api.post(
            "/store/carts",
            {
              region_id: seeded.regionId,
              shipping_address: { country_code: "bd", city: "Dhaka", address_1: "Road 1" },
              items: [{ variant_id: product!.variants[0]!.id, quantity: 1 }],
            },
            { headers },
          );
          const methods = async () =>
            (await api.get(`/store/carts/${cart.id}/payment-methods`, { headers })).data;
          const cod = {
            provider_id: COD_PROVIDER,
            code: "cod",
            name: "Cash on Delivery",
            districts: [],
            fee_percent: 0,
            logo: null,
          };
          const showroom = {
            provider_id: SHOWROOM_PROVIDER,
            code: "showroom",
            name: "Pay at showroom",
            districts: [],
            fee_percent: 0,
            logo: null,
          };

          expect(await methods()).toEqual({
            shipping: null,
            payment_methods: [],
            by_shipping: { delivery: [cod], pickup: [showroom] },
          });

          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          const pick = (code: string) => options.find((o) => o.type.code === code)!.id;

          await api.post(
            `/store/carts/${cart.id}/shipping-methods`,
            { option_id: pick(DELIVERY_DHAKA) },
            { headers },
          );
          expect(await methods()).toMatchObject({ shipping: "delivery", payment_methods: [cod] });

          // Switching to pickup replaces the shipping method.
          await api.post(
            `/store/carts/${cart.id}/shipping-methods`,
            { option_id: pick(STORE_PICKUP) },
            { headers },
          );
          expect(await methods()).toMatchObject({
            shipping: "pickup",
            payment_methods: [showroom],
          });
        },
      );

      it("admin rules (#494): COD above its max and outside its districts is hidden and refused", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, clients[0]!);
        const {
          result: [product],
        } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Rule camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 5000 }],
                  },
                ],
              },
            ],
          },
        });
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const save = async (cod: Record<string, unknown>) => {
          const [row] = await settings.listShopSettings({ key: "payments" });
          const value = {
            methods: [
              {
                code: "cod",
                name: { en: "Cash on Delivery", bn: "ক্যাশ অন ডেলিভারি" },
                min_order: null,
                max_order: null,
                districts: [],
                ...cod,
              },
            ],
          };
          if (row) await settings.updateShopSettings({ id: row.id, value });
          else await settings.createShopSettings({ key: "payments", value });
        };
        const headers = { "x-publishable-api-key": seeded.publishableKey };
        const newCart = async (city: string, quantity = 1) =>
          (
            await api.post(
              "/store/carts",
              {
                region_id: seeded.regionId,
                shipping_address: { country_code: "bd", city, address_1: "Road 1" },
                items: [{ variant_id: product!.variants[0]!.id, quantity }],
              },
              { headers },
            )
          ).data.cart;
        const delivery = async (cartId: string, locale = "en") =>
          (await api.get(`/store/carts/${cartId}/payment-methods?locale=${locale}`, { headers }))
            .data.by_shipping.delivery;

        // Bangla names for /bn.
        await save({});
        const dhaka = await newCart("Dhaka");
        expect((await delivery(dhaka.id, "bn"))[0]).toMatchObject({
          code: "cod",
          name: "ক্যাশ অন ডেলিভারি",
        });

        // Max order: ৳5,000 is allowed at a ৳5,000 cap, two units (৳10,000) are not.
        await save({ max_order: 5000 });
        expect((await delivery(dhaka.id)).map((m: { code: string }) => m.code)).toEqual(["cod"]);
        const big = await newCart("Dhaka", 2);
        expect(await delivery(big.id)).toEqual([]);

        // Districts: listed with the method; a cart addressed elsewhere does not get it.
        await save({ districts: ["dhaka", "gazipur"] });
        expect((await delivery(dhaka.id))[0].districts).toEqual(["dhaka", "gazipur"]);
        const sylhet = await newCart("Sylhet");
        expect(await delivery(sylhet.id)).toEqual([]);

        // Completing is refused too, whatever the page showed.
        const options = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        const outside = options.find(
          (o) => o.type.code !== STORE_PICKUP && o.type.code !== DELIVERY_DHAKA,
        )!;
        await api.post(
          `/store/carts/${sylhet.id}/shipping-methods`,
          { option_id: outside.id },
          { headers },
        );
        const {
          data: { payment_collection },
        } = await api.post("/store/payment-collections", { cart_id: sylhet.id }, { headers });
        await api.post(
          `/store/payment-collections/${payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          { headers },
        );
        const res = await api.post(
          `/store/carts/${sylhet.id}/complete`,
          {},
          {
            headers,
            validateStatus: () => true,
          },
        );
        expect(res.data.type).not.toBe("order");
        expect(JSON.stringify(res.data)).toMatch(/not available for your delivery district/);
      });

      it("404 for an unknown cart; publishable key required", async () => {
        const seeded = await seedStore(getContainer(), clients[0]!);
        const headers = { "x-publishable-api-key": seeded.publishableKey };
        const res = await api.get("/store/carts/cart_nope/payment-methods", {
          headers,
          validateStatus: () => true,
        });
        expect(res.status).toBe(404);
        const noKey = await api.get("/store/carts/cart_nope/payment-methods", {
          validateStatus: () => true,
        });
        expect(noKey.status).toBe(400);
      });
    });
  },
});
