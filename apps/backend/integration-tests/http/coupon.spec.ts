import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { CreatePromotionDTO } from "@medusajs/framework/types";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { MIN_SPEND_ATTRIBUTE } from "../../src/lib/coupon";
import { buildOrderEmailData } from "../../src/lib/email/order-emails";
import { renderEmail } from "../../src/lib/email/templates";
import { buildInvoices } from "../../src/lib/invoice/data";
import { invoiceTotals } from "../../src/lib/invoice/pdf";
import { clearClaimedCache } from "../../src/lib/flash-deal";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { newCustomer } from "../helpers/customer";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const clients = loadAllClients();
const ok = { validateStatus: () => true };
const HOUR = 3_600_000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    // Coupons on a cart (issue 912): Medusa promotions with a code, through one store route.
    describe.each(clients.map((c) => [c.id, c] as const))("coupons: %s", (_id, client) => {
      const deliveryFee = (client.seed as { delivery: { insideDhaka: number } }).delivery
        .insideDhaka;
      let store: { "x-publishable-api-key": string };
      let regionId: string;
      let salesChannelId: string;
      let owner: Awaited<ReturnType<typeof staffUser>>;

      beforeEach(async () => {
        const container = getContainer();
        resetRateLimits();
        clearClaimedCache();
        const seeded = await seedStore(container, client);
        store = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        salesChannelId = seeded.salesChannelId;
        await seedRoles(container);
        await seedSettings(container, client);
        owner = await staffUser(container, "owner");
      });

      /** A published product with one variant priced `amount` taka. */
      const productAt = async (amount: number) => {
        const { result } = await createProductsWorkflow(getContainer()).run({
          input: {
            products: [
              {
                title: `Camera ${amount} ${Math.random()}`,
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: salesChannelId }],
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
        return { id: result[0]!.id, variantId: result[0]!.variants[0]!.id };
      };

      /** A cart with these lines and a Dhaka address; `extra` goes into the create body. */
      const cartWith = async (
        items: { variant_id: string; quantity: number }[],
        extra: object = {},
      ) => {
        const res = await api.post(
          "/store/carts",
          {
            region_id: regionId,
            email: "shopper@example.test",
            shipping_address: {
              first_name: "Test",
              last_name: "Shopper",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items,
            ...extra,
          },
          { headers: store, ...ok },
        );
        expect(res.status).toBe(200);
        return res.data.cart.id as string;
      };
      const cartOf = async (amount: number, quantity = 1) =>
        cartWith([{ variant_id: (await productAt(amount)).variantId, quantity }]);

      /** The cart as the storefront reads it (default fields). */
      const read = async (cartId: string) => {
        const { cart } = (await api.get(`/store/carts/${cartId}`, { headers: store })).data;
        return {
          itemTotal: cart.item_total as number,
          discount: cart.discount_total as number,
          shipping: cart.shipping_total as number,
          total: cart.total as number,
          codes: (cart.promotions as { code: string }[]).map((p) => p.code),
          items: cart.items as { id: string; unit_price: number; quantity: number }[],
        };
      };
      const apply = (cartId: string, code: unknown, headers: object = store) =>
        api.post(`/store/carts/${cartId}/coupon`, { code }, { headers, ...ok });
      const remove = (cartId: string) =>
        api.delete(`/store/carts/${cartId}/coupon`, { headers: store, ...ok });

      /** Staff create a code as Medusa admin → Promotions does: the core admin API. */
      const createCoupon = async (code: string, over: Record<string, unknown> = {}) => {
        const { application_method, ...rest } = over;
        const res = await api.post(
          "/admin/promotions",
          {
            code,
            type: "standard",
            status: "active",
            is_automatic: false,
            application_method: {
              type: "percentage",
              target_type: "order",
              allocation: "across",
              value: 10,
              currency_code: "bdt",
              ...(application_method as object),
            },
            ...rest,
          },
          { headers: owner.headers, ...ok },
        );
        expect([code, res.status, res.data.message]).toEqual([code, 200, undefined]);
        return res.data.promotion.id as string;
      };
      const minSpend = (amount: number) => ({
        rules: [{ attribute: MIN_SPEND_ATTRIBUTE, operator: "gte", values: [String(amount)] }],
      });
      const campaign = (starts: number, ends: number) => ({
        campaign: {
          name: `Campaign ${Math.random()}`,
          campaign_identifier: `c-${Math.random()}`,
          starts_at: iso(starts),
          ends_at: iso(ends),
        },
      });

      const chooseDelivery = async (cartId: string, headers: object = store) => {
        const options = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        const res = await api.post(
          `/store/carts/${cartId}/shipping-methods`,
          { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
          { headers },
        );
        return res.data.cart.shipping_total as number;
      };
      /** Pays cash on delivery and completes; the order. */
      const placeCod = async (cartId: string, headers: object = store) => {
        const {
          data: { payment_collection },
        } = await api.post("/store/payment-collections", { cart_id: cartId }, { headers });
        await api.post(
          `/store/payment-collections/${payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          { headers },
        );
        const res = await api.post(`/store/carts/${cartId}/complete`, {}, { headers, ...ok });
        expect([res.status, res.data.type]).toEqual([200, "order"]);
        return { ...res.data.order, order_token: res.data.order_token } as {
          id: string;
          order_token: string;
          total: number;
          discount_total: number;
          item_total: number;
          shipping_total: number;
        };
      };

      it("apply and remove: percent and fixed codes, typed in any case; the server computes the discount", async () => {
        await createCoupon("SAVE10");
        await createCoupon("FLAT500", { application_method: { type: "fixed", value: 500 } });
        const cartId = await cartOf(5000, 2);
        expect(await read(cartId)).toMatchObject({ total: 10000, discount: 0, codes: [] });

        // An amount in the request is not read: the body takes a code and nothing else.
        expect(
          (
            await api.post(
              `/store/carts/${cartId}/coupon`,
              { code: "SAVE10", amount: 9999 },
              { headers: store, ...ok },
            )
          ).status,
        ).toBe(400);
        expect((await read(cartId)).discount).toBe(0);

        const applied = await apply(cartId, " save10 ");
        expect(applied.status).toBe(200);
        expect(applied.data).toEqual({ coupon: { code: "SAVE10" } });
        expect(await read(cartId)).toMatchObject({
          itemTotal: 9000,
          discount: 1000,
          total: 9000,
          codes: ["SAVE10"],
        });
        // The same code again changes nothing; a second code is refused (one coupon per cart).
        expect((await apply(cartId, "SAVE10")).status).toBe(200);
        const second = await apply(cartId, "FLAT500");
        expect([second.status, second.data.code]).toEqual([400, "coupon_already_applied"]);
        expect(await read(cartId)).toMatchObject({ discount: 1000, codes: ["SAVE10"] });

        // The discount follows the cart: one unit fewer, 10 % of the new items.
        const [line] = (await read(cartId)).items;
        await api.post(
          `/store/carts/${cartId}/line-items/${line!.id}`,
          { quantity: 1 },
          { headers: store },
        );
        expect(await read(cartId)).toMatchObject({ discount: 500, total: 4500, codes: ["SAVE10"] });

        const removed = await remove(cartId);
        expect([removed.status, removed.data]).toEqual([200, { coupon: null }]);
        expect(await read(cartId)).toMatchObject({ discount: 0, total: 5000, codes: [] });
        expect((await remove(cartId)).status).toBe(200);

        expect((await apply(cartId, "FLAT500")).status).toBe(200);
        expect(await read(cartId)).toMatchObject({
          discount: 500,
          total: 4500,
          codes: ["FLAT500"],
        });

        // Delivery is charged in full on top, and the order keeps the discount.
        expect(await chooseDelivery(cartId)).toBe(deliveryFee);
        const order = await placeCod(cartId);
        expect(order).toMatchObject({
          discount_total: 500,
          shipping_total: deliveryFee,
          total: 4500 + deliveryFee,
        });
        // The storefront's order pages read it back with these fields (apps/storefront
        // src/lib/order.ts ORDER_FIELDS, issue 917): the code and what it took off the items.
        const placed = await api.get(
          `/store/orders/${order.id}?fields=${encodeURIComponent(
            "+customer_id,*payment_collections.payments,+item_discount_total,+promotions.code,+promotions.is_automatic",
          )}`,
          { headers: { ...store, "x-order-token": order.order_token }, ...ok },
        );
        expect([placed.status, placed.data.message]).toEqual([200, undefined]);
        expect(placed.data.order).toMatchObject({
          item_total: 4500,
          item_discount_total: 500,
          total: 4500 + deliveryFee,
          promotions: [{ code: "FLAT500", is_automatic: false }],
          payment_collections: [{ payments: expect.any(Array) }],
          // The line before the coupon, as the account order page shows it.
          items: [expect.objectContaining({ original_total: 5000 })],
        });
        // A completed cart takes no coupon.
        expect((await apply(cartId, "SAVE10")).status).toBe(404);
      });

      it("two codes sent at the same moment: exactly one ends up on the cart (security review M1)", async () => {
        await createCoupon("RACE10");
        await createCoupon("RACE500", { application_method: { type: "fixed", value: 500 } });
        for (let round = 0; round < 3; round++) {
          const cartId = await cartOf(5000);
          const answers = await Promise.all([apply(cartId, "RACE10"), apply(cartId, "RACE500")]);
          const statuses = answers.map((a) => a.status).sort();
          expect(statuses).toEqual([200, 400]);
          const refused = answers.find((a) => a.status === 400)!;
          expect(refused.data.code).toBe("coupon_already_applied");
          const { codes, discount } = await read(cartId);
          expect(codes).toHaveLength(1);
          // 10 % of 5,000 and a flat 500 are the same: one discount, never both.
          expect(discount).toBe(500);
        }
      });

      it("invalid: unknown, draft, switched off, not started and automatic codes all get the same answer", async () => {
        await createCoupon("DRAFT1", { status: "draft" });
        await createCoupon("OFF1", { status: "inactive" });
        await createCoupon("SOON1", campaign(HOUR, 2 * HOUR));
        await createCoupon("AUTO1", { is_automatic: true, ...minSpend(1_000_000) });
        const cartId = await cartOf(5000);
        const answers = [];
        for (const code of ["NOPE", "DRAFT1", "OFF1", "SOON1", "AUTO1"]) {
          const res = await apply(cartId, code);
          answers.push([res.status, res.data]);
        }
        expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
        expect(answers[0]).toEqual([
          400,
          { type: "invalid_data", code: "coupon_invalid", message: expect.any(String) },
        ]);
        expect(await read(cartId)).toMatchObject({ discount: 0, total: 5000, codes: [] });

        resetRateLimits();
        for (const body of [{}, { code: "" }, { code: 5 }, { code: "x".repeat(65) }]) {
          const res = await api.post(`/store/carts/${cartId}/coupon`, body, {
            headers: store,
            ...ok,
          });
          expect([body, res.status]).toEqual([body, 400]);
        }
        expect((await apply("cart_missing", "NOPE")).status).toBe(404);
        // No publishable key: the Store API refuses, as for every store route.
        expect((await apply(cartId, "NOPE", {})).status).toBe(400);
      });

      it("expired: a code whose campaign has ended says so, and a live campaign's code applies", async () => {
        await createCoupon("OLD10", campaign(-2 * HOUR, -HOUR));
        await createCoupon("NOW10", campaign(-HOUR, HOUR));
        const cartId = await cartOf(5000);
        const res = await apply(cartId, "old10");
        expect([res.status, res.data.code]).toEqual([400, "coupon_expired"]);
        expect(await read(cartId)).toMatchObject({ discount: 0, codes: [] });
        expect((await apply(cartId, "NOW10")).status).toBe(200);
        expect(await read(cartId)).toMatchObject({ discount: 500, codes: ["NOW10"] });
      });

      it("minimum order: refused under it with the amount, applied from it, and judged on the items before the discount", async () => {
        // As the admin "Minimum order" card saves it: Medusa's rules batch on the promotion.
        const id = await createCoupon("BIG10");
        const rules = async (body: object) => {
          const res = await api.post(`/admin/promotions/${id}/rules/batch`, body, {
            headers: owner.headers,
            ...ok,
          });
          expect(res.status).toBe(200);
          const got = await api.get(`/admin/promotions/${id}`, { headers: owner.headers });
          return got.data.promotion.rules as {
            id: string;
            attribute: string;
            operator: string;
            values: { value: string }[];
          }[];
        };
        const [first] = await rules({
          create: [{ attribute: MIN_SPEND_ATTRIBUTE, operator: "gte", values: ["20000"] }],
        });
        const changed = await rules({
          update: [{ id: first!.id, operator: "gte", values: ["10000"] }],
        });
        expect(changed).toEqual([
          expect.objectContaining({
            attribute: MIN_SPEND_ATTRIBUTE,
            operator: "gte",
            values: [expect.objectContaining({ value: "10000" })],
          }),
        ]);
        // Taken off and put back: a promotion with no minimum has no such rule.
        expect(await rules({ delete: [first!.id] })).toEqual([]);
        await rules({ create: minSpend(10000).rules });
        const camera = await productAt(5000);
        const cartId = await cartWith([{ variant_id: camera.variantId, quantity: 1 }]);
        const under = await apply(cartId, "BIG10");
        expect([under.status, under.data]).toEqual([
          400,
          {
            type: "invalid_data",
            code: "coupon_min_spend",
            message: expect.any(String),
            minimum: 10000,
          },
        ]);
        expect(await read(cartId)).toMatchObject({ discount: 0, codes: [] });

        const [line] = (await read(cartId)).items;
        const setQuantity = (quantity: number) =>
          api.post(
            `/store/carts/${cartId}/line-items/${line!.id}`,
            { quantity },
            { headers: store },
          );
        await setQuantity(2);
        // Not applied by itself once the cart reaches the minimum: the shopper applies it.
        expect(await read(cartId)).toMatchObject({ discount: 0, codes: [] });
        expect((await apply(cartId, "BIG10")).status).toBe(200);
        expect(await read(cartId)).toMatchObject({ discount: 1000, total: 9000 });

        // Exactly at the minimum the discounted items are under it. Later cart changes
        // (delivery, another refresh) must not take the coupon off again.
        expect(await chooseDelivery(cartId)).toBe(deliveryFee);
        await setQuantity(2);
        expect(await read(cartId)).toMatchObject({
          discount: 1000,
          total: 9000 + deliveryFee,
          codes: ["BIG10"],
        });

        // Under the minimum again: Medusa takes the coupon off, the cart is at full price.
        await setQuantity(1);
        expect(await read(cartId)).toMatchObject({
          discount: 0,
          total: 5000 + deliveryFee,
          codes: [],
        });
      });

      it("not for this cart: a code limited to other products, a used-up code and a delivery discount", async () => {
        const camera = await productAt(5000);
        const other = await productAt(700);
        await createCoupon("OTHER10", {
          application_method: {
            target_type: "items",
            allocation: "each",
            max_quantity: 10,
            target_rules: [{ attribute: "items.product.id", operator: "in", values: [other.id] }],
          },
        });
        await createCoupon("ONCE10", { limit: 1 });
        // As saved before the admin refused it (issue 2051).
        await getContainer()
          .resolve(Modules.PROMOTION)
          .createPromotions({
            code: "SHIPFREE",
            type: "standard",
            status: "active",
            application_method: {
              type: "percentage",
              target_type: "shipping_methods",
              allocation: "across",
              value: 100,
              currency_code: "bdt",
            },
          });
        const cartId = await cartWith([{ variant_id: camera.variantId, quantity: 1 }]);
        for (const code of ["OTHER10", "SHIPFREE"]) {
          const res = await apply(cartId, code);
          expect([code, res.status, res.data.code]).toEqual([code, 400, "coupon_not_applicable"]);
        }
        expect(await read(cartId)).toMatchObject({ discount: 0, codes: [] });

        // The one use is taken when an order is placed with it.
        expect((await apply(cartId, "ONCE10")).status).toBe(200);
        await chooseDelivery(cartId);
        expect((await placeCod(cartId)).discount_total).toBe(500);
        const next = await cartWith([{ variant_id: camera.variantId, quantity: 1 }]);
        const used = await apply(next, "ONCE10");
        expect([used.status, used.data.code]).toEqual([400, "coupon_not_applicable"]);
      });

      it("one use per customer: a second order is refused, others can still use it, a guest is asked to log in", async () => {
        // As staff make it in Medusa admin: campaign budget "Usage", limit 1 per customer or email.
        const once = (attribute: "customer_id" | "customer_email") => ({
          campaign: {
            name: `Once ${attribute}`,
            campaign_identifier: `once-${attribute}`,
            budget: { type: "use_by_attribute", attribute, limit: 1 },
          },
        });
        await createCoupon("ONCEID", once("customer_id"));
        await createCoupon("ONCEMAIL", once("customer_email"));
        const items = [{ variant_id: (await productAt(5000)).variantId, quantity: 1 }];
        const phone = "01700000001";
        const cart = async (headers: object, email?: string) => {
          const res = await api.post(
            "/store/carts",
            {
              region_id: regionId,
              items,
              ...(email && { email }),
              shipping_address: {
                first_name: "Test",
                last_name: "Shopper",
                address_1: "Road 1",
                city: "Dhaka",
                country_code: "bd",
                phone,
              },
            },
            { headers },
          );
          return res.data.cart.id as string;
        };
        const tryCode = async (cartId: string, code: string, headers: object = store) => {
          const res = await apply(cartId, code, headers);
          return res.status === 200 ? "applied" : res.data.code;
        };
        const first = await newCustomer(api, store, "first@example.test");
        const second = await newCustomer(api, store, "second@example.test");

        for (const code of ["ONCEID", "ONCEMAIL"]) {
          // Two of the customer's carts have the coupon; only one order gets it.
          const mine = await cart(first.headers);
          const other = await cart(first.headers);
          expect([code, await tryCode(mine, code, first.headers)]).toEqual([code, "applied"]);
          expect([code, await tryCode(other, code, first.headers)]).toEqual([code, "applied"]);
          await chooseDelivery(mine, first.headers);
          expect((await placeCod(mine, first.headers)).discount_total).toBe(500);
          await chooseDelivery(other, first.headers);
          expect((await placeCod(other, first.headers)).discount_total).toBe(0);
          const again = await cart(first.headers);
          expect([code, await tryCode(again, code, first.headers)]).toEqual([
            code,
            "coupon_not_applicable",
          ]);
          // Another customer, with the same phone number in the address: counted on its own.
          const theirs = await cart(second.headers);
          expect([code, await tryCode(theirs, code, second.headers)]).toEqual([code, "applied"]);

          // A guest: no email yet, as in the shop's cart.
          expect([code, await tryCode(await cart(store), code)]).toEqual([code, "coupon_login"]);
        }

        // A guest whose cart has an email already. A limit per customer counts per account, so they
        // are asked to log in; a limit per email counts the address, whoever has it.
        const mail = "guest@example.test";
        expect(await tryCode(await cart(store, mail), "ONCEID")).toBe("coupon_login");
        const guest = await cart(store, mail);
        expect(await tryCode(guest, "ONCEMAIL")).toBe("applied");
        await chooseDelivery(guest);
        expect((await placeCod(guest)).discount_total).toBe(500);
        expect(await tryCode(await cart(store, mail), "ONCEMAIL")).toBe("coupon_not_applicable");

        // The same person with an account.
        const { headers } = await newCustomer(api, store, mail);
        expect(await tryCode(await cart(headers), "ONCEMAIL", headers)).toBe(
          "coupon_not_applicable",
        );
        const theirs = await cart(headers);
        expect(await tryCode(theirs, "ONCEID", headers)).toBe("applied");
        await chooseDelivery(theirs, headers);
        expect((await placeCod(theirs, headers)).discount_total).toBe(500);
        expect(await tryCode(await cart(headers), "ONCEID", headers)).toBe("coupon_not_applicable");
      });

      it("the design's two sample coupons, WINTER500 and LAPTOP2K, up to the placed order (issue 351)", async () => {
        const product = getContainer().resolve(Modules.PRODUCT);
        const laptops = await product.createProductCategories({ name: "Laptop", is_active: true });
        const laptop = await productAt(60000);
        await product.updateProducts(laptop.id, { category_ids: [laptops.id] });
        const camera = await productAt(8000);
        const dates = campaign(-HOUR, HOUR);
        // ৳500 off from ৳20,000.
        await createCoupon("WINTER500", {
          ...minSpend(20000),
          ...dates,
          application_method: { type: "fixed", value: 500 },
        });
        // ৳2,000 off one laptop, once per customer.
        await createCoupon("LAPTOP2K", {
          campaign: {
            ...campaign(-HOUR, HOUR).campaign,
            budget: { type: "use_by_attribute", attribute: "customer_id", limit: 1 },
          },
          application_method: {
            type: "fixed",
            value: 2000,
            target_type: "items",
            allocation: "each",
            max_quantity: 1,
            target_rules: [
              { attribute: "items.product.categories.id", operator: "in", values: [laptops.id] },
            ],
          },
        });
        const { headers } = await newCustomer(api, store, "laptop@example.test");
        const cart = async (lines: [variantId: string, quantity: number][]) => {
          const res = await api.post(
            "/store/carts",
            {
              region_id: regionId,
              items: lines.map(([variant_id, quantity]) => ({ variant_id, quantity })),
              shipping_address: {
                first_name: "Test",
                last_name: "Shopper",
                address_1: "Road 1",
                city: "Dhaka",
                country_code: "bd",
                phone: "01700000001",
              },
            },
            { headers },
          );
          return res.data.cart.id as string;
        };
        const refusal = async (cartId: string, code: string) => {
          const res = await apply(cartId, code, headers);
          return [res.status, res.data.code, res.data.minimum];
        };
        const order = async (cartId: string, code: string) => {
          expect((await apply(cartId, code, headers)).status).toBe(200);
          await chooseDelivery(cartId, headers);
          return placeCod(cartId, headers);
        };

        const small = await cart([[camera.variantId, 2]]);
        expect(await refusal(small, "WINTER500")).toEqual([400, "coupon_min_spend", 20000]);
        expect(await refusal(small, "LAPTOP2K")).toEqual([400, "coupon_not_applicable", undefined]);

        expect(await order(await cart([[camera.variantId, 3]]), "WINTER500")).toMatchObject({
          item_total: 23500,
          discount_total: 500,
        });
        // Two laptops and a camera: ৳2,000 off one laptop only.
        const mixed: [string, number][] = [
          [laptop.variantId, 2],
          [camera.variantId, 1],
        ];
        expect(await order(await cart(mixed), "LAPTOP2K")).toMatchObject({
          item_total: 126000,
          discount_total: 2000,
        });
        expect(await refusal(await cart(mixed), "LAPTOP2K")).toEqual([
          400,
          "coupon_not_applicable",
          undefined,
        ]);
      });

      it("the admin refuses settings that never work, and an older promotion stays editable (issue 2051)", async () => {
        const post = (path: string, body: object) =>
          api.post(`/admin/promotions${path}`, body, { headers: owner.headers, ...ok });
        const promotion = (method: object, over: object = {}) => ({
          code: `P${Math.random()}`,
          type: "standard",
          status: "draft",
          application_method: {
            type: "fixed",
            target_type: "order",
            allocation: "across",
            value: 100,
            currency_code: "bdt",
            ...method,
          },
          ...over,
        });
        const delivery = { type: "percentage", target_type: "shipping_methods" };
        const answer = async (path: string, body: object) => {
          const res = await post(path, body);
          return res.status === 200 ? "saved" : `${res.status} ${res.data.message}`;
        };
        const withCode = /^400 A free delivery promotion with a code does not work/;
        const automatic = await post("", promotion(delivery, { is_automatic: true }));
        expect([automatic.status, automatic.data.message]).toEqual([200, undefined]);
        expect(await answer("", promotion(delivery))).toMatch(withCode);
        expect(await answer(`/${automatic.data.promotion.id}`, { is_automatic: false })).toMatch(
          withCode,
        );
        expect(await answer("", promotion({ currency_code: "usd" }))).toMatch(
          /^400 This amount is not in your shop's currency\. Choose Bangladeshi Taka /,
        );
        // Medusa keeps the letters as sent and compares them exactly with the cart's "bdt".
        expect(await answer("", promotion({ currency_code: "BDT" }))).toMatch(
          /^400 This amount is not in your shop's currency\. /,
        );
        expect(await answer("", promotion({}))).toBe("saved");

        // Saved before: it can be saved, stopped and put right, but not started again.
        const before = (body: object) =>
          getContainer()
            .resolve(Modules.PROMOTION)
            .createPromotions({ ...body, status: "active" } as CreatePromotionDTO);
        const free = await before(promotion(delivery));
        const dollars = await before(promotion({ currency_code: "usd" }));
        for (const [id, problem] of [
          [free.id, withCode],
          [dollars.id, /^400 The amount is not in your shop's currency, /],
        ] as const) {
          for (const status of ["active", "inactive"]) {
            expect(await answer(`/${id}`, { status })).toBe("saved");
          }
          expect(await answer(`/${id}`, { status: "active" })).toMatch(problem);
        }
        expect(await answer(`/${free.id}`, { is_automatic: true, status: "active" })).toBe("saved");
      });

      it("Buy X Get Y: says that products are missing until all are in the cart (issue 2051)", async () => {
        const camera = await productAt(5000);
        const cable = await productAt(700);
        const is = (id: string) => [
          { attribute: "items.product.id", operator: "in", values: [id] },
        ];
        const buyGet = (target: string, over: object = {}) => ({
          type: "buyget",
          application_method: {
            target_type: "items",
            allocation: "each",
            value: 100,
            max_quantity: 1,
            buy_rules_min_quantity: 2,
            apply_to_quantity: 1,
            buy_rules: is(camera.id),
            target_rules: is(target),
          },
          ...over,
        });
        await createCoupon("CABLE", buyGet(cable.id));
        await createCoupon("THIRD", buyGet(camera.id));
        await createCoupon(
          "GROUP",
          buyGet(cable.id, {
            rules: [{ attribute: "customer.groups.id", operator: "in", values: ["cusgroup_x"] }],
          }),
        );
        const tryWith = async (code: string, cameras: number, cables: number) => {
          const cartId = await cartWith(
            [
              { variant_id: camera.variantId, quantity: cameras },
              { variant_id: cable.variantId, quantity: cables },
            ].filter((l) => l.quantity),
          );
          const res = await apply(cartId, code);
          return res.status === 200 ? "applied" : res.data.code;
        };
        expect(await tryWith("CABLE", 2, 0)).toBe("coupon_buy_get");
        expect(await tryWith("CABLE", 1, 1)).toBe("coupon_buy_get");
        expect(await tryWith("CABLE", 2, 1)).toBe("applied");
        // The free one is a third camera: two are not enough.
        expect(await tryWith("THIRD", 2, 0)).toBe("coupon_buy_get");
        expect(await tryWith("THIRD", 3, 0)).toBe("applied");
        // Only for a customer group: another product would not help.
        expect(await tryWith("GROUP", 2, 0)).toBe("coupon_not_applicable");
      });

      it("one use per email address, in whatever letters it is typed or kept (issue 2050)", async () => {
        await createCoupon("ONCEMAIL", {
          campaign: {
            name: "Once per email",
            campaign_identifier: "once-per-email",
            budget: { type: "use_by_attribute", attribute: "customer_email", limit: 1 },
          },
        });
        const items = [{ variant_id: (await productAt(5000)).variantId, quantity: 1 }];
        const emailOf = async (cartId: string) =>
          (await getContainer().resolve(Modules.CART).retrieveCart(cartId)).email;
        const tryCode = async (cartId: string, headers: object = store) => {
          const res = await apply(cartId, "ONCEMAIL", headers);
          return res.status === 200 ? "applied" : res.data.code;
        };

        // Typed when the cart is made, and typed later at checkout.
        const first = await cartWith(items, { email: "Guest.One@Example.TEST" });
        expect(await emailOf(first)).toBe("guest.one@example.test");
        expect(await tryCode(first)).toBe("applied");
        await chooseDelivery(first);
        expect((await placeCod(first)).discount_total).toBe(500);
        const second = await cartWith(items, { email: undefined });
        await api.post(
          `/store/carts/${second}`,
          { email: "GUEST.ONE@example.test" },
          { headers: store },
        );
        expect(await emailOf(second)).toBe("guest.one@example.test");
        expect(await tryCode(second)).toBe("coupon_not_applicable");

        // The coupon is on the cart already when the used address is typed: it goes.
        const swapped = await cartWith(items, { email: "other@example.test" });
        expect(await tryCode(swapped)).toBe("applied");
        await api.post(
          `/store/carts/${swapped}`,
          { email: "Guest.One@example.test" },
          { headers: store },
        );
        expect(await read(swapped)).toMatchObject({ discount: 0 });

        // An account whose record has capitals: its own cart, and a guest's cart at sign-in.
        const customer = await newCustomer(api, store, "guest.one@example.test");
        const customers = getContainer().resolve(Modules.CUSTOMER);
        const [record] = await customers.listCustomers({
          email: "guest.one@example.test",
          has_account: true,
        });
        await customers.updateCustomers(record!.id, { email: "Guest.One@Example.test" });
        const own = (
          await api.post(
            "/store/carts",
            { region_id: regionId, items },
            { headers: customer.headers },
          )
        ).data.cart.id as string;
        expect(await emailOf(own)).toBe("guest.one@example.test");
        expect(await tryCode(own, customer.headers)).toBe("coupon_not_applicable");
        const taken = await cartWith(items, { email: undefined });
        await api.post(`/store/carts/${taken}/customer`, {}, { headers: customer.headers });
        expect(await emailOf(taken)).toBe("guest.one@example.test");
        expect(await tryCode(taken, customer.headers)).toBe("coupon_not_applicable");
      });

      it("a code reaches a cart only through the coupon route", async () => {
        await createCoupon("SAVE10");
        const camera = await productAt(5000);
        const line = [{ variant_id: camera.variantId, quantity: 1 }];
        // `promo_codes` on the create and update bodies is dropped, valid or not.
        const cartId = await cartWith(line, { promo_codes: ["SAVE10"] });
        expect(await read(cartId)).toMatchObject({ discount: 0, codes: [] });
        await cartWith(line, { promo_codes: ["NOPE"] });
        for (const promo_codes of [["SAVE10"], ["NOPE"]]) {
          const res = await api.post(
            `/store/carts/${cartId}`,
            { promo_codes },
            { headers: store, ...ok },
          );
          expect(res.status).toBe(200);
        }
        expect(await read(cartId)).toMatchObject({ discount: 0, codes: [] });

        // Medusa's own promotion routes are closed to shoppers.
        const core = `/store/carts/${cartId}/promotions`;
        const body = { promo_codes: ["SAVE10"] };
        expect((await api.post(core, body, { headers: store, ...ok })).status).toBe(404);
        expect((await api.delete(core, { headers: store, data: body, ...ok })).status).toBe(404);
        expect(await read(cartId)).toMatchObject({ discount: 0, codes: [] });
      });

      it("guessing is rate limited: 8 refused codes per cart and 20 per IP in 15 minutes; accepted ones are free", async () => {
        await createCoupon("SAVE10");
        const cartId = await cartOf(5000);
        // Applying and removing a real code is never counted.
        for (let i = 0; i < 10; i++) {
          expect((await apply(cartId, "SAVE10")).status).toBe(200);
          expect((await remove(cartId)).status).toBe(200);
        }
        for (let i = 0; i < 8; i++) expect((await apply(cartId, `GUESS${i}`)).status).toBe(400);
        const blocked = await apply(cartId, "GUESS9");
        expect(blocked.status).toBe(429);
        expect(blocked.headers["retry-after"]).toBe("900");
        // Blocked means blocked: the right code is not let through either.
        expect((await apply(cartId, "SAVE10")).status).toBe(429);
        // The count is the cart's, however its id is written.
        expect((await apply(cartId.replace("_", "%5F"), "SAVE10")).status).toBe(429);

        // A new cart does not reset the address's count: 8 + 8 + 4 = 20, then every cart waits.
        const second = await cartOf(5000);
        for (let i = 0; i < 8; i++) expect((await apply(second, `GUESS${i}`)).status).toBe(400);
        const third = await cartOf(5000);
        for (let i = 0; i < 4; i++) expect((await apply(third, `GUESS${i}`)).status).toBe(400);
        expect((await apply(third, "GUESS5")).status).toBe(429);
        expect((await apply(await cartOf(5000), "SAVE10")).status).toBe(429);
      });

      it("flash deal: the coupon is worked out on the deal price, and the order counts as claimed", async () => {
        await createCoupon("SAVE10");
        const camera = await productAt(5000);
        const manager = await staffUser(getContainer(), "manager");
        const list = await api.post(
          "/admin/price-lists",
          {
            title: "Flash sale",
            description: "Test flash sale",
            type: "sale",
            status: "active",
            starts_at: iso(-HOUR),
            ends_at: iso(HOUR),
            prices: [{ variant_id: camera.variantId, currency_code: "bdt", amount: 4000 }],
          },
          { headers: manager.headers, ...ok },
        );
        expect(list.status).toBe(200);
        const marked = await api.post(
          `/admin/price-lists/${list.data.price_list.id}/flash-deal`,
          { flash_deal: true, quantities: { [camera.id]: 10 } },
          { headers: manager.headers, ...ok },
        );
        expect(marked.status).toBe(200);

        const cartId = await cartWith([{ variant_id: camera.variantId, quantity: 2 }]);
        expect(await read(cartId)).toMatchObject({ total: 8000, discount: 0 });
        expect((await apply(cartId, "SAVE10")).status).toBe(200);
        const cart = await read(cartId);
        expect(cart).toMatchObject({ itemTotal: 7200, discount: 800, total: 7200 });
        expect(cart.items[0]!.unit_price).toBe(4000);

        expect(await chooseDelivery(cartId)).toBe(deliveryFee);
        const order = await placeCod(cartId);
        expect(order).toMatchObject({ discount_total: 800, total: 7200 + deliveryFee });
        clearClaimedCache();
        const deal = (await api.get("/store/flash-deals", { headers: store })).data.flash_deal;
        expect(deal.products).toEqual([
          { id: camera.id, quantity: 10, claimed: 2, sold_out: false },
        ]);
      });

      it("sale units: a cable sold by the metre keeps its minimum and step with a coupon on the cart", async () => {
        await createCoupon("SAVE10");
        const cable = await productAt(40);
        const saved = await api.post(
          `/admin/variants/${cable.variantId}/sale-unit`,
          { sold_by: "metre", metre_min: 10, metre_step: 5 },
          { headers: owner.headers, ...ok },
        );
        expect(saved.status).toBe(200);
        const cartId = await cartWith([{ variant_id: cable.variantId, quantity: 20 }]);
        expect((await apply(cartId, "SAVE10")).status).toBe(200);
        expect(await read(cartId)).toMatchObject({ discount: 80, total: 720 });

        const [line] = (await read(cartId)).items;
        const setQuantity = (quantity: number) =>
          api.post(
            `/store/carts/${cartId}/line-items/${line!.id}`,
            { quantity },
            { headers: store, ...ok },
          );
        for (const bad of [5, 12])
          expect([bad, (await setQuantity(bad)).status]).toEqual([bad, 400]);
        const more = await setQuantity(30);
        expect(more.status).toBe(200);
        expect(more.data.cart.items[0].sale_unit).toEqual({ sold_by: "metre", min: 10, step: 5 });
        expect(await read(cartId)).toMatchObject({ discount: 120, total: 1080, codes: ["SAVE10"] });

        await chooseDelivery(cartId);
        const order = await placeCod(cartId);
        expect(order).toMatchObject({ discount_total: 120, total: 1080 + deliveryFee });
      });

      it("invoice and confirmation email: items before the coupon, a Coupon (CODE) line, and the lines add up (issue 1162)", async () => {
        await createCoupon("SAVE10");
        const withCode = await cartOf(5000, 2);
        expect((await apply(withCode, "SAVE10")).status).toBe(200);
        await chooseDelivery(withCode);
        const couponed = await placeCod(withCode);
        const without = await cartOf(5000, 2);
        await chooseDelivery(without);
        const plain = await placeCod(without);

        const container = getContainer();
        const [invoice, plainInvoice] = await buildInvoices(
          container,
          [couponed.id, plain.id],
          "en",
        );
        expect(invoice).toMatchObject({
          items: [expect.objectContaining({ quantity: 2, unit_price: 5000, total: 10000 })],
          subtotal: 10000,
          discount: 1000,
          discounts: [{ code: "SAVE10", amount: 1000 }],
          shipping: deliveryFee,
          total: 9000 + deliveryFee,
        });
        expect(invoiceTotals(invoice!, "en")).toEqual([
          ["Subtotal", 10000, false],
          ["Coupon (SAVE10)", -1000, false],
          ["Delivery charge", deliveryFee, false],
          ["Total", 9000 + deliveryFee, true],
        ]);
        expect(plainInvoice).toMatchObject({ subtotal: 10000, discount: 0, discounts: [] });
        expect(invoiceTotals(plainInvoice!, "en").map(([label]) => label)).toEqual([
          "Subtotal",
          "Delivery charge",
          "Total",
        ]);

        const email = await buildOrderEmailData(container, couponed.id, "bn");
        expect(email?.order).toMatchObject({
          items: [expect.objectContaining({ quantity: 2, total: 10000 })],
          subtotal: 10000,
          discounts: [{ code: "SAVE10", amount: 1000 }],
          total: 9000 + deliveryFee,
        });
        expect(renderEmail("order-placed", email!).text).toContain("কুপন (SAVE10): − ৳1,000");
        const plainEmail = await buildOrderEmailData(container, plain.id, "en");
        expect(plainEmail?.order).toMatchObject({ subtotal: 10000, discounts: [] });
        expect(renderEmail("order-placed", plainEmail!).text).not.toMatch(/Coupon|Discount/);
      });

      it("an automatic discount and a coupon have their own lines on invoice and email (issue 2045)", async () => {
        await createCoupon("AUTO10", { is_automatic: true });
        await createCoupon("SAVE500", { application_method: { type: "fixed", value: 500 } });
        const papers = async (id: string) => {
          const [invoice] = await buildInvoices(getContainer(), [id], "en");
          const email = (await buildOrderEmailData(getContainer(), id, "en"))!;
          return {
            lines: invoiceTotals(invoice!, "en"),
            text: renderEmail("order-placed", email).text,
          };
        };
        const order = async (code?: string) => {
          const cartId = await cartOf(5000);
          if (code) expect((await apply(cartId, code)).status).toBe(200);
          await chooseDelivery(cartId);
          return papers((await placeCod(cartId)).id);
        };

        const both = await order("SAVE500");
        const delivery = both.lines.find(([label]) => label === "Delivery charge")![1];
        // Medusa takes the larger number first: ৳500, then 10 % of what is left.
        expect(both.lines).toEqual([
          ["Subtotal", 5000, false],
          ["Discount", -450, false],
          ["Coupon (SAVE500)", -500, false],
          ["Delivery charge", delivery, false],
          ["Total", 4050 + delivery, true],
        ]);
        expect(both.text).toMatch(/\nDiscount: − ৳450\nCoupon \(SAVE500\): − ৳500\n/);

        const automatic = await order();
        expect(automatic.lines.slice(0, 2)).toEqual([
          ["Subtotal", 5000, false],
          ["Discount", -500, false],
        ]);
        expect(automatic.text).not.toContain("Coupon");

        // With a VAT rate the same amounts, and the VAT line. The coupon is kept with its VAT.
        await createCoupon("VAT500", {
          is_tax_inclusive: true,
          application_method: { type: "fixed", value: 500 },
        });
        const tax = await api.post(
          "/admin/settings/tax",
          { value: { vat_rate_pct: 7.5, prices_include_tax: true } },
          { headers: owner.headers, ...ok },
        );
        expect(tax.status).toBe(200);
        expect((await order("VAT500")).lines).toEqual([
          ["Subtotal", 5000, false],
          ["Discount", -450, false],
          ["Coupon (VAT500)", -500, false],
          ["Delivery charge", delivery, false],
          ["Total", expect.closeTo(4050 + delivery, 6), true],
          ["VAT (7.5%, included in prices)", expect.any(Number), false],
        ]);
      });

      it("free delivery is decided on the items after the coupon", async () => {
        await createCoupon("SAVE10");
        const set = await api.post(
          "/admin/settings/delivery",
          { value: { free_over: 5000 } },
          { headers: owner.headers, ...ok },
        );
        expect(set.status).toBe(200);
        const cartId = await cartOf(5000);
        expect(await chooseDelivery(cartId)).toBe(0);
        // ৳5,000 of items ship free; with 10 % off the items are ৳4,500, under the threshold.
        expect((await apply(cartId, "SAVE10")).status).toBe(200);
        expect(await read(cartId)).toMatchObject({
          itemTotal: 4500,
          shipping: deliveryFee,
          total: 4500 + deliveryFee,
        });
        expect((await remove(cartId)).status).toBe(200);
        expect(await read(cartId)).toMatchObject({ shipping: 0, total: 5000 });
      });

      it("staff: only the Owner makes codes, and making one is in the audit log", async () => {
        const body = {
          code: "STAFF10",
          type: "standard",
          status: "active",
          application_method: {
            type: "percentage",
            target_type: "order",
            allocation: "across",
            value: 10,
            currency_code: "bdt",
          },
        };
        for (const role of ["manager", "order_manager", "support_readonly"]) {
          const staff = await staffUser(getContainer(), role);
          const res = await api.post("/admin/promotions", body, { headers: staff.headers, ...ok });
          expect([role, res.status]).toEqual([role, 403]);
        }
        const id = await createCoupon("STAFF10");
        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        // Core writes are audited just after the response: wait for the entry.
        const entries = async (filters: Record<string, unknown>) => {
          for (const end = Date.now() + 5000; Date.now() < end;) {
            const found = await audit.listAuditEntries(filters);
            if (found.length) return found;
            await new Promise((r) => setTimeout(r, 100));
          }
          return [];
        };
        const created = await entries({ action: "promotions.create" });
        expect(created).toHaveLength(1);
        expect(created[0]).toMatchObject({
          actor_user_id: owner.user.id,
          after: expect.objectContaining({ code: "STAFF10" }),
        });
        // Changing it (here: switching it off) is logged against the promotion.
        const off = await api.post(
          `/admin/promotions/${id}`,
          { status: "inactive" },
          { headers: owner.headers, ...ok },
        );
        expect(off.status).toBe(200);
        expect((await entries({ entity_id: id })).map((e) => e.action)).toEqual([
          "promotions.update",
        ]);
      });
    });
  },
});
