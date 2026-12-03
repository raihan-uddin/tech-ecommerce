import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createInventoryLevelsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("inventory: sell only what is in stock (#313)", () => {
      let store: Record<string, string>;
      let seeded: Awaited<ReturnType<typeof seedStore>>;
      let variantId: string;
      let inventoryItemId: string;
      let locationId: string;

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        store = { "x-publishable-api-key": seeded.publishableKey };
        locationId = seeded.locationIds[0]!;
        // The way the catalogue import creates products: default shipping profile, and variants
        // with tracked stock and no backorder.
        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Bullet camera 2MP",
                status: ProductStatus.PUBLISHED,
                shipping_profile_id: profile!.id,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: "BULLET-2MP",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    allow_backorder: false,
                    prices: [{ currency_code: "bdt", amount: 2500 }],
                  },
                ],
              },
            ],
          },
        });
        variantId = result[0]!.variants[0]!.id;
        const { data } = await container.resolve("query").graph({
          entity: "product_variant",
          fields: ["manage_inventory", "allow_backorder", "inventory_items.inventory_item_id"],
          filters: { id: variantId },
        });
        const variant = data[0] as {
          manage_inventory: boolean;
          allow_backorder: boolean;
          inventory_items: { inventory_item_id: string }[];
        };
        expect(variant).toMatchObject({ manage_inventory: true, allow_backorder: false });
        inventoryItemId = variant.inventory_items[0]!.inventory_item_id;
        await createInventoryLevelsWorkflow(container).run({
          input: {
            inventory_levels: [
              { inventory_item_id: inventoryItemId, location_id: locationId, stocked_quantity: 3 },
            ],
          },
        });
      });

      const newCart = (items: { variant_id: string; quantity: number }[]) =>
        api.post(
          "/store/carts",
          {
            region_id: seeded.regionId,
            email: "stock@example.test",
            shipping_address: {
              first_name: "Test",
              last_name: "Shopper",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items,
          },
          { headers: store, ...ok },
        );

      /** Shipping method, COD payment session, then complete: the storefront's checkout. */
      async function complete(cartId: string) {
        const options = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        const option = options.find((o) => o.type.code === DELIVERY_DHAKA)!;
        await api.post(
          `/store/carts/${cartId}/shipping-methods`,
          { option_id: option.id },
          { headers: store },
        );
        const {
          data: { payment_collection },
        } = await api.post("/store/payment-collections", { cart_id: cartId }, { headers: store });
        await api.post(
          `/store/payment-collections/${payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          { headers: store },
        );
        return api.post(`/store/carts/${cartId}/complete`, {}, { headers: store, ...ok });
      }

      const level = async () => {
        const [row] = await getContainer()
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ inventory_item_id: inventoryItemId, location_id: locationId });
        return {
          stocked: Number(row!.stocked_quantity),
          reserved: Number(row!.reserved_quantity),
        };
      };
      const reservations = () =>
        getContainer()
          .resolve(Modules.INVENTORY)
          .listReservationItems({ inventory_item_id: inventoryItemId });

      it("ordering more than is available fails with a clear error and reserves nothing", async () => {
        // Stock is 3. Four is refused when the cart is made.
        const tooMany = await newCart([{ variant_id: variantId, quantity: 4 }]);
        expect(tooMany.status).toBe(400);
        expect(tooMany.data.message).toMatch(/inventory/i);

        // A cart that fitted when it was made, but stock fell before checkout (re-check at
        // checkout, package-builder-spec 2.8): complete is refused and nothing is reserved.
        const cart = await newCart([{ variant_id: variantId, quantity: 3 }]);
        expect(cart.status).toBe(200);
        const owner = await staffUser(getContainer(), "owner");
        const cut = await api.post(
          `/admin/inventory-items/${inventoryItemId}/location-levels/${locationId}`,
          { stocked_quantity: 1 },
          { headers: owner.headers, ...ok },
        );
        expect(cut.status).toBe(200);
        const res = await complete(cart.data.cart.id);
        expect(res.status).toBe(400);
        // Core's message differs between add ("required inventory") and complete ("Not enough
        // stock"); the storefront's checkout reads both with /inventory|stock/i.
        expect(res.data.message).toMatch(/inventory|stock/i);
        expect(await reservations()).toHaveLength(0);
        expect(await level()).toEqual({ stocked: 1, reserved: 0 });
      });

      it("placing an order reserves the stock; the last unit sells once, then it is out", async () => {
        const cart = await newCart([{ variant_id: variantId, quantity: 2 }]);
        const res = await complete(cart.data.cart.id);
        expect(res.data.type).toBe("order");
        expect(await level()).toEqual({ stocked: 3, reserved: 2 });
        const [reservation] = await reservations();
        expect(Number(reservation!.quantity)).toBe(2);

        // One left: a second order for two is refused, one is fine.
        expect((await newCart([{ variant_id: variantId, quantity: 2 }])).status).toBe(400);
        const last = await newCart([{ variant_id: variantId, quantity: 1 }]);
        expect((await complete(last.data.cart.id)).data.type).toBe("order");
        expect(await level()).toEqual({ stocked: 3, reserved: 3 });
        expect((await newCart([{ variant_id: variantId, quantity: 1 }])).status).toBe(400);
      });

      it("cancelling the order releases the reservation", async () => {
        const cart = await newCart([{ variant_id: variantId, quantity: 2 }]);
        const placed = await complete(cart.data.cart.id);
        expect(placed.data.type).toBe("order");
        expect(await level()).toEqual({ stocked: 3, reserved: 2 });

        const manager = await staffUser(getContainer(), "order_manager");
        const cancelled = await api.post(
          `/admin/orders/${placed.data.order.id}/cancel`,
          {},
          { headers: manager.headers, ...ok },
        );
        expect(cancelled.status).toBe(200);
        expect(cancelled.data.order.status).toBe("canceled");
        expect(await reservations()).toHaveLength(0);
        expect(await level()).toEqual({ stocked: 3, reserved: 0 });

        // The two units can be sold again.
        const again = await newCart([{ variant_id: variantId, quantity: 3 }]);
        expect(again.status).toBe(200);
      });
    });
  },
});
