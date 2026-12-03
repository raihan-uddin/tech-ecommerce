import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { PAYMENT_PROVIDERS, locationKey, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(120 * 1000);

const clients = loadAllClients();

async function counts(container: MedusaContainer) {
  const [regions, taxRegions, locations, channels, sets, options, keys] = await Promise.all([
    container.resolve(Modules.REGION).listRegions({}),
    container.resolve(Modules.TAX).listTaxRegions({}),
    container.resolve(Modules.STOCK_LOCATION).listStockLocations({}),
    container.resolve(Modules.SALES_CHANNEL).listSalesChannels({}),
    container.resolve(Modules.FULFILLMENT).listFulfillmentSets({}),
    container.resolve(Modules.FULFILLMENT).listShippingOptions({}),
    container.resolve(Modules.API_KEY).listApiKeys({ type: "publishable" }),
  ]);
  return {
    regions: regions.length,
    taxRegions: taxRegions.length,
    locations: locations.length,
    channels: channels.length,
    sets: sets.length,
    options: options.length,
    keys: keys.length,
  };
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("seed-store (#275, #276, #627, #625)", () => {
      it("finds at least two clients to seed", () => {
        expect(clients.length).toBeGreaterThanOrEqual(2);
      });

      it.each(clients.map((c) => [c.id, c] as const))(
        "%s: seeds an empty DB from client.json, and a second run changes nothing",
        async (_id, client) => {
          const container = getContainer();
          const first = await seedStore(container, client);
          expect(first.created.length).toBeGreaterThan(0);
          const before = await counts(container);

          const second = await seedStore(container, client);
          expect(second.created).toEqual([]);
          expect(await counts(container)).toEqual(before);
          expect(second.publishableKey).toBe(first.publishableKey);

          // Store
          const [store] = await container
            .resolve(Modules.STORE)
            .listStores({}, { relations: ["supported_currencies"] });
          expect(store!.name).toBe(client.legalName);
          expect(store!.supported_currencies!.map((c) => c.currency_code)).toEqual(["bdt"]);
          expect(store!.default_sales_channel_id).toBe(first.salesChannelId);
          expect(store!.default_region_id).toBe(first.regionId);

          // Region Bangladesh, BDT, both launch payment providers
          const {
            data: [region],
          } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "region",
            fields: ["currency_code", "countries.iso_2", "payment_providers.id"],
            filters: { id: first.regionId },
          });
          expect(region!.currency_code).toBe("bdt");
          expect(region!.countries!.map((c) => c!.iso_2)).toEqual(["bd"]);
          expect(region!.payment_providers!.map((p) => p!.id).sort()).toEqual(
            [...PAYMENT_PROVIDERS].sort(),
          );

          // Tax region bd with the configured VAT rate
          const taxModule = container.resolve(Modules.TAX);
          const [taxRegion] = await taxModule.listTaxRegions({ country_code: "bd" });
          const rates = await taxModule.listTaxRates({ tax_region_id: taxRegion!.id });
          expect(rates.map((r) => r.rate)).toEqual([client.seed.tax.vatRatePct]);

          // One location per showroom, with phone, hours and the pickup flag stored
          expect(first.locationIds).toHaveLength(client.seed.showrooms.length);
          const locations = await container
            .resolve(Modules.STOCK_LOCATION)
            .listStockLocations({ id: first.locationIds });
          for (const showroom of client.seed.showrooms) {
            const loc = locations.find((l) => l.metadata?.seed_key === locationKey(showroom.name));
            expect(loc).toBeDefined();
            expect(loc!.metadata).toMatchObject({
              phone: showroom.phone ?? null,
              is_pickup_point: showroom.pickup,
            });
          }

          // Delivery fees and free store pickup
          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          const codes = options.map((o) => o.type.code).sort();
          expect(codes).toEqual(
            [
              "delivery-dhaka",
              "delivery-outside-dhaka",
              ...client.seed.showrooms.filter((s) => s.pickup).map(() => "store-pickup"),
            ].sort(),
          );
        },
      );

      it("keeps staff edits when the seed runs again", async () => {
        const container = getContainer();
        const client = clients[0]!;
        await seedStore(container, client);
        const storeModule = container.resolve(Modules.STORE);
        const [store] = await storeModule.listStores({});
        await storeModule.updateStores(store!.id, { name: "Renamed by staff" });

        await seedStore(container, client);
        const [after] = await storeModule.listStores({});
        expect(after!.name).toBe("Renamed by staff");
      });

      it("#627: with VAT set to 7.5 %, the shelf price is unchanged and the cart shows the VAT part", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, clients[0]!);

        // Staff change the rate (Owner/Accounts in the admin, RBAC + audit land in #280/#294).
        const taxModule = container.resolve(Modules.TAX);
        const [rate] = await taxModule.listTaxRates({ code: "vat" });
        await taxModule.updateTaxRates(rate!.id, { rate: 7.5 });

        const {
          result: [product],
        } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "VAT test camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 1075 }],
                  },
                ],
              },
            ],
          },
        });

        const headers = { "x-publishable-api-key": seeded.publishableKey };

        // The storefront can list products with the seeded publishable key.
        const list = await api.get(`/store/products?region_id=${seeded.regionId}`, { headers });
        expect(list.data.products.map((p: { id: string }) => p.id)).toContain(product!.id);

        const cart = await api.post(
          "/store/carts",
          { region_id: seeded.regionId, shipping_address: { country_code: "bd" } },
          { headers },
        );
        const cartId = cart.data.cart.id;
        const withItem = await api.post(
          `/store/carts/${cartId}/line-items`,
          { variant_id: product!.variants[0]!.id, quantity: 1 },
          { headers },
        );
        const c = withItem.data.cart;
        expect(c.total).toBe(1075); // tax-inclusive: the displayed price is what the cart charges
        expect(c.tax_total).toBeCloseTo(75, 0); // 1075 − 1075 / 1.075
      });
    });
  },
});
