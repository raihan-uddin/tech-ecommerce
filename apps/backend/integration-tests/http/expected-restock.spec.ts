import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { shopToday } from "../../src/lib/expected-restock";
import { errorText } from "../../src/admin/lib/sdk";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { buildSearchDocuments } from "../../src/lib/search/documents";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { EXPECTED_RESTOCK_MODULE } from "../../src/modules/expected-restock";
import type ExpectedRestockModuleService from "../../src/modules/expected-restock/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
/** A day `n` days from the shop's today (`YYYY-MM-DD`). */
const day = (n: number) => shopToday(new Date(Date.now() + n * 86_400_000));

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("expected restock records (issue 319)", () => {
      let seeded: SeedStoreResult;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      let location: string;
      // CAM: tracked, nothing in stock. SVC: stock not tracked.
      const product: Record<string, string> = {};
      const variant: Record<string, string> = {};
      let item: string;

      const post = (path: string, body: object = {}, staff = owner) =>
        api.post(`/admin/expected-restocks${path}`, body, { headers: staff.headers, ...ok });
      const create = (body: object = {}, staff = owner) =>
        post("", { variant_id: variant.CAM, quantity: 10, expected_date: day(7), ...body }, staff);
      const shop = async (sku = "CAM") => {
        const res = await api.get(`/store/products/${product[sku]}`, {
          headers: { "x-publishable-api-key": seeded.publishableKey },
        });
        return res.data.product as {
          stock_state: string;
          expected_date?: string;
          variants: { stock_state: string; expected_date?: string }[];
        };
      };
      const stocked = async () => {
        const levels = await getContainer()
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ inventory_item_id: item, location_id: location });
        return levels[0] ? Number(levels[0].stocked_quantity) : null;
      };
      const audit = (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action }, { order: { created_at: "ASC" } });

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        owner = await staffUser(container, "owner");
        location = seeded.locationIds[0]!;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: ["CAM", "SVC"].map((sku) => ({
              title: `Product ${sku}`,
              status: ProductStatus.PUBLISHED,
              options: [{ title: "Default", values: ["Default"] }],
              sales_channels: [{ id: seeded.salesChannelId }],
              variants: [
                {
                  title: "Default",
                  sku,
                  options: { Default: "Default" },
                  manage_inventory: sku === "CAM",
                  prices: [{ currency_code: "bdt", amount: 1000 }],
                },
              ],
            })),
          },
        });
        for (const p of result) {
          product[p.variants[0]!.sku!] = p.id;
          variant[p.variants[0]!.sku!] = p.variants[0]!.id;
        }
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product_variant",
          fields: ["inventory_items.inventory_item_id"],
          filters: { id: variant.CAM },
        });
        item = (data[0] as { inventory_items: { inventory_item_id: string }[] }).inventory_items[0]!
          .inventory_item_id;
      });

      it("only roles with stock.edit write; signed-out callers are refused", async () => {
        const container = getContainer();
        for (const [role, status] of [
          ["manager", 201],
          ["warehouse_stock", 201],
          ["order_manager", 403],
          ["sales_showroom", 403],
          ["accounts", 403],
          ["content_seo", 403],
          ["support_readonly", 403],
        ] as const) {
          const staff = await staffUser(container, role);
          const made = await create({}, staff);
          expect([role, made.status]).toEqual([role, status]);
          const id = made.data.expected_restock?.id ?? "exrs_none";
          const denied = status === 403;
          for (const [path, body] of [
            [`/${id}`, { quantity: 3 }],
            [`/${id}/receive`, { location_id: location }],
            [`/${id}/cancel`, {}],
          ] as const) {
            const res = await post(path, body, staff);
            expect([role, path, res.status === 403]).toEqual([role, path, denied]);
          }
        }
        expect((await api.get("/admin/expected-restocks", ok)).status).toBe(401);
        expect((await api.post("/admin/expected-restocks", {}, ok)).status).toBe(401);
        // Nothing a refused role sent was written.
        expect(await audit("expected_restock.create")).toHaveLength(2);
      });

      it("a sold-out product with an open record shows the expected date in the shop", async () => {
        expect(await shop()).toMatchObject({ stock_state: "out" });
        expect(await shop()).not.toHaveProperty("expected_date");

        const made = await create({ supplier_name: " Dhaka Imports ", reference: "PO-17" });
        expect(made.status).toBe(201);
        expect(made.data.expected_restock).toMatchObject({
          variant_id: variant.CAM,
          quantity: 10,
          expected_date: day(7),
          supplier_name: "Dhaka Imports",
          reference: "PO-17",
          status: "open",
        });

        // The state stays "out" (not buyable); the date is what makes it "Expected".
        const seen = await shop();
        expect(seen).toMatchObject({ stock_state: "out", expected_date: day(7) });
        expect(seen.variants[0]).toMatchObject({ stock_state: "out", expected_date: day(7) });
        // Staff data never reaches the shop.
        expect(JSON.stringify(seen)).not.toMatch(/Dhaka Imports|PO-17|supplier/);

        const { docs } = await buildSearchDocuments(getContainer(), [product.CAM!]);
        expect(docs[0]).toMatchObject({
          stock_state: "out",
          in_stock: false,
          expected_date: day(7),
        });
        expect(JSON.stringify(docs[0])).not.toMatch(/Dhaka Imports|PO-17|supplier/);

        const [entry] = await audit("expected_restock.create");
        expect(entry).toMatchObject({
          actor_user_id: owner.user.id,
          entity_type: "expected_restock",
          entity_id: made.data.expected_restock.id,
          after: { quantity: 10, expected_date: day(7), supplier_name: "Dhaka Imports" },
        });

        const list = await api.get(`/admin/expected-restocks?product_id=${product.CAM}`, {
          headers: owner.headers,
        });
        expect(list.data).toMatchObject({ count: 1, expected_restocks: [{ reference: "PO-17" }] });
        const other = await api.get(`/admin/expected-restocks?product_id=${product.SVC}`, {
          headers: owner.headers,
        });
        expect(other.data.count).toBe(0);
      });

      it("the earliest date still to come wins; a date that has passed is not shown", async () => {
        const records =
          getContainer().resolve<ExpectedRestockModuleService>(EXPECTED_RESTOCK_MODULE);
        // Overdue (the API refuses a past date, so it is written as time would leave it).
        await records.createExpectedRestocks({
          variant_id: variant.CAM!,
          quantity: 5,
          expected_date: day(-2),
        });
        expect(await shop()).not.toHaveProperty("expected_date");
        await create({ expected_date: day(20) });
        await create({ expected_date: day(9) });
        expect(await shop()).toMatchObject({ expected_date: day(9) });
      });

      it("a product that is in stock never shows an expected date", async () => {
        await getContainer()
          .resolve(Modules.INVENTORY)
          .createInventoryLevels([
            { inventory_item_id: item, location_id: location, stocked_quantity: 2 },
          ]);
        await create();
        const seen = await shop();
        expect(seen).toMatchObject({ stock_state: "low", low_stock_qty: 2 });
        expect(seen).not.toHaveProperty("expected_date");
        expect(seen.variants[0]).not.toHaveProperty("expected_date");
      });

      it("validation: bad dates, quantities, fields and products are refused", async () => {
        for (const body of [
          { expected_date: day(-1) },
          { expected_date: "2027-02-30" },
          { expected_date: "next week" },
          { quantity: 0 },
          { quantity: 1.5 },
          { cost_price: 100 },
          { variant_id: variant.SVC }, // stock not tracked
        ]) {
          const res = await create(body);
          expect([body, res.status]).toEqual([body, 400]);
        }
        expect((await create({ variant_id: "variant_none" })).status).toBe(404);
        expect((await post("", {})).status).toBe(400);
        expect(await audit("expected_restock.create")).toHaveLength(0);

        const { data } = await create();
        const id = data.expected_restock.id;
        expect((await post(`/${id}`, {})).status).toBe(400);
        expect((await post(`/${id}`, { status: "received" })).status).toBe(400);
        expect((await post(`/${id}/receive`, {})).status).toBe(400);
        expect((await post(`/${id}/receive`, { location_id: "sloc_none" })).status).toBe(400);
        expect((await post(`/${id}/receive`, { location_id: location, quantity: 0 })).status).toBe(
          400,
        );
        expect((await post("/exrs_none", { quantity: 2 })).status).toBe(404);
        expect((await post("/exrs_none/cancel")).status).toBe(404);
        expect(await stocked()).toBeNull();
      });

      it("edit changes the date in the shop; cancel removes it; a closed record is final", async () => {
        const { data } = await create({ supplier_name: "Dhaka Imports" });
        const id = data.expected_restock.id;

        const edited = await post(`/${id}`, { expected_date: day(12), supplier_name: "" });
        expect(edited.status).toBe(200);
        expect(edited.data.expected_restock).toMatchObject({
          quantity: 10,
          expected_date: day(12),
          supplier_name: null,
        });
        expect(await shop()).toMatchObject({ stock_state: "out", expected_date: day(12) });
        expect((await audit("expected_restock.update"))[0]).toMatchObject({
          entity_id: id,
          before: { expected_date: day(7), supplier_name: "Dhaka Imports" },
          after: { expected_date: day(12), supplier_name: null },
        });

        const cancelled = await post(`/${id}/cancel`);
        expect(cancelled.status).toBe(200);
        expect(cancelled.data.expected_restock.status).toBe("cancelled");
        expect(await shop()).not.toHaveProperty("expected_date");
        expect((await audit("expected_restock.cancel"))[0]).toMatchObject({
          entity_id: id,
          before: { status: "open" },
          after: { status: "cancelled" },
        });

        for (const [path, body] of [
          [`/${id}`, { quantity: 4 }],
          [`/${id}/cancel`, {}],
          [`/${id}/receive`, { location_id: location }],
        ] as const) {
          expect([path, (await post(path, body)).status]).toEqual([path, 400]);
        }
        expect(await stocked()).toBeNull();
      });

      it("receiving adds the stock, closes the record and the product is in stock again", async () => {
        const { data } = await create();
        const id = data.expected_restock.id;

        const res = await post(`/${id}/receive`, { location_id: location });
        expect(res.status).toBe(200);
        expect(res.data).toMatchObject({
          stocked_quantity: 10,
          expected_restock: { id, status: "received", received_quantity: 10 },
        });
        expect(await stocked()).toBe(10);
        const seen = await shop();
        expect(seen.stock_state).toBe("in");
        expect(seen).not.toHaveProperty("expected_date");
        expect((await audit("expected_restock.receive"))[0]).toMatchObject({
          actor_user_id: owner.user.id,
          entity_id: id,
          before: { status: "open", stocked_quantity: 0 },
          after: {
            status: "received",
            received_quantity: 10,
            stocked_quantity: 10,
            sku: "CAM",
            location_id: location,
          },
        });

        // Not twice.
        expect((await post(`/${id}/receive`, { location_id: location })).status).toBe(400);
        expect(await stocked()).toBe(10);

        // A second delivery, short by 3: the counted units are added to what is there.
        const second = (await create({ quantity: 5 })).data.expected_restock.id;
        const short = await post(`/${second}/receive`, { location_id: location, quantity: 2 });
        expect(short.data).toMatchObject({
          stocked_quantity: 12,
          expected_restock: { quantity: 5, received_quantity: 2, status: "received" },
        });
        expect(await stocked()).toBe(12);
      });

      it("each write adds exactly one activity-log row (issue 1726)", async () => {
        const total = async () => {
          await new Promise((r) => setTimeout(r, 500)); // a stray row lands after the response
          const rows = await getContainer()
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({}, { order: { created_at: "ASC" }, take: null });
          return rows.map((r) => r.action);
        };
        const first = await create();
        const id = first.data.expected_restock.id as string;
        expect((await post(`/${id}`, { quantity: 12 })).status).toBe(200);
        expect((await post(`/${id}/receive`, { location_id: location })).status).toBe(200);
        const second = await create();
        expect((await post(`/${second.data.expected_restock.id}/cancel`)).status).toBe(200);
        expect(await total()).toEqual([
          "expected_restock.create",
          "expected_restock.update",
          "expected_restock.receive",
          "expected_restock.create",
          "expected_restock.cancel",
        ]);
      });

      it("two deliveries of one product received at once: both are added, each audited", async () => {
        const ids = [
          (await create({ quantity: 10 })).data.expected_restock.id,
          (await create({ quantity: 7 })).data.expected_restock.id,
        ];
        const res = await Promise.all(
          ids.map((id) => post(`/${id}/receive`, { location_id: location })),
        );
        expect(res.map((r) => r.status)).toEqual([200, 200]);
        expect(await stocked()).toBe(17);
        const rows = await audit("expected_restock.receive");
        expect(rows).toHaveLength(2);
        // One followed the other: each row starts where the other ended.
        const steps = rows
          .map((r) => [
            (r.before as { stocked_quantity: number }).stocked_quantity,
            (r.after as { stocked_quantity: number }).stocked_quantity,
          ])
          .sort((a, b) => a[0]! - b[0]!);
        expect(steps[0]![0]).toBe(0);
        expect(steps[1]![0]).toBe(steps[0]![1]);
        expect(steps[1]![1]).toBe(17);
      });

      it("the same record sent twice at once is received once", async () => {
        const id = (await create()).data.expected_restock.id;
        const res = await Promise.all(
          [1, 2].map(() => post(`/${id}/receive`, { location_id: location })),
        );
        expect(res.map((r) => r.status).sort()).toEqual([200, 400]);
        for (const [i, action] of ["receive", "cancel"].entries()) {
          const closed = i ? (await create()).data.expected_restock.id : id;
          if (i) await post(`/${closed}/cancel`);
          const again = await post(`/${closed}/${action}`, i ? {} : { location_id: location });
          const { en, bn } = errorText(new Error(again.data.message));
          expect([again.status, bn === en]).toEqual([400, false]);
        }
        expect(await stocked()).toBe(10);
        expect(await audit("expected_restock.receive")).toHaveLength(1);
      });

      it("receive racing cancel: exactly one wins, and stock agrees with the record", async () => {
        const id = (await create()).data.expected_restock.id;
        const [received, cancelled] = await Promise.all([
          post(`/${id}/receive`, { location_id: location }),
          post(`/${id}/cancel`),
        ]);
        expect([received.status, cancelled.status].sort()).toEqual([200, 400]);
        const record = await getContainer()
          .resolve<ExpectedRestockModuleService>(EXPECTED_RESTOCK_MODULE)
          .retrieveExpectedRestock(id);
        if (received.status === 200) {
          expect(record.status).toBe("received");
          expect(await stocked()).toBe(10);
        } else {
          expect(record.status).toBe("cancelled");
          expect(await stocked()).toBeNull();
        }
        expect(
          (await audit("expected_restock.receive")).length +
            (await audit("expected_restock.cancel")).length,
        ).toBe(1);
      });

      it("staff limited to one location receive there only", async () => {
        const container = getContainer();
        const other = await container
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations({ name: "Second warehouse" });
        const scoped = await staffUser(container, "warehouse_stock");
        await container
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .setUserRole(scoped.user.id, "warehouse_stock", location);
        const id = (await create()).data.expected_restock.id;

        expect((await post(`/${id}/receive`, { location_id: other.id }, scoped)).status).toBe(403);
        expect((await post(`/${id}/receive`, {}, scoped)).status).toBe(403);
        expect(await stocked()).toBeNull();
        expect(await audit("expected_restock.receive")).toHaveLength(0);

        expect((await post(`/${id}/receive`, { location_id: location }, scoped)).status).toBe(200);
        expect(await stocked()).toBe(10);
      });

      it("the list for a product without variants is empty, not everything", async () => {
        await create();
        const bare = await getContainer()
          .resolve(Modules.PRODUCT)
          .createProducts({ title: "No variants yet" });
        for (const query of [
          `product_id=${bare.id}`,
          "product_id=prod_none",
          `product_id=${product.SVC}&variant_id=${variant.CAM}`,
        ]) {
          const res = await api.get(`/admin/expected-restocks?${query}`, {
            headers: owner.headers,
          });
          expect([query, res.data.count, res.data.expected_restocks]).toEqual([query, 0, []]);
        }
      });
    });
  },
});
