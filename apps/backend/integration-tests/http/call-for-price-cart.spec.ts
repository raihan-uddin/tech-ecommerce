import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("call for price is enforced on the server (#719)", () => {
      let headers: Record<string, string>;
      let regionId: string;
      let normal: string; // a sellable variant
      let cfp: string; // call for price, but still carrying an old cash price
      let pricing: PricingExtrasModuleService;

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        const variant = (title: string) => ({
          title,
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
        });
        const { result } = await createProductsWorkflow(container).run({
          input: { products: [variant("Dome camera"), variant("PTZ camera")] },
        });
        normal = result[0]!.variants[0]!.id;
        cfp = result[1]!.variants[0]!.id;
        pricing = container.resolve(PRICING_EXTRAS_MODULE);
        await pricing.createVariantPriceInfos([
          { variant_id: normal, call_for_price: false },
          { variant_id: cfp, call_for_price: true },
        ]);
      });

      const newCart = async (variantId: string) =>
        api.post(
          "/store/carts",
          {
            region_id: regionId,
            email: "shopper@example.com",
            shipping_address: {
              first_name: "Test",
              last_name: "Shopper",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items: [{ variant_id: variantId, quantity: 1 }],
          },
          { headers, ...ok },
        );

      it("adding a call-for-price variant is refused, even with a cash price on it", async () => {
        const { data } = await newCart(normal);
        const add = await api.post(
          `/store/carts/${data.cart.id}/line-items`,
          { variant_id: cfp, quantity: 1 },
          { headers, ...ok },
        );
        expect(add.status).toBe(400);
        expect(add.data.message).toBe("This item is call for price");

        // A sellable variant still goes in.
        const again = await api.post(
          `/store/carts/${data.cart.id}/line-items`,
          { variant_id: normal, quantity: 1 },
          { headers, ...ok },
        );
        expect(again.status).toBe(200);
        expect(again.data.cart.items[0].quantity).toBe(2);
      });

      it("changing the quantity of an item that became call for price is refused", async () => {
        const { data } = await newCart(normal);
        const itemId = data.cart.items[0].id;
        const [info] = await pricing.listVariantPriceInfos({ variant_id: normal });
        await pricing.updateVariantPriceInfos({ id: info!.id, call_for_price: true });
        const upd = await api.post(
          `/store/carts/${data.cart.id}/line-items/${itemId}`,
          { quantity: 3 },
          { headers, ...ok },
        );
        expect(upd.status).toBe(400);
        expect(upd.data.message).toBe("This item is call for price");
        // Removing it is still allowed.
        const del = await api.delete(`/store/carts/${data.cart.id}/line-items/${itemId}`, {
          headers,
          ...ok,
        });
        expect(del.status).toBe(200);
      });

      it("completing a cart that holds a call-for-price item is refused", async () => {
        const container = getContainer();
        const { data } = await newCart(normal);
        const cartId = data.cart.id;
        const options = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        await api.post(
          `/store/carts/${cartId}/shipping-methods`,
          { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
          { headers },
        );
        const {
          data: { payment_collection },
        } = await api.post("/store/payment-collections", { cart_id: cartId }, { headers });
        await api.post(
          `/store/payment-collections/${payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          { headers },
        );
        // The item turns call for price after it was added (its cash price stays).
        const [info] = await pricing.listVariantPriceInfos({ variant_id: normal });
        await pricing.updateVariantPriceInfos({ id: info!.id, call_for_price: true });

        const res = await api.post(`/store/carts/${cartId}/complete`, {}, { headers, ...ok });
        expect(res.data.type).not.toBe("order");
        expect(JSON.stringify(res.data)).toMatch(/This item is call for price/);

        // Switched back off, the same cart completes.
        await pricing.updateVariantPriceInfos({ id: info!.id, call_for_price: false });
        const done = await api.post(`/store/carts/${cartId}/complete`, {}, { headers, ...ok });
        expect(done.data.type).toBe("order");
      });

      it("a cart cannot even be created with a call-for-price item", async () => {
        const res = await newCart(cfp);
        expect(res.status).toBe(400);
        expect(res.data.message).toBe("This item is call for price");
      });
    });
  },
});
