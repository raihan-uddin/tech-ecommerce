import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createOrderCreditLinesWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { buildOrderEmailData } from "../../src/lib/email/order-emails";
import { buildInvoices, type InvoiceData } from "../../src/lib/invoice/data";
import { invoiceTotals } from "../../src/lib/invoice/pdf";
import { exchangeMoneyOf, exchangeViews, orderExchanges } from "../../src/lib/order-exchange";
import { orderReturnStates } from "../../src/lib/order-return";
import type { QueueRow } from "../../src/lib/order-queue";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 348: Medusa's native return, receive, refund and exchange flows, driven through the admin
// API as the admin screens do, on a delivered cash-on-delivery order. Proves: a return carries a
// seeded reason; receiving puts the stock back at the location chosen on the return (not the one
// it shipped from); the refund is recorded with no gateway call (the COD provider has none); an
// exchange takes the old item back and reserves the new one. Every write needs `refunds.create`
// (Owner only for now) and is audited with field names only. Test data only.

const PRICE = 5000;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("native returns, refund and exchange (issue 348)", () => {
      let container: MedusaContainer;
      let shippedFrom: string;
      let returnsTo: string;
      let variantId: string;
      let inventoryItemId: string;
      let deliveryOptionId: string;
      let publishableKey: string;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      let orderManager: Awaited<ReturnType<typeof staffUser>>;

      const as = (staff: { headers: object }) => ({
        post: (path: string, body: object = {}) =>
          api.post(path, body, { headers: staff.headers, validateStatus: () => true }),
        get: (path: string) =>
          api.get(path, { headers: staff.headers, validateStatus: () => true }),
      });

      const stock = async () => {
        const levels = await container
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ inventory_item_id: inventoryItemId });
        const at = (location: string) => {
          const l = levels.find((x) => x.location_id === location)!;
          return { stocked: Number(l.stocked_quantity), reserved: Number(l.reserved_quantity) };
        };
        return { shippedFrom: at(shippedFrom), returnsTo: at(returnsTo) };
      };

      const actions = async () =>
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
        throw new Error(`no audit entry for ${action}; have ${(await actions()).join(", ")}`);
      };

      const reasonId = async (value: string) =>
        (await container.resolve(Modules.ORDER).listReturnReasons({ value }))[0]!.id;

      /** The invoice's totals lines above the total, added up. */
      const sumOfLines = (invoice: InvoiceData) =>
        invoiceTotals(invoice, "en")
          .slice(0, -1)
          .reduce((sum, [, amount]) => sum + amount, 0);

      /** A delivered, paid (cash collected) order for `quantity` units, shipped from the first location. */
      const deliveredOrder = async (quantity: number) => {
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          variantId,
          quantity,
        });
        const { post, get } = as(owner);
        const read = async () =>
          (
            await get(
              `/admin/orders/${order.id}?fields=id,*items,*fulfillments,*payment_collections.payments`,
            )
          ).data.order;
        const placed = await read();
        const items = placed.items.map((i: { id: string; quantity: number }) => ({
          id: i.id,
          quantity: Number(i.quantity),
        }));
        const fulfilled = await post(`/admin/orders/${order.id}/fulfillments`, {
          items,
          location_id: shippedFrom,
        });
        expect(fulfilled.status).toBe(200);
        const fulfillmentId = (await read()).fulfillments[0].id;
        const base = `/admin/orders/${order.id}/fulfillments/${fulfillmentId}`;
        const shipped = await post(`${base}/shipments`, {
          items,
          labels: [{ tracking_number: "RET-10001", tracking_url: "", label_url: "" }],
        });
        expect(shipped.status).toBe(200);
        expect((await post(`${base}/mark-as-delivered`)).status).toBe(200);
        const paymentId = placed.payment_collections[0].payments[0].id as string;
        expect((await post(`/admin/payments/${paymentId}/capture`)).status).toBe(200);
        const lookup = async () =>
          (
            await api.post(
              "/store/orders/lookup",
              { display_id: order.display_id, phone: "01700000000" },
              {
                headers: { "x-publishable-api-key": publishableKey },
                validateStatus: () => true,
              },
            )
          ).data.order;
        return { id: order.id as string, lookup, itemId: items[0].id as string, paymentId };
      };

      beforeEach(async () => {
        container = getContainer();
        await seedRoles(container);
        owner = await staffUser(container, "owner");
        orderManager = await staffUser(container, "order_manager");

        // Seeds the store (locations, shipping, return reasons).
        const { seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        shippedFrom = seeded.locationIds[0]!;
        publishableKey = seeded.publishableKey;
        returnsTo = (
          await container
            .resolve(Modules.STOCK_LOCATION)
            .createStockLocations({ name: "Returns desk" })
        ).id;

        const fulfillment = container.resolve(Modules.FULFILLMENT);
        const [profile] = await fulfillment.listShippingProfiles({ type: "default" });
        deliveryOptionId = (
          await fulfillment.listShippingOptions({}, { relations: ["type"] })
        ).find((o) => o.type.code === DELIVERY_DHAKA)!.id;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Camera with counted stock",
                status: ProductStatus.PUBLISHED,
                shipping_profile_id: profile!.id,
                sales_channels: [{ id: seeded.salesChannelId }],
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    sku: "RET-CAM-1",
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
        inventoryItemId = (await inventory.listInventoryItems({ sku: "RET-CAM-1" }))[0]!.id;
        await inventory.createInventoryLevels([
          { inventory_item_id: inventoryItemId, location_id: shippedFrom, stocked_quantity: 5 },
          { inventory_item_id: inventoryItemId, location_id: returnsTo, stocked_quantity: 0 },
        ]);
      });

      it("invoice and email after a part return: the lines as ordered, and what came back (issue 2047)", async () => {
        const { post } = as(owner);
        const promotion = await post("/admin/promotions", {
          code: "RETURN-TEST",
          type: "standard",
          status: "active",
          is_automatic: true,
          application_method: {
            type: "fixed",
            target_type: "order",
            allocation: "across",
            value: 900,
            currency_code: "bdt",
          },
        });
        expect(promotion.status).toBe(200);
        const order = await deliveredOrder(3);
        await container
          .resolve(Modules.ORDER)
          .updateOrders(order.id, { email: "returns@example.test" });
        const papers = async () => ({
          invoice: (await buildInvoices(container, [order.id], "en"))[0]!,
          email: (await buildOrderEmailData(container, order.id))!.order,
        });

        const before = await papers();
        expect(before.invoice).toMatchObject({ subtotal: 15000, discount: 900, returned: 0 });
        expect(before.email).toMatchObject({
          subtotal: 15000,
          discounts: [{ code: null, amount: 900 }],
          returned: 0,
        });

        // One unit goes back in stock, one is received broken and does not.
        const returned = await post("/admin/returns", {
          order_id: order.id,
          location_id: returnsTo,
        });
        const base = `/admin/returns/${returned.data.return.id as string}`;
        const units = (quantity: number) => ({ items: [{ id: order.itemId, quantity }] });
        for (const [path, body] of [
          ["request-items", units(2)],
          ["request", {}],
          ["receive", {}],
          ["receive-items", units(1)],
          ["dismiss-items", units(1)],
          ["receive/confirm", {}],
        ] as const) {
          expect([path, (await post(`${base}/${path}`, body)).status]).toEqual([path, 200]);
        }

        const { invoice, email } = await papers();
        for (const paper of [invoice, email]) {
          expect(paper).toMatchObject({
            subtotal: 15000,
            discounts: [{ code: null, amount: 900 }],
            returned: 9400,
          });
          expect(paper.items).toHaveLength(1);
          expect(paper.items[0]).toMatchObject({
            quantity: 3,
            total: 15000,
            returned: 2,
            remaining: 1,
          });
        }
        expect(invoice.total).toBe(4700 + invoice.shipping); // one unit of 5000, less its 300
        expect(sumOfLines(invoice)).toBe(invoice.total);
        expect(email.total).toBe(invoice.total);

        // Staff give the delivery charge back too: Medusa takes the part that no item explains
        // off the total as a credit line, and both papers show it.
        const refund = await post(`/admin/payments/${order.paymentId}/refund`, {
          amount: 9400 + invoice.shipping,
        });
        expect(refund.status).toBe(200);
        const after = await papers();
        for (const paper of [after.invoice, after.email]) {
          expect(paper).toMatchObject({ returned: 9400, adjustment: -invoice.shipping });
          expect(paper.total).toBe(4700);
        }
        expect(sumOfLines(after.invoice)).toBe(4700);
      });

      it("a percentage discount and a part return with paisa: the lines as shown add up (issue 2046)", async () => {
        const { post } = as(owner);
        const promotion = await post("/admin/promotions", {
          code: "PERCENT-TEST",
          type: "standard",
          status: "active",
          is_automatic: true,
          application_method: {
            type: "percentage",
            target_type: "items",
            allocation: "across",
            value: 0.33,
            currency_code: "bdt",
          },
        });
        expect(promotion.status).toBe(200);
        // 0.33% of ৳15,000 is ৳49.50: ৳50 off three units, ৳16.67 each.
        const order = await deliveredOrder(3);
        const returned = await post("/admin/returns", {
          order_id: order.id,
          location_id: returnsTo,
        });
        const base = `/admin/returns/${returned.data.return.id as string}`;
        const one = { items: [{ id: order.itemId, quantity: 1 }] };
        for (const [path, body] of [
          ["request-items", one],
          ["request", {}],
          ["receive", {}],
          ["receive-items", one],
          ["receive/confirm", {}],
        ] as const) {
          expect([path, (await post(`${base}/${path}`, body)).status]).toEqual([path, 200]);
        }
        const [invoice] = await buildInvoices(container, [order.id], "en");
        expect(invoice!.returned).toBeCloseTo(5000 - 50 / 3, 6);
        const shown = invoiceTotals(invoice!, "en").map(([, amount]) => Math.round(amount));
        const total = shown.pop();
        expect(shown.reduce((sum, amount) => sum + amount, 0)).toBe(total);
      });

      it("money given back without a return, or added to the total, has its own line (issue 2047)", async () => {
        const { post } = as(owner);
        const invoiceNow = async (id: string) => (await buildInvoices(container, [id], "en"))[0]!;

        const order = await deliveredOrder(1);
        const { total } = await invoiceNow(order.id);
        const refund = await post(`/admin/payments/${order.paymentId}/refund`, { amount: 500 });
        expect(refund.status).toBe(200);
        const less = await invoiceNow(order.id);
        expect(less).toMatchObject({ returned: 0, adjustment: -500, total: total - 500 });
        expect(sumOfLines(less)).toBe(less.total);

        // One of two is back and the shop keeps ৳1,000 of it: a negative credit line.
        const other = await deliveredOrder(2);
        const returned = await post("/admin/returns", {
          order_id: other.id,
          location_id: returnsTo,
        });
        const base = `/admin/returns/${returned.data.return.id as string}`;
        const one = { items: [{ id: other.itemId, quantity: 1 }] };
        for (const [path, body] of [
          ["request-items", one],
          ["request", {}],
          ["receive", {}],
          ["receive-items", one],
          ["receive/confirm", {}],
        ] as const) {
          expect([path, (await post(`${base}/${path}`, body)).status]).toEqual([path, 200]);
        }
        const before = await invoiceNow(other.id);
        await createOrderCreditLinesWorkflow(container).run({
          input: {
            id: other.id,
            credit_lines: [{ amount: -1000, reference: "test", reference_id: "test" }],
          },
        });
        const more = await invoiceNow(other.id);
        expect(more).toMatchObject({ adjustment: 1000, total: before.total + 1000 });
        expect(sumOfLines(more)).toBe(more.total);
      });

      it("return with a reason → received at the chosen location → refund recorded; audited", async () => {
        const order = await deliveredOrder(2);
        expect(await stock()).toEqual({
          shippedFrom: { stocked: 3, reserved: 0 },
          returnsTo: { stocked: 0, reserved: 0 },
        });
        const { post, get } = as(owner);
        const reason = await reasonId("dead_on_arrival");

        // 1. Request the return of one unit, to the returns desk, with a reason.
        const created = await post("/admin/returns", {
          order_id: order.id,
          location_id: returnsTo,
        });
        expect(created.status).toBe(200);
        const returnId = created.data.return.id as string;
        const requested = await post(`/admin/returns/${returnId}/request-items`, {
          items: [{ id: order.itemId, quantity: 1, reason_id: reason }],
        });
        expect(requested.status).toBe(200);
        expect((await post(`/admin/returns/${returnId}/request`)).status).toBe(200);

        const afterRequest = (
          await get(`/admin/returns/${returnId}?fields=status,location_id,*items,*items.reason`)
        ).data.return;
        expect(afterRequest).toMatchObject({ status: "requested", location_id: returnsTo });
        expect(afterRequest.items).toHaveLength(1);
        expect(afterRequest.items[0]).toMatchObject({
          item_id: order.itemId,
          quantity: 1,
          reason: { value: "dead_on_arrival" },
        });
        // Nothing is back in stock until the parcel is received.
        expect((await stock()).returnsTo.stocked).toBe(0);

        // 2. Receive it: the unit goes back at the return's location, not where it shipped from.
        expect((await post(`/admin/returns/${returnId}/receive`)).status).toBe(200);
        const received = await post(`/admin/returns/${returnId}/receive-items`, {
          items: [{ id: order.itemId, quantity: 1 }],
        });
        expect(received.status).toBe(200);
        expect((await post(`/admin/returns/${returnId}/receive/confirm`)).status).toBe(200);
        expect(
          (await get(`/admin/returns/${returnId}?fields=status,received_at`)).data.return,
        ).toMatchObject({ status: "received", received_at: expect.any(String) });
        expect(await stock()).toEqual({
          shippedFrom: { stocked: 3, reserved: 0 },
          returnsTo: { stocked: 1, reserved: 0 },
        });

        // 3. The order now owes the customer one unit's price; record the refund.
        expect(
          (await orderReturnStates(container, { id: order.id, customer_id: null }))[0]!.state,
        ).toBe("received");
        const owed = (await get(`/admin/orders/${order.id}?fields=id,*summary`)).data.order;
        expect(Number(owed.summary.pending_difference)).toBe(-PRICE);
        const refund = await post(`/admin/payments/${order.paymentId}/refund`, {
          amount: PRICE,
          note: "Dead on arrival",
        });
        expect(refund.status).toBe(200);
        expect(
          refund.data.payment.refunds.map((r: { amount: number }) => Number(r.amount)),
        ).toEqual([PRICE]);
        const settled = (await get(`/admin/orders/${order.id}?fields=id,payment_status,*summary`))
          .data.order;
        expect(settled.payment_status).toBe("partially_refunded");
        expect(Number(settled.summary.pending_difference)).toBe(0);
        expect(Number(settled.summary.refunded_total)).toBe(PRICE);
        // The customer reads that a refund is recorded, without another click (issue 2098).
        expect(await orderReturnStates(container, { id: order.id, customer_id: null })).toEqual([
          { state: "refund_noted", begun_at: expect.any(String) },
        ]);

        // Audit: one entry per write, who did it, field names only (no note text, no amounts).
        for (const action of [
          "returns.create",
          "returns.request-items",
          "returns.request",
          "returns.receive",
          "returns.receive-items",
          "returns.confirm",
        ]) {
          expect(await auditEntry(action)).toMatchObject({
            entity_type: "returns",
            entity_id: action === "returns.create" ? null : returnId,
            actor_user_id: owner.user.id,
            actor_role: "owner",
          });
        }
        expect((await auditEntry("returns.request-items")).after).toEqual({
          fields: ["items"],
        });
        const refundEntry = await auditEntry("payment.refund");
        expect(refundEntry).toMatchObject({
          entity_id: order.paymentId,
          actor_user_id: owner.user.id,
        });
        expect(JSON.stringify(refundEntry)).not.toContain("Dead on arrival");
      });

      it("exchange: the old unit comes back to the chosen location and the new one is reserved", async () => {
        const order = await deliveredOrder(1);
        const { post, get } = as(owner);
        const reason = await reasonId("wrong_item");

        const created = await post("/admin/exchanges", { order_id: order.id });
        expect(created.status).toBe(200);
        const exchangeId = created.data.exchange.id as string;
        const inbound = await post(`/admin/exchanges/${exchangeId}/inbound/items`, {
          location_id: returnsTo,
          items: [{ id: order.itemId, quantity: 1, reason_id: reason }],
        });
        expect(inbound.status).toBe(200);
        const outbound = await post(`/admin/exchanges/${exchangeId}/outbound/items`, {
          items: [{ variant_id: variantId, quantity: 1 }],
        });
        expect(outbound.status).toBe(200);
        // The order queue marks the order once a parcel has to leave (issue 2090): not yet,
        // the exchange is still being drafted.
        const queueRow = async () =>
          ((await get("/admin/order-queue")).data.orders as QueueRow[]).find(
            (o) => o.id === order.id,
          )!;
        expect(await queueRow()).toMatchObject({ to_send: false, to_pack: [] });
        // The replacement is reserved only when the exchange has an outbound delivery method.
        const delivery = await post(`/admin/exchanges/${exchangeId}/outbound/shipping-method`, {
          shipping_option_id: deliveryOptionId,
          custom_amount: 0,
        });
        expect(delivery.status).toBe(200);
        // Not accepted yet: nothing for the customer (issue 2098).
        expect((await order.lookup()).exchanges).toEqual([]);
        const confirmed = await post(`/admin/exchanges/${exchangeId}/request`);
        expect(confirmed.status).toBe(200);
        // The guest reads quantities only; signed in and on the invoice the products are named.
        const waiting = {
          type: "exchange",
          begun_at: expect.any(String),
          replacement: [{ quantity: 1 }],
          to_return: [{ quantity: 1, received: 0 }],
          parcels: [],
          waiting: 1,
          pickup: false,
          pickup_ready: false,
        };
        const looked = await order.lookup();
        expect(looked).toMatchObject({ status: "delivered", exchanges: [waiting] });
        expect(looked).not.toHaveProperty("money");
        const title = "Camera with counted stock";
        const [accepted] = await orderExchanges(container, [order.id]);
        expect(accepted!.shipping_methods).toEqual([
          { id: expect.any(String), shipping_option_id: deliveryOptionId },
        ]);
        const [named] = await exchangeViews(container, { metadata: null }, [accepted!], true);
        expect(named).toMatchObject({
          replacement: [{ title, quantity: 1 }],
          to_return: [{ item_id: order.itemId, title, quantity: 1 }],
        });
        const marks = async () =>
          (await buildInvoices(container, [order.id], "en"))[0]!.items.map((i) => [
            i.replacement,
            i.to_return,
            i.returned,
          ]);
        expect(await marks()).toEqual([
          [false, 1, 0],
          [true, 0, 0],
        ]);
        // The old unit is in the total until it is back, but is not owed: the lines add up.
        const money = async () => {
          const [invoice] = await buildInvoices(container, [order.id], "en");
          const { to_return, paid, due } = invoice!.money!;
          expect(invoice!.total - to_return - paid).toBe(due);
          expect((await exchangeMoneyOf(container, [accepted!])).get(order.id)).toEqual(
            invoice!.money,
          );
          return { to_return, due };
        };
        expect(await money()).toEqual({ to_return: PRICE, due: 0 });

        // Confirmed: the old product is on its way back and the new one waits for its parcel.
        expect(await queueRow()).toMatchObject({
          status: "returns",
          to_send: true,
          to_pack: [{ quantity: 1 }],
        });
        expect((await queueRow()).to_pack[0]!.id).not.toBe(order.itemId);

        // Same product, same price: nothing to pay or refund. The replacement is reserved.
        const exchange = (
          await get(`/admin/exchanges/${exchangeId}?fields=id,return_id,difference_due`)
        ).data.exchange;
        expect(Number(exchange.difference_due ?? 0)).toBe(0);
        const returnId = exchange.return_id as string;
        expect(
          (await get(`/admin/returns/${returnId}?fields=status,location_id,exchange_id`)).data
            .return,
        ).toMatchObject({ status: "requested", location_id: returnsTo, exchange_id: exchangeId });
        expect(await stock()).toEqual({
          shippedFrom: { stocked: 4, reserved: 1 },
          returnsTo: { stocked: 0, reserved: 0 },
        });

        // Receive the old unit, then ship the replacement.
        expect((await post(`/admin/returns/${returnId}/receive`)).status).toBe(200);
        expect(
          (
            await post(`/admin/returns/${returnId}/receive-items`, {
              items: [{ id: order.itemId, quantity: 1 }],
            })
          ).status,
        ).toBe(200);
        expect((await post(`/admin/returns/${returnId}/receive/confirm`)).status).toBe(200);
        const after = (
          await get(`/admin/orders/${order.id}?fields=id,*items,*items.detail,*summary`)
        ).data.order;
        const replacement = after.items.find((i: { id: string }) => i.id !== order.itemId);
        // The old product is back: out of Returns, the new one is still to send.
        expect(await queueRow()).toMatchObject({
          status: "delivered",
          to_send: true,
          to_pack: [{ id: replacement.id, quantity: 1 }],
        });
        const sent = await post(`/admin/orders/${order.id}/fulfillments`, {
          items: [{ id: replacement.id, quantity: 1 }],
          location_id: shippedFrom,
        });
        expect(sent.status).toBe(200);
        // Packed on a delivered order: it still has to be sent, and its label can be printed.
        expect(await queueRow()).toMatchObject({
          status: "delivered",
          to_send: true,
          to_pack: [],
          parcel_waiting: true,
        });
        expect(await stock()).toEqual({
          shippedFrom: { stocked: 3, reserved: 0 },
          returnsTo: { stocked: 1, reserved: 0 },
        });
        expect(Number(after.summary.pending_difference)).toBe(0);
        expect(await marks()).toEqual([
          [false, 0, 1],
          [true, 0, 0],
        ]);
        expect(await money()).toEqual({ to_return: 0, due: 0 });

        // The replacement's own parcel; the order's timeline keeps its first delivery (issue 2098).
        const { fulfillments } = (
          await get(`/admin/orders/${order.id}?fields=id,*fulfillments,*fulfillments.items`)
        ).data.order;
        const parcel = fulfillments.find((f: { items: { line_item_id: string }[] }) =>
          f.items.some((i) => i.line_item_id === replacement.id),
        );
        // Its label only: the customer has the first parcel already (issue 2090).
        expect((await get(`/admin/parcel-labels?order_ids=${order.id}`)).status).toBe(200);
        expect((await auditEntry("parcel_label.print")).after).toMatchObject({
          fulfillment_ids: [parcel.id],
        });
        const shipped = await post(
          `/admin/orders/${order.id}/fulfillments/${parcel.id}/shipments`,
          {
            items: [{ id: replacement.id, quantity: 1 }],
            labels: [{ tracking_number: "RET-20002", tracking_url: "", label_url: "" }],
          },
        );
        expect(shipped.status).toBe(200);
        // It left the shop: no work any more.
        expect(await queueRow()).toMatchObject({ to_send: false, parcel_waiting: true });
        const now = await order.lookup();
        expect(now.delivered_at).toBe(looked.delivered_at);
        expect(now.shipments).toHaveLength(1);
        expect(now.exchanges).toMatchObject([
          {
            to_return: [{ quantity: 1, received: 1 }],
            parcels: [{ tracking_number: "RET-20002", delivered_at: null }],
            waiting: 0,
          },
        ]);

        for (const action of ["exchanges.create", "exchanges.items", "exchanges.request"]) {
          expect(await auditEntry(action)).toMatchObject({
            entity_type: "exchanges",
            actor_user_id: owner.user.id,
          });
        }
      });

      it("a role without refunds.create cannot start, receive or refund; nothing changes", async () => {
        const order = await deliveredOrder(1);
        const returnId = (
          await as(owner).post("/admin/returns", { order_id: order.id, location_id: returnsTo })
        ).data.return.id as string;
        await auditEntry("returns.create");
        const before = await actions();

        const { post, get } = as(orderManager);
        const refused = {
          "create a return": await post("/admin/returns", {
            order_id: order.id,
            location_id: returnsTo,
          }),
          "add items": await post(`/admin/returns/${returnId}/request-items`, {
            items: [{ id: order.itemId, quantity: 1 }],
          }),
          "confirm the request": await post(`/admin/returns/${returnId}/request`),
          "start receiving": await post(`/admin/returns/${returnId}/receive`),
          "confirm the receive": await post(`/admin/returns/${returnId}/receive/confirm`),
          "start an exchange": await post("/admin/exchanges", { order_id: order.id }),
          refund: await post(`/admin/payments/${order.paymentId}/refund`, { amount: PRICE }),
        };
        for (const [name, res] of Object.entries(refused)) {
          expect([name, res.status]).toEqual([name, 403]);
          expect(res.data.required).toContain("refunds.create");
        }
        // An order manager still sees the return (orders.view).
        expect((await get(`/admin/returns/${returnId}`)).status).toBe(200);

        expect(await actions()).toEqual(before);
        expect((await stock()).returnsTo.stocked).toBe(0);
        const payment = (await as(owner).get(`/admin/payments/${order.paymentId}?fields=*refunds`))
          .data.payment;
        expect(payment.refunds).toEqual([]);
      });
    });
  },
});
