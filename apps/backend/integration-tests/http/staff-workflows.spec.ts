import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createInventoryLevelsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { getStoreStatus } from "../../src/lib/order-status";
import { loadAllClients } from "../helpers/clients";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Staff workflows (#372), driven through the admin API with each role's own token. There is no
// browser suite: Medusa's admin UI needs a built backend plus Postgres, which the e2e CI job
// (storefront + mock API, no database) does not have. These tests walk the same jobs the
// admin screens do, call by call, and check what each role may and may not do on the way.
const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("staff workflows by role (#372)", () => {
      beforeEach(async () => {
        await seedRoles(getContainer());
      });

      const as = (headers: object) => ({
        get: (path: string) => api.get(path, { headers, ...ok }),
        post: (path: string, body: object = {}) => api.post(path, body, { headers, ...ok }),
      });

      it("order manager: from a new COD order to delivered, with warehouse packing and the audit trail", async () => {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const sales = as((await staffUser(container, "sales_showroom")).headers);
        const warehouse = as((await staffUser(container, "warehouse_stock")).headers);
        const manager = as((await staffUser(container, "order_manager")).headers);
        const fields =
          "fields=id,status,payment_status,fulfillment_status,*returns,*items,*fulfillments,*payment_collections.payments";
        const read = async (who: typeof manager) =>
          (await who.get(`/admin/orders/${order.id}?${fields}`)).data.order;

        // Everyone with orders.view sees the order; it is New.
        for (const who of [sales, warehouse, manager]) {
          expect((await who.get(`/admin/orders/${order.id}`)).status).toBe(200);
        }
        const placed = await read(manager);
        expect(getStoreStatus(placed)).toBe("new");
        const lines = placed.items.map((i: { id: string; quantity: number }) => ({
          id: i.id,
          quantity: Number(i.quantity),
        }));

        // Sales cannot pack or take money; the warehouse packs; the manager ships.
        expect(
          (await sales.post(`/admin/orders/${order.id}/fulfillments`, { items: lines })).status,
        ).toBe(403);
        expect(
          (
            await sales.post(
              `/admin/payments/${placed.payment_collections[0].payments[0].id}/capture`,
            )
          ).status,
        ).toBe(403);
        expect(
          (await warehouse.post(`/admin/orders/${order.id}/fulfillments`, { items: lines })).status,
        ).toBe(200);
        const packed = await read(manager);
        expect(getStoreStatus(packed)).toBe("packed");

        const fulfillmentId = packed.fulfillments[0].id;
        const ship = await manager.post(
          `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/shipments`,
          {
            items: lines,
            labels: [{ tracking_number: "SF1001", tracking_url: "", label_url: "" }],
            additional_data: { courier: "steadfast" },
          },
        );
        expect(ship.status).toBe(200);
        expect(getStoreStatus(await read(manager))).toBe("shipped");

        // The courier delivers; Accounts mark the cash received (Order manager may not).
        const paymentId = placed.payment_collections[0].payments[0].id;
        expect((await manager.post(`/admin/payments/${paymentId}/capture`)).status).toBe(403);
        expect(
          (
            await manager.post(
              `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/mark-as-delivered`,
            )
          ).status,
        ).toBe(200);
        expect(getStoreStatus(await read(manager))).toBe("delivered");
        const accounts = as((await staffUser(container, "accounts")).headers);
        expect((await accounts.post(`/admin/payments/${paymentId}/capture`)).status).toBe(200);
        const settled = await read(manager);
        expect(settled.payment_status).toBe("captured");
        expect(getStoreStatus(settled)).toBe("delivered");

        // Order status changes land in the audit log.
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        expect((await audit.listAuditEntries({})).length).toBeGreaterThan(0);
      });

      it("warehouse: counts stock at a location; sales and content staff cannot change it", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        const locationId = seeded.locationIds[0]!;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Count camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    sku: "COUNT-1",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 1000 }],
                  },
                ],
              },
            ],
          },
        });
        const { data } = await container.resolve("query").graph({
          entity: "product_variant",
          fields: ["inventory_items.inventory_item_id"],
          filters: { id: result[0]!.variants[0]!.id },
        });
        const itemId = (data[0] as { inventory_items: { inventory_item_id: string }[] })
          .inventory_items[0]!.inventory_item_id;
        await createInventoryLevelsWorkflow(container).run({
          input: {
            inventory_levels: [
              { inventory_item_id: itemId, location_id: locationId, stocked_quantity: 5 },
            ],
          },
        });
        const warehouse = as((await staffUser(container, "warehouse_stock")).headers);
        const sales = as((await staffUser(container, "sales_showroom")).headers);
        const content = as((await staffUser(container, "content_seo")).headers);
        const level = `/admin/inventory-items/${itemId}/location-levels/${locationId}`;

        // Sales and content staff can look at stock but not change it.
        expect((await sales.get("/admin/inventory-items")).status).toBe(200);
        expect((await content.get("/admin/inventory-items")).status).toBe(200);
        expect((await sales.post(level, { stocked_quantity: 9 })).status).toBe(403);
        expect((await content.post(level, { stocked_quantity: 9 })).status).toBe(403);

        // The stock count: warehouse sets the counted quantity.
        const counted = await warehouse.post(level, { stocked_quantity: 8 });
        expect(counted.status).toBe(200);
        const [row] = await container
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ inventory_item_id: itemId, location_id: locationId });
        expect(Number(row!.stocked_quantity)).toBe(8);
      });

      it("content roles: edit product text and SEO; only Content & SEO may publish noindex; neither touches price or status", async () => {
        const container = getContainer();
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Content camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 1000 }],
                  },
                ],
              },
            ],
          },
        });
        const productId = result[0]!.id;
        const variantId = result[0]!.variants[0]!.id;
        const writer = as((await staffUser(container, "writer")).headers);
        const seo = as((await staffUser(container, "content_seo")).headers);
        const edit = (who: typeof seo, body: object) =>
          who.post(`/admin/products/${productId}`, body);

        expect((await edit(writer, { description: "Draft text by the writer" })).status).toBe(200);
        expect((await edit(seo, { description: "Edited by SEO" })).status).toBe(200);
        expect(
          (await seo.post(`/admin/products/${productId}/seo`, { seo_title: "Best CCTV" })).status,
        ).toBe(200);
        expect((await edit(writer, { metadata: { seo_noindex: true } })).status).toBe(403);
        expect((await edit(seo, { metadata: { seo_noindex: true } })).status).toBe(200);
        expect((await edit(seo, { status: "draft" })).status).toBe(403);
        expect((await seo.post(`/admin/variants/${variantId}/pricing`, { amount: 1 })).status).toBe(
          403,
        );
        expect(
          (await writer.post(`/admin/variants/${variantId}/pricing`, { amount: 1 })).status,
        ).toBe(403);

        const saved = (await seo.get(`/admin/products/${productId}`)).data.product;
        expect(saved).toMatchObject({
          description: "Edited by SEO",
          status: "published",
          metadata: { seo_title: "Best CCTV", seo_noindex: true },
        });
      });
    });
  },
});
