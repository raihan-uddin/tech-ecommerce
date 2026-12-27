import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { DELIVERY_DHAKA, seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { isUnfinished } from "../../src/lib/unfinished-orders";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 346: a phone or showroom order taken by staff with Medusa's native draft orders, driven
// through the admin API as the admin screens do, never through the storefront: create the draft
// for a customer, add items and delivery in a draft edit, set the address, convert it into an
// order. Proves the stock is reserved only once it is an order, the totals are the catalogue
// price plus the delivery fee, every write is audited with field names only, and a role without
// `orders.create` is refused. Test data only.

const PRICE = 5000;
const [client] = loadAllClients();

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("phone and showroom orders from draft orders (issue 346)", () => {
      let container: MedusaContainer;
      let seeded: SeedStoreResult;
      let variantId: string;
      let inventoryItemId: string;
      let deliveryOptionId: string;

      const as = (staff: { headers: object }) => ({
        post: (path: string, body: object = {}) =>
          api.post(path, body, { headers: staff.headers, validateStatus: () => true }),
        get: (path: string) =>
          api.get(path, { headers: staff.headers, validateStatus: () => true }),
      });

      const level = async () => {
        const [l] = await container
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ inventory_item_id: inventoryItemId });
        return { stocked: Number(l!.stocked_quantity), reserved: Number(l!.reserved_quantity) };
      };

      const audited = async () =>
        (
          await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({}, { order: { created_at: "ASC" } })
        ).map((e) => e.action);

      /** Core writes are audited just after the response. */
      const auditEntry = async (action: string) => {
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        for (const end = Date.now() + 5000; Date.now() < end;) {
          const [entry] = await audit.listAuditEntries({ action });
          if (entry) return entry;
          await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error(`no audit entry for ${action}; have ${(await audited()).join(", ")}`);
      };

      const address = {
        first_name: "Karim",
        last_name: "Walkin",
        phone: "01811111111",
        address_1: "House 9, Road 2",
        city: "Dhaka",
        country_code: "bd",
      };

      beforeEach(async () => {
        container = getContainer();
        await seedRoles(container);
        seeded = await seedStore(container, client!);
        const fulfillment = container.resolve(Modules.FULFILLMENT);
        const [profile] = await fulfillment.listShippingProfiles({ type: "default" });
        deliveryOptionId = (
          await fulfillment.listShippingOptions({}, { relations: ["type"] })
        ).find((o) => o.type.code === DELIVERY_DHAKA)!.id;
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
                    sku: "DRAFT-CAM-1",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: PRICE }],
                  },
                ],
              },
            ],
          },
        });
        variantId = result[0]!.variants[0]!.id;
        const inventory = container.resolve(Modules.INVENTORY);
        inventoryItemId = (await inventory.listInventoryItems({ sku: "DRAFT-CAM-1" }))[0]!.id;
        await inventory.createInventoryLevels([
          {
            inventory_item_id: inventoryItemId,
            location_id: seeded.locationIds[0]!,
            stocked_quantity: 5,
          },
        ]);
      });

      it("sales staff take a phone order: draft → items and delivery → address → order", async () => {
        const sales = await staffUser(container, "sales_showroom");
        const { post, get } = as(sales);
        const customer = await container.resolve(Modules.CUSTOMER).createCustomers({
          email: "phone.buyer@example.test",
          first_name: "Karim",
          phone: "01811111111",
        });

        // 1. The draft, for an existing customer.
        const created = await post("/admin/draft-orders", {
          region_id: seeded.regionId,
          sales_channel_id: seeded.salesChannelId,
          customer_id: customer.id,
          metadata: { channel: "phone" },
        });
        expect(created.status).toBe(200);
        const id = created.data.draft_order.id as string;
        expect(created.data.draft_order).toMatchObject({ status: "draft" });

        // 2. Items and delivery, in one draft edit.
        const edit = `/admin/draft-orders/${id}/edit`;
        expect((await post(edit)).status).toBe(200);
        const added = await post(`${edit}/items`, {
          items: [{ variant_id: variantId, quantity: 2 }],
        });
        expect(added.status).toBe(200);
        const shipping = await post(`${edit}/shipping-methods`, {
          shipping_option_id: deliveryOptionId,
        });
        expect(shipping.status).toBe(200);
        expect((await post(`${edit}/confirm`)).status).toBe(200);

        // 3. Where it goes.
        const addressed = await post(`/admin/draft-orders/${id}`, { shipping_address: address });
        expect(addressed.status).toBe(200);

        // How the customer pays (issue 1934).
        const chosen = await post(`/admin/draft-orders/${id}/payment-method`, {
          payment_method: "cod",
        });
        expect(chosen.status).toBe(200);

        // A draft holds no stock, and is not in the order list yet.
        expect(await level()).toEqual({ stocked: 5, reserved: 0 });
        expect((await get(`/admin/orders?id=${id}`)).data.orders).toEqual([]);

        // 4. Into an order.
        const converted = await post(`/admin/draft-orders/${id}/convert-to-order`);
        expect(converted.status).toBe(200);
        const order = (
          await get(
            `/admin/orders/${id}?fields=id,status,is_draft_order,email,customer_id,sales_channel_id,` +
              `metadata,item_total,shipping_total,total,*items,*shipping_address,*shipping_methods`,
          )
        ).data.order;
        const delivery = client!.seed.delivery.insideDhaka;
        expect(order).toMatchObject({
          status: "pending",
          is_draft_order: false,
          customer_id: customer.id,
          email: "phone.buyer@example.test",
          sales_channel_id: seeded.salesChannelId,
          metadata: { channel: "phone" },
          shipping_address: { phone: "01811111111", city: "Dhaka" },
        });
        expect(order.items).toHaveLength(1);
        expect(order.items[0]).toMatchObject({ variant_id: variantId, quantity: 2 });
        expect(Number(order.items[0].unit_price)).toBe(PRICE);
        expect(order.shipping_methods).toHaveLength(1);
        expect(Number(order.item_total)).toBe(2 * PRICE);
        expect(Number(order.shipping_total)).toBe(delivery);
        expect(Number(order.total)).toBe(2 * PRICE + delivery);

        // The two units are now reserved for this order, at the shop's location.
        expect(await level()).toEqual({ stocked: 5, reserved: 2 });
        const reservations = await container
          .resolve(Modules.INVENTORY)
          .listReservationItems({ inventory_item_id: inventoryItemId });
        expect(reservations).toHaveLength(1);
        expect(reservations[0]).toMatchObject({
          line_item_id: order.items[0].id,
          location_id: seeded.locationIds[0],
        });
        expect(Number(reservations[0]!.quantity)).toBe(2);

        // The order comes with one open payment for its total, as a shop order (issue 1934; more in
        // draft-order-payment.spec.ts).
        const collections = (await get(`/admin/orders/${id}?fields=id,*payment_collections`)).data
          .order.payment_collections;
        expect(collections).toHaveLength(1);
        expect(collections[0]).toMatchObject({
          status: "authorized",
          amount: 2 * PRICE + delivery,
          captured_amount: 0,
        });
        // Not an order the checkout left unfinished (issue 1976).
        const later = new Date(Date.now() + 60 * 60_000);
        expect(await isUnfinished(container, id, later)).toBe(false);

        // Audit: one entry per write, by whom, field names only.
        for (const action of [
          "draft-orders.create",
          "draft-orders.edit",
          "draft-orders.items",
          "draft-orders.shipping-methods",
          "draft-orders.confirm",
          "draft-orders.update",
          "draft-orders.payment-method",
          "draft-orders.convert-to-order",
        ]) {
          expect(await auditEntry(action)).toMatchObject({
            entity_type: "draft-orders",
            entity_id: action === "draft-orders.create" ? null : id,
            actor_user_id: sales.user.id,
            actor_role: "sales_showroom",
          });
        }
        expect((await auditEntry("draft-orders.update")).after).toEqual({
          fields: expect.arrayContaining(["shipping_address.phone"]),
        });
        const all = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({});
        expect(JSON.stringify(all)).not.toMatch(/Karim|01811111111|House 9|phone\.buyer/);
      });

      it("a draft cannot bring what only the server writes about an order (issue 2169)", async () => {
        const { post, get } = as(await staffUser(container, "owner"));
        const mark = { at: "2026-12-01T00:00:00.000Z", by: "user_made_up" };
        const forged = {
          stock_short: [{ title: "Showroom camera", short: 1 }],
          stock_short_solved: mark,
          use_reserved_pieces: mark,
          staff_notes: [],
        };
        const created = await post("/admin/draft-orders", {
          region_id: seeded.regionId,
          sales_channel_id: seeded.salesChannelId,
          email: "phone.buyer@example.test",
          metadata: { channel: "phone", ...forged },
        });
        expect(created.status).toBe(200);
        const path = `/admin/draft-orders/${created.data.draft_order.id}`;
        const metadata = async () =>
          (await get(`${path}?fields=id,metadata`)).data.draft_order.metadata;
        expect(await metadata()).toEqual({ channel: "phone" });
        expect((await post(path, { metadata: { floor: "2", ...forged } })).status).toBe(200);
        expect(await metadata()).toEqual({ channel: "phone", floor: "2" });
      });

      it("staff cannot tag a line as a builder package; a real package line keeps its data (issue 609)", async () => {
        const { post, get } = as(await staffUser(container, "owner"));
        const pkg = (id: string) => ({ id, requested: [{ title: "Lock", quantity: 1 }] });
        const forged = (note: string) => ({ note, package: pkg("pkg_00000000000000ff") });
        const line = (note: string) => ({
          variant_id: variantId,
          quantity: 1,
          metadata: forged(note),
        });
        const created = await post("/admin/draft-orders", {
          region_id: seeded.regionId,
          sales_channel_id: seeded.salesChannelId,
          email: "phone.buyer@example.test",
          shipping_address: address,
          items: [line("created")],
        });
        expect(created.status).toBe(200);
        const id = created.data.draft_order.id as string;
        const items = async (path: string, key: string) =>
          ((await get(`${path}/${id}?fields=id,*items`)).data[key].items as Line[])
            .map((i) => ({ id: i.id, metadata: i.metadata }))
            .sort((x, y) => String(x.metadata?.note).localeCompare(String(y.metadata?.note)));
        type Line = { id: string; metadata: Record<string, unknown> | null };
        const [first] = await items("/admin/draft-orders", "draft_order");
        expect(first!.metadata).toEqual({ note: "created" });

        // As an order from the cart has it: on the line and on its order item, Medusa writes both.
        const real = pkg("pkg_0123456789abcdef");
        const metadata = { note: "created", package: real };
        const orders = container.resolve(Modules.ORDER);
        await orders.updateOrderLineItems(first!.id, { metadata });
        await orders.updateOrderItem({ item_id: first!.id }, { metadata });

        const edit = `/admin/draft-orders/${id}/edit`;
        expect((await post(edit)).status).toBe(200);
        expect((await post(`${edit}/items`, { items: [line("drafted")] })).status).toBe(200);
        const delivery = { shipping_option_id: deliveryOptionId };
        expect((await post(`${edit}/shipping-methods`, delivery)).status).toBe(200);
        const changed = { quantity: 2, metadata: forged("changed") };
        expect((await post(`${edit}/items/item/${first!.id}`, changed)).status).toBe(200);
        expect((await post(`${edit}/confirm`)).status).toBe(200);
        // Clearing the metadata keeps what the line has; the quantity still changes.
        const cleared = { quantity: 1, metadata: null };
        expect((await post(edit)).status).toBe(200);
        expect((await post(`${edit}/items/item/${first!.id}`, cleared)).status).toBe(200);
        expect((await post(`${edit}/confirm`)).status).toBe(200);
        expect((await items("/admin/draft-orders", "draft_order")).map((i) => i.metadata)).toEqual([
          { note: "changed", package: real },
          { note: "drafted" },
        ]);

        const how = { payment_method: "cod" };
        expect((await post(`/admin/draft-orders/${id}/payment-method`, how)).status).toBe(200);
        expect((await post(`/admin/draft-orders/${id}/convert-to-order`)).status).toBe(200);
        expect((await post("/admin/order-edits", { order_id: id })).status).toBe(200);
        const orderEdit = `/admin/order-edits/${id}`;
        expect((await post(`${orderEdit}/items`, { items: [line("edited")] })).status).toBe(200);
        const again = { quantity: 1, metadata: forged("changed again") };
        expect((await post(`${orderEdit}/items/item/${first!.id}`, again)).status).toBe(200);
        expect((await post(`${orderEdit}/confirm`)).status).toBe(200);
        expect((await post("/admin/order-edits", { order_id: id })).status).toBe(200);
        const nulled = { quantity: 2, metadata: null };
        expect((await post(`${orderEdit}/items/item/${first!.id}`, nulled)).status).toBe(200);
        expect((await post(`${orderEdit}/confirm`)).status).toBe(200);
        expect((await items("/admin/orders", "order")).map((i) => i.metadata)).toEqual([
          { note: "changed again", package: real },
          { note: "drafted" },
          { note: "edited" },
        ]);
      });

      it("a product on two lines counts once for all its lines; backorder and untracked stay free (issue 1796)", async () => {
        const staff = await staffUser(container, "sales_showroom");
        const { post, get } = as(staff);
        const draftOf = async (items: object[]) => {
          const created = await post("/admin/draft-orders", {
            region_id: seeded.regionId,
            sales_channel_id: seeded.salesChannelId,
            email: "walkin@example.test",
          });
          const id = created.data.draft_order.id as string;
          const edit = `/admin/draft-orders/${id}/edit`;
          await post(edit);
          // Each line alone fits in the 5 there are, so core takes them. Since Medusa 2.25 core
          // checks the lines of one request together, so each line comes on its own.
          for (const item of items)
            expect((await post(`${edit}/items`, { items: [item] })).status).toBe(200);
          const delivery = { shipping_option_id: deliveryOptionId };
          expect((await post(`${edit}/shipping-methods`, delivery)).status).toBe(200);
          expect((await post(`${edit}/confirm`)).status).toBe(200);
          const cod = { payment_method: "cod" };
          expect((await post(`/admin/draft-orders/${id}/payment-method`, cod)).status).toBe(200);
          return id;
        };
        const convert = (id: string) => post(`/admin/draft-orders/${id}/convert-to-order`);
        const three = { variant_id: variantId, quantity: 3 };

        const id = await draftOf([three, three]);
        const res = await convert(id);
        expect(res.status).toBe(400);
        expect(res.data.message).toMatch(
          /^Not enough stock\. Showroom camera: 1 short\. .* \/ যথেষ্ট স্টক নেই। Showroom camera: 1টি কম। /,
        );
        // Shown in the language of the staff member's admin.
        const shown = async (cookie: string) =>
          (
            await api.post(
              `/admin/draft-orders/${id}/convert-to-order`,
              {},
              { headers: { ...staff.headers, cookie }, validateStatus: () => true },
            )
          ).data.message;
        expect(await shown("a=1; lng=bn")).toMatch(/^যথেষ্ট স্টক নেই। [^/]*$/);
        expect(await shown("lng=en")).toMatch(/^Not enough stock\. [^/]*$/);
        expect((await get(`/admin/draft-orders/${id}?fields=id,status`)).data.draft_order).toEqual(
          expect.objectContaining({ status: "draft" }),
        );
        expect(await level()).toEqual({ stocked: 5, reserved: 0 });

        // Two staff at the same moment, 3 of the 5 each: the second is checked after the first.
        const both = [];
        for (let i = 0; i < 2; i++) {
          both.push(
            await draftOf([
              { ...three, quantity: 2 },
              { ...three, quantity: 1 },
            ]),
          );
        }
        const statuses = (await Promise.all(both.map(convert))).map((r) => r.status);
        expect(statuses.sort()).toEqual([200, 400]);
        expect(await level()).toEqual({ stocked: 5, reserved: 3 });
        await container.resolve(Modules.INVENTORY).updateInventoryLevels([
          {
            inventory_item_id: inventoryItemId,
            location_id: seeded.locationIds[0]!,
            stocked_quantity: 8,
          },
        ]);

        // A line staff let through on backorder does not count.
        const onBackorder = await draftOf([three, { ...three, allow_backorder: true }]);
        expect((await convert(onBackorder)).status).toBe(200);

        // Nor does a product whose stock is not tracked.
        await container
          .resolve(Modules.PRODUCT)
          .updateProductVariants(variantId, { manage_inventory: false });
        expect((await convert(id)).status).toBe(200);
      });

      it("a draft becomes an order with no open edit: an empty one is ended, a real one is refused (issue 2087)", async () => {
        const { post, get } = as(await staffUser(container, "sales_showroom"));
        const created = await post("/admin/draft-orders", {
          region_id: seeded.regionId,
          sales_channel_id: seeded.salesChannelId,
          email: "phone.buyer@example.test",
          shipping_address: address,
          metadata: { payment_method: "cod" },
        });
        const id = created.data.draft_order.id as string;
        const edit = `/admin/draft-orders/${id}/edit`;
        const convert = () => post(`/admin/draft-orders/${id}/convert-to-order`);
        const open = async () =>
          (await get(`/admin/orders/${id}/preview`)).data.order.order_change ?? null;

        expect((await post(edit)).status).toBe(200);
        const line = { items: [{ variant_id: variantId, quantity: 1 }] };
        expect((await post(`${edit}/items`, line)).status).toBe(200);
        const delivery = { shipping_option_id: deliveryOptionId };
        expect((await post(`${edit}/shipping-methods`, delivery)).status).toBe(200);
        const refused = await convert();
        expect([refused.status, refused.data.code]).toEqual([409, "order_change_open"]);
        expect(refused.data.message).toMatch(
          /^One step on this order is not finished yet: order edit\./,
        );
        expect(await open()).toMatchObject({ change_type: "edit" });
        expect((await post(`${edit}/confirm`)).status).toBe(200);

        expect((await post(edit)).status).toBe(200); // the second, empty one
        expect((await convert()).status).toBe(200);
        expect(await open()).toBeNull();
        expect(await auditEntry("order.empty_change_ended")).toMatchObject({
          entity_id: id,
          actor_role: "sales_showroom",
        });
      });

      it("a coupon or the delivery taken off while the draft is converted is never lost (issue 2087)", async () => {
        const { post, get } = as(await staffUser(container, "owner"));
        const code = "DRAFT10";
        const promotion = await post("/admin/promotions", {
          code,
          type: "standard",
          status: "active",
          application_method: {
            type: "percentage",
            target_type: "items",
            allocation: "across",
            value: 10,
            currency_code: "bdt",
          },
        });
        expect(promotion.status).toBe(200);
        for (const [what, removeFirst] of [
          ["coupon", true],
          ["coupon", false],
          ["delivery", true],
          ["delivery", false],
        ] as const) {
          const created = await post("/admin/draft-orders", {
            region_id: seeded.regionId,
            sales_channel_id: seeded.salesChannelId,
            email: "phone.buyer@example.test",
            shipping_address: address,
            metadata: { payment_method: "cod" },
          });
          const id = created.data.draft_order.id as string;
          const edit = `/admin/draft-orders/${id}/edit`;
          for (const [path, body] of [
            [edit, {}],
            [`${edit}/items`, { items: [{ variant_id: variantId, quantity: 1 }] }],
            [`${edit}/shipping-methods`, { shipping_option_id: deliveryOptionId }],
            [`${edit}/promotions`, { promo_codes: [code] }],
            [`${edit}/confirm`, {}],
            [edit, {}], // begun again, nothing in it yet
          ] as const) {
            expect([path, (await post(path, body)).status]).toEqual([path, 200]);
          }
          const read = async () =>
            (
              await get(
                `/admin/orders/${id}?fields=id,is_draft_order,*promotions,*shipping_methods`,
              )
            ).data.order;
          const method = (await read()).shipping_methods[0].id as string;
          const owner = (await staffUser(container, "owner")).headers;
          const remove = () =>
            api.delete(
              what === "coupon"
                ? `${edit}/promotions`
                : `${edit}/shipping-methods/method/${method}`,
              {
                headers: owner,
                validateStatus: () => true,
                ...(what === "coupon" && { data: { promo_codes: [code] } }),
              },
            );
          const convert = () => post(`/admin/draft-orders/${id}/convert-to-order`);
          const [removed, converted] = removeFirst
            ? await Promise.all([remove(), convert()])
            : (await Promise.all([convert(), remove()])).reverse();
          const now = await read();
          const change = (await get(`/admin/orders/${id}/preview`)).data.order.order_change ?? null;
          if (removed!.status === 200) {
            // The change holds the removal, so the draft waits for staff.
            expect([what, converted!.status, now.is_draft_order]).toEqual([what, 409, true]);
            expect(change).toMatchObject({ change_type: "edit" });
          } else {
            // The draft was first: the coupon and the delivery are still on the order.
            expect([what, removed!.data.code]).toEqual([what, "order_change_closed"]);
            expect([what, converted!.status, now.is_draft_order]).toEqual([what, 200, false]);
            expect(change).toBeNull();
            expect(now.promotions.map((p: { code: string }) => p.code)).toEqual([code]);
            expect(now.shipping_methods).toHaveLength(1);
          }
        }
      });

      it("the email is kept in small letters, typed or from the customer's record (issue 2050)", async () => {
        const sales = as(await staffUser(container, "sales_showroom"));
        const customers = container.resolve(Modules.CUSTOMER);
        const customer = await customers.createCustomers({ email: "Phone.Buyer@Example.test" });
        const draft = async (body: object) => {
          const res = await sales.post("/admin/draft-orders", {
            region_id: seeded.regionId,
            sales_channel_id: seeded.salesChannelId,
            ...body,
          });
          expect(res.status).toBe(200);
          return res.data.draft_order.id as string;
        };
        const emailOf = async (id: string) =>
          (await container.resolve(Modules.ORDER).retrieveOrder(id)).email;

        expect(await emailOf(await draft({ customer_id: customer.id }))).toBe(
          "phone.buyer@example.test",
        );
        const typed = await draft({ email: "Typed@Example.test" });
        expect(await emailOf(typed)).toBe("typed@example.test");
        const changed = await sales.post(`/admin/draft-orders/${typed}`, {
          email: " Changed@Example.test ",
        });
        expect(changed.status).toBe(200);
        expect(await emailOf(typed)).toBe("changed@example.test");
      });

      it("a role without orders.create cannot create, fill or convert a draft; nothing changes", async () => {
        const sales = await staffUser(container, "sales_showroom");
        const id = (
          await as(sales).post("/admin/draft-orders", {
            region_id: seeded.regionId,
            email: "walkin@example.test",
          })
        ).data.draft_order.id as string;
        await auditEntry("draft-orders.create");
        const before = await audited();

        const warehouse = await staffUser(container, "warehouse_stock");
        const { post, get } = as(warehouse);
        const edit = `/admin/draft-orders/${id}/edit`;
        const refused = {
          create: await post("/admin/draft-orders", { region_id: seeded.regionId }),
          "start an edit": await post(edit),
          "add items": await post(`${edit}/items`, {
            items: [{ variant_id: variantId, quantity: 1 }],
          }),
          "add delivery": await post(`${edit}/shipping-methods`, {
            shipping_option_id: deliveryOptionId,
          }),
          "set the address": await post(`/admin/draft-orders/${id}`, { shipping_address: address }),
          "choose the payment": await post(`/admin/draft-orders/${id}/payment-method`, {
            payment_method: "cod",
          }),
          convert: await post(`/admin/draft-orders/${id}/convert-to-order`),
        };
        for (const [name, res] of Object.entries(refused)) {
          expect([name, res.status]).toEqual([name, 403]);
          expect(res.data.required).toContain("orders.create");
        }
        // Warehouse staff may still read it (orders.view).
        const draft = (await get(`/admin/draft-orders/${id}?fields=id,status,*items`)).data
          .draft_order;
        expect(draft).toMatchObject({ status: "draft", items: [] });
        expect(await audited()).toEqual(before);
        expect(await level()).toEqual({ stocked: 5, reserved: 0 });

        // Setting a price by hand needs prices.edit as well (sales staff have none).
        const priced = await as(sales).post("/admin/draft-orders", {
          region_id: seeded.regionId,
          email: "walkin@example.test",
          items: [{ variant_id: variantId, quantity: 1, unit_price: 1 }],
        });
        expect(priced.status).toBe(403);
        expect(priced.data.required).toContain("prices.edit");
      });
    });
  },
});
