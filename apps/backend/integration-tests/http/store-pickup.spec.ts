import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import type { MedusaContainer } from "@medusajs/framework/types";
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

/** The published theme's `store_pickup` switch, as the admin saves it; `undefined` removes it. */
async function setPickupSwitch(container: MedusaContainer, on: boolean | undefined) {
  const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  const [row] = await settings.listShopSettings({ key: "theme" });
  const theme = (row?.value ?? {}) as { flags?: Record<string, boolean> };
  const flags = { ...theme.flags };
  if (on === undefined) delete flags.store_pickup;
  else flags.store_pickup = on;
  const value = { ...theme, flags };
  if (row) await settings.updateShopSettings({ id: row.id, value });
  else await settings.createShopSettings({ key: "theme", value });
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Theme & layout store_pickup switch (#1434)", () => {
      it.each(clients.map((c) => [c.id, c] as const))(
        "%s: off hides and refuses pickup and pay at showroom; on (or unset) restores them",
        async (_id, client) => {
          const container = getContainer();
          const seeded = await seedStore(container, client);
          const {
            result: [product],
          } = await createProductsWorkflow(container).run({
            input: {
              products: [
                {
                  title: "Pickup camera",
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
          const newCart = async () =>
            (
              await api.post(
                "/store/carts",
                {
                  region_id: seeded.regionId,
                  email: "shopper@example.com",
                  shipping_address: {
                    first_name: "Test",
                    last_name: "Shopper",
                    address_1: "Road 1",
                    city: "Dhaka",
                    country_code: "bd",
                    phone: "01700000000",
                  },
                  items: [{ variant_id: product!.variants[0]!.id, quantity: 1 }],
                },
                { headers },
              )
            ).data.cart as { id: string };
          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          const pick = (code: string) => options.find((o) => o.type.code === code)!.id;
          const listed = async (cartId: string) =>
            (
              await api.get(`/store/shipping-options?cart_id=${cartId}`, { headers })
            ).data.shipping_options.map((o: { id: string }) => o.id) as string[];
          const ship = (cartId: string, option: string) =>
            api.post(
              `/store/carts/${cartId}/shipping-methods`,
              { option_id: option },
              { headers, validateStatus: () => true },
            );
          const pay = async (cartId: string, provider: string) => {
            const {
              data: { payment_collection },
            } = await api.post("/store/payment-collections", { cart_id: cartId }, { headers });
            return api.post(
              `/store/payment-collections/${payment_collection.id}/payment-sessions`,
              { provider_id: provider },
              { headers, validateStatus: () => true },
            );
          };
          const complete = (cartId: string) =>
            api.post(
              `/store/carts/${cartId}/complete`,
              {},
              { headers, validateStatus: () => true },
            );

          // Unset (a theme saved before the switch): pickup is offered, as today.
          await setPickupSwitch(container, undefined);
          const before = await newCart();
          expect(await listed(before.id)).toContain(pick(STORE_PICKUP));
          // A cart that chose pickup and the showroom before the switch goes off.
          expect((await ship(before.id, pick(STORE_PICKUP))).status).toBe(200);
          expect((await pay(before.id, SHOWROOM_PROVIDER)).status).toBe(200);
          // An order placed for pickup before the switch goes off.
          const placed = await newCart();
          await ship(placed.id, pick(STORE_PICKUP));
          await pay(placed.id, SHOWROOM_PROVIDER);
          const order = (await complete(placed.id)).data;
          expect(order.type).toBe("order");

          await setPickupSwitch(container, false);
          const cart = await newCart();
          // Not listed, cannot be chosen, nothing to pay at the showroom with.
          expect(await listed(cart.id)).not.toContain(pick(STORE_PICKUP));
          expect(await listed(cart.id)).toContain(pick(DELIVERY_DHAKA));
          const refused = await ship(cart.id, pick(STORE_PICKUP));
          expect(refused.status).toBe(400);
          expect(JSON.stringify(refused.data)).toMatch(/Store pickup is not available/);
          expect(
            (
              await api.post(
                `/store/shipping-options/${pick(STORE_PICKUP)}/calculate`,
                { cart_id: cart.id },
                { headers, validateStatus: () => true },
              )
            ).status,
          ).toBe(400);
          // The same with other letter case, or with a query string.
          const others = [
            [`/store/Shipping-Options/${pick(STORE_PICKUP)}/calculate`, { cart_id: cart.id }],
            [
              `/store/carts/${cart.id}/shipping-methods?fields=id,/shipping-options/`,
              { option_id: pick(STORE_PICKUP) },
            ],
          ] as const;
          const answers: string[] = [];
          for (const [url, body] of others) {
            const res = await api.post(url, body, { headers, validateStatus: () => true });
            answers.push(`${res.status} ${res.data.message}`);
          }
          expect(answers).toEqual(
            others.map(() => "400 Store pickup is not available. Please choose home delivery."),
          );
          expect((await pay(cart.id, SHOWROOM_PROVIDER)).status).toBe(400);
          const methods = (await api.get(`/store/carts/${cart.id}/payment-methods`, { headers }))
            .data;
          expect(methods.by_shipping.pickup).toEqual([]);
          // Home delivery with cash on delivery still works.
          expect((await ship(cart.id, pick(DELIVERY_DHAKA))).status).toBe(200);
          expect((await pay(cart.id, COD_PROVIDER)).status).toBe(200);
          expect((await complete(cart.id)).data.type).toBe("order");
          // The cart from before cannot be completed with pickup now.
          const late = await complete(before.id);
          expect(late.data.type).not.toBe("order");
          expect(JSON.stringify(late.data)).toMatch(/Store pickup is not available/);
          // The pickup order placed before is unchanged.
          const [kept] = await container
            .resolve(Modules.ORDER)
            .listOrders({ id: order.order.id }, { relations: ["shipping_methods"] });
          expect(kept?.shipping_methods?.[0]?.shipping_option_id).toBe(pick(STORE_PICKUP));

          // Back on: everything returns.
          await setPickupSwitch(container, true);
          const again = await newCart();
          expect(await listed(again.id)).toContain(pick(STORE_PICKUP));
          expect((await ship(again.id, pick(STORE_PICKUP))).status).toBe(200);
          expect((await pay(again.id, SHOWROOM_PROVIDER)).status).toBe(200);
          expect((await complete(again.id)).data.type).toBe("order");
        },
      );
    });
  },
});
