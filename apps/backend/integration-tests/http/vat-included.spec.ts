import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { orderAmounts } from "../../src/lib/settings/schemas";
import { formatPrice } from "../../src/lib/email/format";
import { orderEdit } from "../../src/lib/email/order-edit";
import { buildOrderEmailData } from "../../src/lib/email/order-emails";
import { renderEmail } from "../../src/lib/email/templates";
import { buildInvoices } from "../../src/lib/invoice/data";
import { invoiceTotals } from "../../src/lib/invoice/pdf";
import { exchangeMoneyOf, orderExchanges } from "../../src/lib/order-exchange";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 2122: with a VAT rate, every paper and page shows the amounts the customer
// pays, with the VAT inside the total, and without a rate nothing changes. Test data only.

const [client] = loadAllClients();
const VAT_PCT = 7.5;
/** The VAT inside `amount`. */
const inside = (amount: number) => (amount * VAT_PCT) / (100 + VAT_PCT);

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("VAT included (issue 2122)", () => {
      let container: MedusaContainer;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      let seeded: Awaited<ReturnType<typeof seedStore>>;
      let store: object;
      let camera: string;
      let cable: string;

      const post = async (path: string, body: object, headers: object = store) => {
        const res = await api.post(path, body, { headers, validateStatus: () => true });
        return { status: res.status, data: res.data };
      };
      const good = async (path: string, body: object = {}, headers: object = store) => {
        const res = await post(path, body, headers);
        expect([path, res.status, res.data.message]).toEqual([path, 200, undefined]);
        return res.data;
      };
      const saveTax = (vat_rate_pct: number, prices_include_tax = true) =>
        post("/admin/settings/tax", { value: { vat_rate_pct, prices_include_tax } }, owner.headers);
      const cartNow = async (id: string) =>
        (
          await api.get(
            `/store/carts/${id}?fields=+items.tax_lines.rate,+item_discount_total,*payment_collection,*payment_collection.payment_sessions`,
            { headers: store },
          )
        ).data.cart;

      const product = async (amount: number) =>
        (
          await createProductsWorkflow(container).run({
            input: {
              products: [
                {
                  title: `VAT test ${amount}`,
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
          })
        ).result[0]!.variants[0]!.id;

      const coupon = (code: string, value: number) => ({
        code,
        type: "standard" as const,
        status: "active" as const,
        application_method: {
          type: "fixed" as const,
          target_type: "order" as const,
          allocation: "across" as const,
          value,
          currency_code: "bdt",
        },
      });

      const cartOf = async (quantity = 1) =>
        (
          await good("/store/carts", {
            region_id: seeded.regionId,
            email: "shopper@example.test",
            shipping_address: {
              first_name: "Test",
              last_name: "Shopper",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items: [{ variant_id: camera, quantity }],
          })
        ).cart.id as string;
      const withCoupon = async (cartId: string, code: string) =>
        good(`/store/carts/${cartId}/coupon`, { code });
      const deliveryOption = async () =>
        (
          await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] })
        ).find((o) => o.type.code === DELIVERY_DHAKA)!.id;
      const deliver = async (cartId: string) => {
        await good(`/store/carts/${cartId}/shipping-methods`, {
          option_id: await deliveryOption(),
        });
      };
      const pay = async (cartId: string) => {
        const { payment_collection } = await good("/store/payment-collections", {
          cart_id: cartId,
        });
        await good(`/store/payment-collections/${payment_collection.id}/payment-sessions`, {
          provider_id: COD_PROVIDER,
        });
      };
      const complete = async (cartId: string) => {
        const done = await good(`/store/carts/${cartId}/complete`);
        expect(done.type).toBe("order");
        return { id: done.order.id as string, token: done.order_token as string };
      };
      const order = async (code?: string, quantity = 1) => {
        const cart = await cartOf(quantity);
        if (code) await withCoupon(cart, code);
        await deliver(cart);
        await pay(cart);
        return complete(cart);
      };

      /** What the invoice, the email and the storefront's order pages show for one order. */
      const papers = async ({ id, token }: { id: string; token: string }) => {
        const [invoice] = await buildInvoices(container, [id], "en");
        const email = (await buildOrderEmailData(container, id))!.order;
        // ORDER_FIELDS of apps/storefront/src/lib/order.ts.
        const { data } = await api.get(
          `/store/orders/${id}?fields=%2Bcustomer_id,*payment_collections.payments,%2Bitem_discount_total,%2Bpromotions.id,%2Bpromotions.code,%2Bpromotions.is_automatic`,
          { headers: { ...store, "x-order-token": token } },
        );
        const page = orderAmounts(data.order);
        const lines = invoiceTotals(invoice!, "en");
        const at = lines.findIndex(([label]) => label === "Total");
        const sum = lines.slice(0, at).reduce((s, [, amount]) => s + amount, 0);
        expect(sum).toBeCloseTo(invoice!.total, 6);
        const same = (o: {
          items: { total?: number; ordered?: number }[];
          subtotal: number;
          discounts?: { code: string | null; amount: number }[];
          returned?: number;
          adjustment?: number;
          total: number;
          vat?: { rate_pct: number; amount: number }[];
        }) => ({
          items: o.items.map((i) => i.ordered ?? i.total),
          subtotal: o.subtotal,
          discounts: o.discounts,
          returned: o.returned,
          adjustment: o.adjustment,
          total: o.total,
          vat: o.vat!.map((v) => [v.rate_pct, Math.round(v.amount * 100)]),
        });
        expect(same(email)).toEqual(same(invoice!));
        expect(same(page)).toEqual(same(invoice!));
        expect([email.shipping_total, page.delivery]).toEqual([
          invoice!.shipping,
          invoice!.shipping,
        ]);
        const { data: admin } = await api.get(
          `/admin/orders/${id}?fields=id,total,tax_total,*items,*items.tax_lines,*summary`,
          { headers: owner.headers },
        );
        const vat = invoice!.vat.reduce((s, v) => s + v.amount, 0);
        expect(vat).toBeCloseTo(admin.order.tax_total, 6);
        return { invoice: invoice!, lines, admin: admin.order };
      };

      beforeEach(async () => {
        container = getContainer();
        await seedRoles(container);
        seeded = await seedStore(container, client!);
        await seedSettings(container, client!);
        owner = await staffUser(container, "owner");
        store = { "x-publishable-api-key": seeded.publishableKey };
        camera = await product(5000);
        cable = await product(300);
        await container
          .resolve(Modules.PROMOTION)
          .createPromotions([{ ...coupon("FIVEHUNDRED", 500), is_tax_inclusive: true }]);
      });

      it("an order already placed keeps its papers when a rate is saved or changed", async () => {
        const without = await order("FIVEHUNDRED");
        const before = await papers(without);
        expect(before.lines).toEqual([
          ["Subtotal", 5000, false],
          ["Coupon (FIVEHUNDRED)", -500, false],
          ["Delivery charge", before.invoice.shipping, false],
          ["Total", 4500 + before.invoice.shipping, true],
        ]);
        expect((await saveTax(VAT_PCT)).status).toBe(200);
        expect((await papers(without)).lines).toEqual(before.lines);

        const withVat = await order();
        const { lines } = await papers(withVat);
        for (const rate of [15, 0]) {
          expect((await saveTax(rate)).status).toBe(200);
          expect((await papers(withVat)).lines).toEqual(lines);
        }
      });

      it("with a rate: invoice, email and order pages agree, and the VAT is inside the total", async () => {
        expect((await saveTax(VAT_PCT)).status).toBe(200);
        const plain = await papers(await order());
        const delivery = plain.invoice.shipping;
        expect(plain.lines).toEqual([
          ["Subtotal", 5000, false],
          ["Delivery charge", delivery, false],
          ["Total", 5000 + delivery, true],
          ["VAT (7.5%, included in prices)", expect.closeTo(inside(5000 + delivery), 6), false],
        ]);
        expect(plain.invoice.items[0]).toMatchObject({ unit_price: 5000, total: 5000 });

        // ৳500 off is ৳500 off what the customer pays.
        const couponed = await papers(await order("FIVEHUNDRED", 3));
        expect(couponed.invoice).toMatchObject({
          subtotal: 15000,
          discount: 500,
          total: 14500 + delivery,
        });
        expect(couponed.invoice.vat[0]!.amount).toBeCloseTo(inside(14500 + delivery), 6);

        const free = await post(
          "/admin/settings/delivery",
          { value: { free_over: 5000 } },
          owner.headers,
        );
        expect(free.status).toBe(200);
        const noDelivery = await papers(await order(undefined, 2));
        expect(noDelivery.invoice).toMatchObject({ subtotal: 10000, shipping: 0, total: 10000 });
        expect(noDelivery.invoice.vat[0]!.amount).toBeCloseTo(inside(10000), 6);
      });

      it("a coupon kept with its VAT and an automatic percentage kept without: each its own amount (issue 2045)", async () => {
        expect((await saveTax(VAT_PCT)).status).toBe(200);
        const automatic = coupon("AUTO10", 10);
        await container.resolve(Modules.PROMOTION).createPromotions([
          {
            ...automatic,
            is_automatic: true,
            application_method: { ...automatic.application_method, type: "percentage" },
          },
        ]);
        const { lines } = await papers(await order("FIVEHUNDRED"));
        // ৳500, then 10% of the ৳4,500 that is left.
        expect(lines.slice(0, 3)).toEqual([
          ["Subtotal", 5000, false],
          ["Discount", -450, false],
          ["Coupon (FIVEHUNDRED)", -500, false],
        ]);
      });

      it("two rates on one order: one line each, and the lines still add up", async () => {
        expect((await saveTax(VAT_PCT)).status).toBe(200);
        const cart = await cartOf();
        expect((await saveTax(15)).status).toBe(200);
        await good(`/store/carts/${cart}/line-items`, { variant_id: cable, quantity: 1 });
        await deliver(cart);
        await pay(cart);
        const { invoice } = await papers(await complete(cart));
        expect(invoice.total).toBe(5300 + invoice.shipping);
        expect(invoice.vat.map((v) => v.rate_pct)).toEqual([15, 7.5]);
        expect(invoice.vat[1]!.amount).toBeCloseTo(inside(5000), 6);
      });

      it("a cart that is open when a rate is saved keeps its total and its payment", async () => {
        const cart = await cartOf();
        await withCoupon(cart, "FIVEHUNDRED");
        await deliver(cart);
        await pay(cart);
        const money = async () => {
          const c = await cartNow(cart);
          return {
            total: c.total,
            asked: c.payment_collection.amount,
            sessions: c.payment_collection.payment_sessions.map(
              (s: { id: string; amount: number }) => [s.id, s.amount],
            ),
          };
        };
        const before = await money();
        expect(before.sessions).toHaveLength(1);
        expect((await saveTax(VAT_PCT)).status).toBe(200);
        expect(await money()).toEqual(before);
        await good(`/store/carts/${cart}`, { email: "other@example.test" }); // a refresh
        expect(await money()).toEqual(before);
        expect((await papers(await complete(cart))).invoice.total).toBe(before.total);
      });

      it("staff amounts keep the VAT in: after an edit, and for a return", async () => {
        expect((await saveTax(VAT_PCT)).status).toBe(200);
        const placed = await order("FIVEHUNDRED", 2);
        const admin = (path: string, body: object = {}) => good(path, body, owner.headers);
        const first = await papers(placed);
        const open = async () => Number((await papers(placed)).admin.summary.pending_difference);
        expect(await open()).toBe(first.invoice.total);

        await admin("/admin/order-edits", { order_id: placed.id });
        await admin(`/admin/order-edits/${placed.id}/items`, {
          items: [{ variant_id: cable, quantity: 1 }],
        });
        await admin(`/admin/order-edits/${placed.id}/confirm`);
        const edited = await papers(placed);
        expect(edited.invoice.total).toBe(first.invoice.total + 300);
        expect(await open()).toBe(edited.invoice.total);

        // The "Order changed" email (issue 2089): the same total, all of it still to pay.
        const { version } = (
          await api.get(`/admin/orders/${placed.id}?fields=version`, { headers: owner.headers })
        ).data.order;
        const edit = await orderEdit(container, placed.id, version);
        expect(edit).toMatchObject({ total_changed: true, to_pay: edited.invoice.total });
        const { text } = renderEmail("order-edited", {
          ...(await buildOrderEmailData(container, placed.id))!,
          edit,
        });
        expect(text).toContain(`New total: ${formatPrice(edited.invoice.total)}`);
        expect(text).toContain(`Still to pay: ${formatPrice(edited.invoice.total)}`);

        const item = edited.admin.items.find((i: { quantity: number }) => i.quantity === 2);
        await admin(`/admin/orders/${placed.id}/fulfillments`, {
          items: [{ id: item.id, quantity: 2 }],
          location_id: seeded.locationIds[0],
        });
        const { return: back } = await admin("/admin/returns", {
          order_id: placed.id,
          location_id: seeded.locationIds[0],
        });
        const one = { items: [{ id: item.id, quantity: 1 }] };
        const base = `/admin/returns/${back.id}`;
        await admin(`${base}/request-items`, one);
        await admin(`${base}/request`);
        await admin(`${base}/receive`);
        await admin(`${base}/receive-items`, one);
        await admin(`${base}/receive/confirm`);
        const after = await papers(placed);
        expect(after.invoice).toMatchObject({ subtotal: 10300, discount: 500, returned: 4750 });
        expect(after.invoice.total).toBeCloseTo(edited.invoice.total - 4750, 6);
        expect(await open()).toBeCloseTo(after.invoice.total, 6);
      });

      it("a staff order: prices that staff type in have the VAT in them", async () => {
        expect((await saveTax(VAT_PCT)).status).toBe(200);
        const admin = (path: string, body: object = {}) => good(path, body, owner.headers);
        const installation = { title: "Installation", unit_price: 1000, quantity: 1 };
        const { draft_order } = await admin("/admin/draft-orders", {
          region_id: seeded.regionId,
          sales_channel_id: seeded.salesChannelId,
          email: "shopper@example.test",
          shipping_address: { first_name: "Test", address_1: "Road 1", country_code: "bd" },
          shipping_methods: [
            { shipping_option_id: await deliveryOption(), name: "Delivery", amount: 0 },
          ],
          items: [installation, { variant_id: camera, unit_price: 4000, quantity: 1 }],
        });
        const edit = `/admin/draft-orders/${draft_order.id}/edit`;
        await admin(edit);
        await admin(`${edit}/items`, {
          items: [
            { ...installation, title: "Cable work", unit_price: 500 },
            { variant_id: camera, unit_price: 4500, quantity: 1 },
            { variant_id: cable, quantity: 1 },
          ],
        });
        await admin(`${edit}/confirm`);
        await admin(`/admin/draft-orders/${draft_order.id}/payment-method`, {
          payment_method: "cod",
        });
        await admin(`/admin/draft-orders/${draft_order.id}/convert-to-order`);

        const [invoice] = await buildInvoices(container, [draft_order.id], "en");
        expect(invoice).toMatchObject({ subtotal: 10300, total: 10300 });
        expect(invoice!.vat).toEqual([
          { rate_pct: VAT_PCT, amount: expect.closeTo(inside(10300), 2) },
        ]);
      });

      it("an exchange for the same product: nothing to pay or give back, the VAT is in both", async () => {
        expect((await saveTax(VAT_PCT)).status).toBe(200);
        const placed = await order();
        const admin = (path: string, body: object = {}) => good(path, body, owner.headers);
        const before = await papers(placed);
        const [item] = before.admin.items;
        const location_id = seeded.locationIds[0];
        await admin(`/admin/orders/${placed.id}/fulfillments`, {
          items: [{ id: item.id, quantity: 1 }],
          location_id,
        });
        const { exchange } = await admin("/admin/exchanges", { order_id: placed.id });
        const base = `/admin/exchanges/${exchange.id}`;
        await admin(`${base}/inbound/items`, {
          location_id,
          items: [{ id: item.id, quantity: 1 }],
        });
        await admin(`${base}/outbound/items`, { items: [{ variant_id: camera, quantity: 1 }] });
        await admin(`${base}/request`);
        const { data } = await api.get(`${base}?fields=return_id`, { headers: owner.headers });
        const back = `/admin/returns/${data.exchange.return_id}`;
        await admin(`${back}/receive`);
        await admin(`${back}/receive-items`, { items: [{ id: item.id, quantity: 1 }] });
        await admin(`${back}/receive/confirm`);
        const after = await papers(placed);
        expect(after.invoice).toMatchObject({ subtotal: 10000, returned: 5000 });
        expect(after.invoice.total).toBe(before.invoice.total);
        expect(Number(after.admin.summary.pending_difference)).toBe(before.invoice.total);
        expect(after.invoice.vat[0]!.amount).toBeCloseTo(before.invoice.vat[0]!.amount, 6);
      });

      // Issue 2098: "Items to return", "Paid" and "Still to pay" next to the VAT.
      it("an exchange for a dearer product: its amounts have the VAT in them", async () => {
        expect((await saveTax(VAT_PCT)).status).toBe(200);
        const dearer = await product(6000);
        const placed = await order("FIVEHUNDRED");
        const admin = (path: string, body: object = {}) => good(path, body, owner.headers);
        const before = await papers(placed);
        const { total, shipping } = before.invoice;
        expect(total).toBe(4500 + shipping);
        expect(before.invoice.money).toBeNull();
        const unit = { items: [{ id: before.admin.items[0].id, quantity: 1 }] };
        const location_id = seeded.locationIds[0];
        await admin(`/admin/orders/${placed.id}/advance`, { amount: 1000, open: total });
        await admin(`/admin/orders/${placed.id}/fulfillments`, { ...unit, location_id });

        const { exchange } = await admin("/admin/exchanges", { order_id: placed.id });
        const base = `/admin/exchanges/${exchange.id}`;
        await admin(`${base}/inbound/items`, { ...unit, location_id });
        await admin(`${base}/outbound/items`, { items: [{ variant_id: dearer, quantity: 1 }] });
        await admin(`${base}/request`);

        /** Page, email and invoice agree on the rest (`papers`); the money goes under the total. */
        const money = async () => {
          const { invoice, lines, admin: now } = await papers(placed);
          // What the customer's order page reads.
          const forPage = await exchangeMoneyOf(
            container,
            await orderExchanges(container, [placed.id]),
          );
          expect(forPage.get(placed.id)).toEqual(invoice.money);
          const after = lines.slice(lines.findIndex(([label]) => label === "Total"));
          return { invoice, after, owed: Number(now.summary.pending_difference) };
        };
        const vat = (amount: number) => [
          `VAT (${VAT_PCT}%, included in prices)`,
          expect.closeTo(inside(amount), 2),
          false,
        ];
        // Until the old product is back it is in the total and in its VAT, but not owed.
        const waiting = await money();
        expect(waiting.after).toEqual([
          ["Total", total + 6000, true],
          vat(total + 6000),
          ["Items to return", -4500, false],
          ["Paid", 1000, false],
          ["Still to pay", total + 500, true],
        ]);

        const { data } = await api.get(`${base}?fields=return_id`, { headers: owner.headers });
        const back = `/admin/returns/${data.exchange.return_id}`;
        await admin(`${back}/receive`);
        await admin(`${back}/receive-items`, unit);
        await admin(`${back}/receive/confirm`);
        const done = await money();
        expect(done.invoice).toMatchObject({ subtotal: 11000, discount: 500, returned: 4500 });
        expect(done.after).toEqual([
          ["Total", 6000 + shipping, true],
          vat(6000 + shipping),
          ["Paid", 1000, false],
          ["Still to pay", total + 500, true],
        ]);
        expect(done.owed).toBe(total + 500);
      });
    });
  },
});
