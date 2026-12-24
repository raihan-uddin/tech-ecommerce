import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createProductsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
} from "@medusajs/medusa/core-flows";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  DELIVERY_OUTSIDE,
  PAYMENT_PROVIDERS,
  RETURN_REASONS,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
  locationKey,
  seedStore,
  type SeedStoreResult,
} from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(120 * 1000);

const clients = loadAllClients();

// query.graph results are typed from generated .medusa/types, which CI does not have.
type RegionRow = {
  currency_code: string;
  countries: { iso_2: string }[];
  payment_providers: { id: string }[];
};
type OptionRow = { type: { code: string }; prices: { amount: number; currency_code: string }[] };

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

async function shippingOptions(container: MedusaContainer): Promise<OptionRow[]> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: ["type.code", "prices.amount", "prices.currency_code"],
  });
  return data as unknown as OptionRow[];
}

async function createProduct(container: MedusaContainer, seeded: SeedStoreResult, amount: number) {
  const { result } = await createProductsWorkflow(container).run({
    input: {
      products: [
        {
          title: `Test camera ${amount}`,
          status: ProductStatus.PUBLISHED,
          options: [{ title: "Default", values: ["Default"] }],
          sales_channels: [{ id: seeded.salesChannelId }],
          variants: [
            {
              title: "Default",
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount }],
            },
          ],
        },
      ],
    },
  });
  return result[0]!;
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
          const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "region",
            fields: ["currency_code", "countries.iso_2", "payment_providers.id"],
            filters: { id: first.regionId },
          });
          const region = data[0] as unknown as RegionRow;
          expect(region.currency_code).toBe("bdt");
          expect(region.countries.map((c) => c.iso_2)).toEqual(["bd"]);
          expect(region.payment_providers.map((p) => p.id).sort()).toEqual(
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

          // Delivery fees and free store pickup, amounts from client.json
          const amounts = (await shippingOptions(container))
            .map((o) => [o.type.code, o.prices.map((p) => p.amount)] as const)
            .sort(([a], [b]) => a.localeCompare(b));
          const pickups = client.seed.showrooms.filter((s) => s.pickup);
          expect(amounts).toEqual(
            [
              [
                DELIVERY_DHAKA,
                [client.seed.delivery.insideDhaka, client.seed.delivery.insideDhaka],
              ],
              [
                DELIVERY_OUTSIDE,
                [client.seed.delivery.outsideDhaka, client.seed.delivery.outsideDhaka],
              ],
              ...pickups.map(() => [STORE_PICKUP, [0, 0]] as const),
            ].sort(([a], [b]) => String(a).localeCompare(String(b))),
          );

          // Return reasons (issue 348), each with its Bangla label
          const reasons = await container.resolve(Modules.ORDER).listReturnReasons({});
          expect(reasons.map((r) => r.value).sort()).toEqual(
            RETURN_REASONS.map((r) => r.value).sort(),
          );
          for (const r of RETURN_REASONS) {
            expect(reasons.find((x) => x.value === r.value)).toMatchObject({
              label: r.label,
              metadata: { label_bn: r.label_bn },
            });
          }
        },
      );

      it("issue 348: a return reason staff renamed or deleted is not seeded again", async () => {
        const container = getContainer();
        await seedStore(container, clients[0]!);
        const orders = container.resolve(Modules.ORDER);
        const reasons = await orders.listReturnReasons({});
        const [renamed, deleted] = reasons;
        await orders.updateReturnReasons(renamed!.id, { value: "faulty", label: "Faulty" });
        await orders.softDeleteReturnReasons([deleted!.id]);

        expect((await seedStore(container, clients[0]!)).created).toEqual([]);
        const after = await orders.listReturnReasons({});
        expect(after).toHaveLength(RETURN_REASONS.length - 1);
        expect(after.find((r) => r.id === renamed!.id)).toMatchObject({ label: "Faulty" });
      });

      it("keeps staff edits and renames: no duplicates after renaming store, sets and key", async () => {
        const container = getContainer();
        const client = clients[0]!;
        const first = await seedStore(container, client);
        const before = await counts(container);

        const [store] = await container.resolve(Modules.STORE).listStores({});
        await container
          .resolve(Modules.STORE)
          .updateStores(store!.id, { name: "Renamed by staff" });
        const fulfillment = container.resolve(Modules.FULFILLMENT);
        for (const set of await fulfillment.listFulfillmentSets({})) {
          await fulfillment.updateFulfillmentSets({ id: set.id, name: `Renamed ${set.id}` });
        }
        const apiKeys = container.resolve(Modules.API_KEY);
        const [key] = await apiKeys.listApiKeys({ token: first.publishableKey });
        await apiKeys.updateApiKeys({ id: key!.id }, { title: "Renamed key" });

        const again = await seedStore(container, client);
        expect(again.created).toEqual([]);
        expect(await counts(container)).toEqual(before);
        expect(again.publishableKey).toBe(first.publishableKey);
        const [after] = await container.resolve(Modules.STORE).listStores({});
        expect(after!.name).toBe("Renamed by staff");
      });

      it("is crash-safe: missing links and shipping options are restored on the next run", async () => {
        const container = getContainer();
        const client = clients[0]!;
        const first = await seedStore(container, client);
        const before = await counts(container);
        const link = container.resolve(ContainerRegistrationKeys.LINK);
        const fulfillment = container.resolve(Modules.FULFILLMENT);

        // Simulate a run that died half-way.
        await link.dismiss({
          [Modules.SALES_CHANNEL]: { sales_channel_id: first.salesChannelId },
          [Modules.STOCK_LOCATION]: { stock_location_id: first.locationIds[0]! },
        });
        const options = await fulfillment.listShippingOptions({}, { relations: ["type"] });
        await fulfillment.deleteShippingOptions(
          options.filter((o) => o.type.code === DELIVERY_OUTSIDE).map((o) => o.id),
        );
        const [key] = await container
          .resolve(Modules.API_KEY)
          .listApiKeys({ token: first.publishableKey });
        await linkSalesChannelsToApiKeyWorkflow(container).run({
          input: { id: key!.id, remove: [first.salesChannelId] },
        });

        const again = await seedStore(container, client);
        expect(again.created).toEqual(
          expect.arrayContaining([
            expect.stringContaining("↔sales_channel:web"),
            `shipping_option:${DELIVERY_OUTSIDE}`,
            "api_key:publishable",
          ]),
        );
        expect((await shippingOptions(container)).map((o) => o.type.code)).toContain(
          DELIVERY_OUTSIDE,
        );
        // The orphaned key stays (revoke it in the admin); a new one is linked to Web.
        expect((await counts(container)).keys).toBe(before.keys + 1);
        expect((await seedStore(container, client)).created).toEqual([]);
      });

      it("#627: with VAT set to 7.5 %, the shelf price is unchanged and the cart shows the VAT part", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, clients[0]!);

        // Staff change the rate (Owner/Accounts in the admin, RBAC + audit land in #280/#294).
        const taxModule = container.resolve(Modules.TAX);
        const [rate] = await taxModule.listTaxRates({ code: "vat" });
        await taxModule.updateTaxRates(rate!.id, { rate: 7.5 });
        const product = await createProduct(container, seeded, 1075);
        const headers = { "x-publishable-api-key": seeded.publishableKey };

        // The storefront can list products with the seeded publishable key.
        const list = await api.get(`/store/products?region_id=${seeded.regionId}`, { headers });
        expect(list.data.products.map((p: { id: string }) => p.id)).toContain(product.id);

        const cart = await api.post(
          "/store/carts",
          { region_id: seeded.regionId, shipping_address: { country_code: "bd" } },
          { headers },
        );
        const withItem = await api.post(
          `/store/carts/${cart.data.cart.id}/line-items`,
          { variant_id: product.variants[0]!.id, quantity: 1 },
          { headers },
        );
        const c = withItem.data.cart;
        expect(c.total).toBe(1075); // tax-inclusive: the displayed price is what the cart charges
        expect(c.tax_total).toBeCloseTo(75, 0); // 1075 − 1075 / 1.075
      });

      describe("#625: payment method must match the delivery method (server-side)", () => {
        async function checkout(optionCode: string, provider: string) {
          const container = getContainer();
          const seeded = await seedStore(container, clients[0]!);
          const product = await createProduct(container, seeded, 5000);
          const headers = { "x-publishable-api-key": seeded.publishableKey };

          const {
            data: { cart },
          } = await api.post(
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
              items: [{ variant_id: product.variants[0]!.id, quantity: 1 }],
            },
            { headers },
          );
          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          const option = options.find((o) => o.type.code === optionCode)!;
          await api.post(
            `/store/carts/${cart.id}/shipping-methods`,
            { option_id: option.id },
            { headers },
          );
          const {
            data: { payment_collection },
          } = await api.post("/store/payment-collections", { cart_id: cart.id }, { headers });
          await api.post(
            `/store/payment-collections/${payment_collection.id}/payment-sessions`,
            { provider_id: provider },
            { headers },
          );
          return api.post(
            `/store/carts/${cart.id}/complete`,
            {},
            {
              headers,
              validateStatus: () => true,
            },
          );
        }

        it("COD with home delivery places an order awaiting payment", async () => {
          const res = await checkout(DELIVERY_DHAKA, COD_PROVIDER);
          expect(res.data.type).toBe("order");
          expect(res.data.order.payment_status).not.toBe("captured");
        });

        it("pay at showroom with store pickup places an order awaiting payment", async () => {
          const res = await checkout(STORE_PICKUP, SHOWROOM_PROVIDER);
          expect(res.data.type).toBe("order");
          expect(res.data.order.payment_status).not.toBe("captured");
        });

        it("refuses pay at showroom with home delivery", async () => {
          const res = await checkout(DELIVERY_DHAKA, SHOWROOM_PROVIDER);
          expect(res.data.type).not.toBe("order");
          expect(JSON.stringify(res.data)).toMatch(/only available with store pickup/);
        });

        it("refuses COD with store pickup", async () => {
          const res = await checkout(STORE_PICKUP, COD_PROVIDER);
          expect(res.data.type).not.toBe("order");
          expect(JSON.stringify(res.data)).toMatch(/only available with home delivery/);
        });
      });
    });
  },
});
