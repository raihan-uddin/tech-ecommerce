import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 2096: a staff button that moves stock or money, pressed twice in the same moment. The same
// request is sent twice at once, as two browser tabs or a very fast double press do; the stock or
// the money must move once. Transfers, deliveries received, stock counts, cash received and
// packing have this test in their own specs. A refund by hand is not here: it is recorded twice
// (reported on the issue). Test data only.

type Answer = { status: number; data: { message?: string } };
type Parcel = {
  id: string;
  shipped_at: unknown;
  delivered_at: unknown;
  canceled_at: unknown;
  labels?: { tracking_number: string }[];
};
type Money = { id: string; captures?: { amount: unknown }[] };
type Order = {
  items: { id: string }[];
  fulfillments: Parcel[];
  payment_collections: { id: string; status: string; payments?: Money[] }[];
};

const [client] = loadAllClients();

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the same press twice at once (issue 2096)", () => {
      let headers: object;
      const post = (path: string, body: object = {}): Promise<Answer> =>
        api.post(path, body, { headers, validateStatus: () => true });
      /** The same request twice at the same moment; the two answers' statuses, lowest first. */
      const twice = async (path: string, body: object = {}) =>
        (await Promise.all([post(path, body), post(path, body)])).map((r) => r.status).sort();
      const read = async (id: string) =>
        (
          await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({
              entity: "order",
              fields: [
                "items.id",
                "fulfillments.id",
                "fulfillments.shipped_at",
                "fulfillments.delivered_at",
                "fulfillments.canceled_at",
                "fulfillments.labels.tracking_number",
                "payment_collections.id",
                "payment_collections.status",
                "payment_collections.payments.id",
                "payment_collections.payments.captures.amount",
              ],
              filters: { id },
            })
        ).data[0] as unknown as Order;
      /** Every amount recorded as received on the order. */
      const money = async (id: string) =>
        (await read(id)).payment_collections
          .flatMap((c) => c.payments ?? [])
          .flatMap((p) => p.captures ?? []);

      beforeEach(async () => {
        await seedRoles(getContainer());
        headers = (await staffUser(getContainer(), "owner")).headers;
      });

      it("sent, delivered and payment received: each happens once", async () => {
        const { order } = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const base = `/admin/orders/${order.id}/fulfillments`;
        const items = [{ id: (await read(order.id)).items[0]!.id, quantity: 1 }];
        expect((await post(base, { items })).status).toBe(200);
        const parcel = `${base}/${(await read(order.id)).fulfillments[0]!.id}`;

        // Sent.
        const sent = await twice(`${parcel}/shipments`, {
          items,
          labels: [{ tracking_number: "PATHAO-1", tracking_url: "", label_url: "" }],
          additional_data: { courier: "Pathao" },
        });
        expect(sent[0]).toBe(200);
        expect(sent[1]).not.toBe(500);
        const shipped = (await read(order.id)).fulfillments;
        expect(shipped).toHaveLength(1);
        expect(shipped[0]!.shipped_at).toBeTruthy();
        expect(shipped[0]!.labels).toHaveLength(1);

        // Delivered.
        const delivered = await twice(`${parcel}/mark-as-delivered`);
        expect(delivered[0]).toBe(200);
        expect(delivered[1]).not.toBe(500);
        expect((await read(order.id)).fulfillments[0]!.delivered_at).toBeTruthy();

        // Payment received: Medusa's own "Capture payment" on the order page.
        const payment = (await read(order.id)).payment_collections[0]!.payments![0]!.id;
        const captured = await twice(`/admin/payments/${payment}/capture`);
        expect(captured[0]).toBe(200);
        expect(captured[1]).not.toBe(500);
        expect(await money(order.id)).toHaveLength(1);
      });

      it("a phone order's parcel cancelled, and the order marked as paid: each happens once", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        const fulfillment = container.resolve(Modules.FULFILLMENT);
        const [profile] = await fulfillment.listShippingProfiles({ type: "default" });
        const delivery = (await fulfillment.listShippingOptions({}, { relations: ["type"] })).find(
          (o) => o.type.code === DELIVERY_DHAKA,
        )!;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Showroom camera",
                status: ProductStatus.PUBLISHED,
                shipping_profile_id: profile!.id,
                sales_channels: [{ id: seeded.salesChannelId }],
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    sku: "PRESS-CAM-1",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 5000 }],
                  },
                ],
              },
            ],
          },
        });
        const inventory = container.resolve(Modules.INVENTORY);
        const item = (await inventory.listInventoryItems({ sku: "PRESS-CAM-1" }))[0]!.id;
        await inventory.createInventoryLevels([
          { inventory_item_id: item, location_id: seeded.locationIds[0]!, stocked_quantity: 5 },
        ]);
        const stocked = async () =>
          Number(
            (await inventory.listInventoryLevels({ inventory_item_id: item }))[0]!.stocked_quantity,
          );
        const done = async (path: string, body: object = {}) => {
          const res = await post(path, body);
          expect([path, res.status, res.data.message ?? ""]).toEqual([path, 200, ""]);
          return res.data as { draft_order: { id: string } };
        };
        const customer = await container.resolve(Modules.CUSTOMER).createCustomers({
          email: "phone.buyer@example.test",
          first_name: "Karim",
          phone: "01811111111",
        });
        const { id } = (
          await done("/admin/draft-orders", {
            region_id: seeded.regionId,
            sales_channel_id: seeded.salesChannelId,
            customer_id: customer.id,
          })
        ).draft_order;
        const edit = `/admin/draft-orders/${id}/edit`;
        await done(edit);
        await done(`${edit}/items`, {
          items: [{ variant_id: result[0]!.variants[0]!.id, quantity: 2 }],
        });
        await done(`${edit}/shipping-methods`, { shipping_option_id: delivery.id });
        await done(`${edit}/confirm`);
        await done(`/admin/draft-orders/${id}`, {
          shipping_address: {
            first_name: "Karim",
            last_name: "Walkin",
            phone: "01811111111",
            address_1: "House 9, Road 2",
            city: "Dhaka",
            country_code: "bd",
          },
        });
        await done(`/admin/draft-orders/${id}/payment-method`, { payment_method: "cod" });
        await done(`/admin/draft-orders/${id}/convert-to-order`);

        // Packed, then the parcel cancelled: the two units come back once.
        const base = `/admin/orders/${id}/fulfillments`;
        await done(base, { items: [{ id: (await read(id)).items[0]!.id, quantity: 2 }] });
        expect(await stocked()).toBe(3);
        const cancelled = await twice(`${base}/${(await read(id)).fulfillments[0]!.id}/cancel`);
        expect(cancelled[0]).toBe(200);
        expect(cancelled[1]).not.toBe(500);
        expect(await stocked()).toBe(5);

        // Packed again and delivered, then marked as paid: "Mark as paid" is for an order without an
        // open payment, as earlier phone orders are.
        await done(base, { items: [{ id: (await read(id)).items[0]!.id, quantity: 2 }] });
        const parcel = (await read(id)).fulfillments.find((f) => !f.canceled_at)!;
        await done(`${base}/${parcel.id}/mark-as-delivered`);
        const [due] = (await read(id)).payment_collections;
        const payments = container.resolve(Modules.PAYMENT);
        await payments.cancelPayment(due!.payments![0]!.id);
        await payments.updatePaymentCollections(due!.id, { status: "not_paid" as never });
        const paid = await twice(`/admin/payment-collections/${due!.id}/mark-as-paid`, {
          order_id: id,
        });
        expect(paid[0]).toBe(200);
        expect(paid[1]).not.toBe(500);
        expect(await money(id)).toHaveLength(1);
      });
    });
  },
});
