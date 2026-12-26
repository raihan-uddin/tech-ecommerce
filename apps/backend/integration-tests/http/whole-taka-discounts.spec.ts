import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow, refreshCartItemsWorkflow } from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 2046: a discount is a whole number of taka. Medusa's promotion module works it out; our
// patch (patches/@medusajs__promotion@…) rounds it there, so every total is whole too. Without
// the patch these tests fail; after a Medusa upgrade it has to be made again.
const [client] = loadAllClients();
const ok = { validateStatus: () => true };

type Method = { type?: "percentage" | "fixed"; value: number } & Record<string, unknown>;
type Line = {
  id: string;
  subtotal: number;
  original_total: number;
  quantity: number;
  is_discountable: boolean;
};
type Action = { action: string; amount?: unknown; item_id?: string; shipping_method_id?: string };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("discounts in whole taka (issue 2046)", () => {
      let container: MedusaContainer;

      beforeEach(() => {
        container = getContainer();
      });

      /** A live coupon; `more` is e.g. its campaign. */
      const promotion = (code: string, method: Method, more: object = {}) =>
        container.resolve(Modules.PROMOTION).createPromotions({
          code,
          type: "standard",
          status: "active",
          is_automatic: false,
          application_method: {
            type: "percentage",
            target_type: "order",
            allocation: "across",
            currency_code: "bdt",
            ...method,
          },
          ...more,
        } as never);
      const line = (id: string, subtotal: number, more: Partial<Line> = {}): Line => ({
        id,
        subtotal,
        original_total: subtotal,
        quantity: 1,
        is_discountable: true,
        ...more,
      });
      /** What the module takes off per line or delivery: [id, amount], by id. */
      const compute = async (codes: string[], context: object, options: object = {}) => {
        const actions = (await container
          .resolve(Modules.PROMOTION)
          .computeActions(
            codes,
            { currency_code: "bdt", ...context } as never,
            options as never,
          )) as unknown as Action[];
        return actions
          .filter((a) => a.amount !== undefined)
          .map((a) => [a.item_id ?? a.shipping_method_id, Number(a.amount)] as [string, number])
          .sort(([a], [b]) => a.localeCompare(b));
      };
      const sum = (amounts: [string, number][]) => amounts.reduce((n, [, amount]) => n + amount, 0);

      it("a percentage goes up to the next taka, once per promotion", async () => {
        await promotion("P12", { value: 12.5 });
        expect(await compute(["P12"], { items: [line("a", 500)] })).toEqual([["a", 63]]);
        // 187.50 over three equal lines: 188, the odd taka by line id.
        const three = [line("a", 500), line("b", 500), line("c", 500)];
        const first = await compute(["P12"], { items: three });
        expect(first).toEqual([
          ["a", 63],
          ["b", 63],
          ["c", 62],
        ]);
        // In another order the same, so a refresh of the cart changes nothing.
        expect(await compute(["P12"], { items: [...three].reverse() })).toEqual(first);
        // Whole already: nothing is added.
        expect(await compute(["P12"], { items: [line("a", 800)] })).toEqual([["a", 100]]);
      });

      it("a fixed amount stays exactly that amount over any number of lines", async () => {
        await promotion("F500", { type: "fixed", value: 500 });
        await promotion("F100", { type: "fixed", value: 100 });
        const lines = (count: number, amount: number) =>
          Array.from({ length: count }, (_, i) => line(`l${i}`, amount + i));
        for (const [code, items, off] of [
          ["F500", lines(3, 999), 500],
          ["F100", lines(7, 333), 100],
          ["F100", lines(11, 1777), 100],
        ] as const) {
          const amounts = await compute([code], { items });
          expect(sum(amounts)).toBe(off);
          expect(amounts.every(([, amount]) => Number.isInteger(amount))).toBe(true);
        }
      });

      it("several promotions: whole amounts, and never more than the line costs", async () => {
        await promotion("P40", { value: 40 });
        await promotion("P35", { value: 35 });
        await promotion("P33", { value: 33 });
        const codes = ["P40", "P35", "P33"];
        const items = [line("a", 1), line("b", 2), line("c", 3), line("d", 999)];
        const amounts = await compute(codes, { items });
        expect(amounts.every(([, amount]) => Number.isInteger(amount))).toBe(true);
        for (const { id, subtotal } of items) {
          expect(sum(amounts.filter(([l]) => l === id))).toBeLessThanOrEqual(subtotal);
        }
        await promotion("ALL", { value: 100 });
        expect(sum(await compute([...codes, "ALL"], { items }))).toBe(1005);
      });

      it("a delivery discount too", async () => {
        await promotion("SHIP12", { value: 12.5, target_type: "shipping_methods" });
        const shipping_methods = [{ id: "sm", subtotal: 60, original_total: 60 }];
        expect(await compute(["SHIP12"], { items: [line("a", 500)], shipping_methods })).toEqual([
          ["sm", 8],
        ]);
      });

      it("a spending budget is not passed by rounding up, and the order still registers", async () => {
        const campaign = (limit: number) => ({
          campaign: {
            name: `Budget ${limit}`,
            campaign_identifier: `budget-${limit}`,
            budget: { type: "spend", currency_code: "bdt", limit },
          },
        });
        await promotion("TIGHT", { value: 12.5 }, campaign(62.6));
        await promotion("ROOM", { value: 12.5 }, campaign(63));
        const items = [line("a", 500)];
        expect(await compute(["TIGHT"], { items })).toEqual([["a", 62]]);
        expect(await compute(["ROOM"], { items })).toEqual([["a", 63]]);
        const service = container.resolve(Modules.PROMOTION);
        await service.registerUsage([{ code: "TIGHT", amount: 62 }], {
          customer_id: null,
          customer_email: null,
        });
        const [tight] = await service.listPromotions(
          { code: "TIGHT" },
          { relations: ["campaign.budget"] },
        );
        expect(Number(tight!.campaign!.budget!.used)).toBe(62);
        // Nothing is left for a second one.
        expect(await compute(["TIGHT"], { items })).toEqual([]);
      });

      it("VAT on the line, or paisa in the price: Medusa's own amounts", async () => {
        await promotion("P12", { value: 12.5 });
        await promotion("ALL", { value: 100 });
        const vat = line("a", 500, { original_total: 575 });
        expect(await compute(["P12"], { items: [vat] })).toEqual([["a", 62.5]]);
        expect(await compute(["ALL"], { items: [line("a", 499.5)] })).toEqual([["a", 499.5]]);
      });

      it("less than a taka left on a line: a second promotion does not take a whole one", async () => {
        await promotion("P99", { value: 99.5 });
        await promotion("ONCE25", {
          value: 25,
          target_type: "items",
          allocation: "once",
          max_quantity: 1,
        });
        const items = [
          line("a", 56, { quantity: 4 }), // 4 x 14
          line("b", 127.5, { quantity: 3 }), // 3 x 42.50: Medusa's own amounts, 55.72 off a
        ];
        const amounts = await compute(["P99", "ONCE25"], { items });
        expect(amounts).toContainEqual(["a", 55.72]);
        for (const { id, subtotal } of items) {
          expect(sum(amounts.filter(([l]) => l === id))).toBeLessThanOrEqual(subtotal);
        }
      });

      it("a cart, its order and the cash to collect are whole; an edit of an older order keeps its paisa", async () => {
        resetRateLimits();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        const store = { "x-publishable-api-key": seeded.publishableKey };
        const { headers } = await staffUser(container, "owner");
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: ["Camera", "Cable"].map((title) => ({
              title,
              status: ProductStatus.PUBLISHED,
              options: [{ title: "Default", values: ["Default"] }],
              sales_channels: [{ id: seeded.salesChannelId }],
              variants: [
                {
                  title: "Default",
                  options: { Default: "Default" },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: 500 }],
                },
              ],
            })),
          },
        });
        const [camera, cable] = result.map((p) => p.variants[0]!.id);
        await promotion("P12", { value: 12.5 });

        const created = await api.post(
          "/store/carts",
          {
            region_id: seeded.regionId,
            email: "shopper@example.test",
            shipping_address: {
              first_name: "Test",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items: [{ variant_id: camera, quantity: 1 }],
          },
          { headers: store },
        );
        const cartId = created.data.cart.id as string;
        const coupon = await api.post(
          `/store/carts/${cartId}/coupon`,
          { code: "P12" },
          { headers: store, ...ok },
        );
        expect(coupon.status).toBe(200);
        const read = async () =>
          (await api.get(`/store/carts/${cartId}`, { headers: store })).data.cart;
        for (let i = 0; i < 2; i++) {
          expect(await read()).toMatchObject({ item_total: 437, discount_total: 63 });
          await refreshCartItemsWorkflow(container).run({
            input: { cart_id: cartId, force_refresh: true },
          });
        }

        const options = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        await api.post(
          `/store/carts/${cartId}/shipping-methods`,
          { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
          { headers: store },
        );
        const { data: paying } = await api.post(
          "/store/payment-collections",
          { cart_id: cartId },
          { headers: store },
        );
        const session = await api.post(
          `/store/payment-collections/${paying.payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          { headers: store },
        );
        const { order } = (
          await api.post(`/store/carts/${cartId}/complete`, {}, { headers: store })
        ).data;
        expect(order).toMatchObject({ item_total: 437, total: 437 + order.shipping_total });
        expect(session.data.payment_collection.amount).toBe(order.total);

        // As if it was placed before this change: ৳62.50 off. An edit that carries the promotion
        // over works the discount out again and must not change that line.
        const orders = container.resolve(Modules.ORDER);
        const [item] = (await orders.retrieveOrder(order.id, { relations: ["items.adjustments"] }))
          .items!;
        await orders.upsertOrderLineItemAdjustments([
          { id: item!.adjustments![0]!.id, amount: 62.5 },
        ] as never);
        const admin = (path: string, body: object = {}) =>
          api.post(`/admin/${path}`, body, { headers, ...ok });
        const edit = await admin("order-edits", { order_id: order.id });
        expect(edit.status).toBe(200);
        const carry = await admin(`order-changes/${edit.data.order_change.id}`, {
          carry_over_promotions: true,
        });
        expect(carry.status).toBe(200);
        const added = await admin(`order-edits/${order.id}/items`, {
          items: [{ variant_id: cable, quantity: 1 }],
        });
        expect(added.status).toBe(200);
        expect((await admin(`order-edits/${order.id}/confirm`)).status).toBe(200);
        const { data } = await api.get(
          `/admin/orders/${order.id}?fields=id,item_total,*items,*items.adjustments`,
          { headers },
        );
        const off = (id: string) =>
          data.order.items
            .find((i: { id: string }) => i.id === id)
            .adjustments.map((a: { amount: number }) => Number(a.amount));
        expect(off(item!.id)).toEqual([62.5]);
        // The added line has its discount, so the promotion was worked out again.
        const [other] = data.order.items.filter((i: { id: string }) => i.id !== item!.id);
        expect(off(other.id)).toEqual([62.5]);
      });
    });
  },
});
