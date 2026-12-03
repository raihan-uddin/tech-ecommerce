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
          const cod = { provider_id: COD_PROVIDER, code: "cod" };
          const showroom = { provider_id: SHOWROOM_PROVIDER, code: "showroom" };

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
