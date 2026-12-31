import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { refreshCartItemsWorkflow } from "@medusajs/medusa/core-flows";
import {
  dropKeptDiscounts,
  keepDiscounts,
  repairKeptDiscounts,
} from "../../src/lib/payments/kept-discount";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { newCustomer } from "../helpers/customer";
import {
  SSL_PROVIDER,
  SSL_KEYS,
  clients,
  onlinePaymentShop,
  type OnlinePaymentShop,
} from "../helpers/online-payments";

jest.setTimeout(180 * 1000);

// A discount and the online payment that was started with it
// Both gateways are mocks (helpers/online-payments.ts): no request leaves the test.

medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    describe("online payments: coupons", () => {
      const shop = onlinePaymentShop({ api, getContainer });
      const { switchOn, openCart, orderPayment, ipn, paidOrder } = shop;
      let container: MedusaContainer;
      let gw: OnlinePaymentShop["gw"];
      let logged: OnlinePaymentShop["logged"];
      let owner: OnlinePaymentShop["owner"];
      beforeEach(() => {
        ({ container, gw, logged, owner } = shop.now());
      });

      describe("SSLCOMMERZ", () => {
        beforeEach(async () => {
          await switchOn("sslcommerz", SSL_KEYS);
        });

        describe("a coupon is kept for the payment that was started with it (issue 1814)", () => {
          type Cart = Awaited<ReturnType<typeof openCart>>;
          const pg = () => container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const rows = async (sql: string, bindings: unknown[] = []) =>
            (await pg().raw(sql, bindings as string[])).rows;
          const marked = async () =>
            Number(
              (
                await rows(
                  `select (select count(*) from cart_line_item_adjustment
                              where deleted_at is null and code like 'paying:%')
                          + (select count(*) from cart_shipping_method_adjustment
                              where deleted_at is null and code like 'paying:%')
                          + (select count(*) from order_line_item_adjustment
                              where code like 'paying:%')
                          + (select count(*) from order_shipping_method_adjustment
                              where code like 'paying:%') as n`,
                )
              )[0].n,
            );
          const used = async () =>
            (await rows("select used from promotion where code = 'PAYING10'"))[0].used as number;
          const makeCoupon = async (extra: object = {}) => {
            const res = await api.post(
              "/admin/promotions",
              {
                code: "PAYING10",
                type: "standard",
                status: "active",
                limit: 1,
                application_method: {
                  type: "percentage",
                  target_type: "order",
                  allocation: "across",
                  value: 10,
                  currency_code: "bdt",
                },
                campaign: {
                  name: "Paying",
                  campaign_identifier: "paying",
                  ends_at: new Date(Date.now() + 86_400_000).toISOString(),
                },
                ...extra,
              },
              { headers: owner },
            );
            return res.data.promotion as { id: string; campaign_id: string };
          };
          const read = (cart: Cart) =>
            api.get(`/store/carts/${cart.cartId}`, { headers: cart.headers });
          const withCoupon = async (cart: Cart) => {
            await api.post(
              `/store/carts/${cart.cartId}/coupon`,
              { code: "PAYING10" },
              { headers: cart.headers },
            );
            return cart;
          };
          const start = async (cart: Cart) => {
            expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
            const { ref, amount } = (await cart.session()).data;
            expect(Number(amount)).toBe(Number(cart.total) - 500);
            return { cart, ref: ref!, amount: amount! };
          };
          const paid = (p: { ref: string; amount: string }) =>
            gw.sslRows.set(p.ref, [{ status: "VALID", amount: p.amount }]);
          const end = (promo: { id: string }) =>
            container
              .resolve(Modules.PROMOTION)
              .updatePromotions({ id: promo.id, status: "inactive" });
          const keptEntries = () =>
            container
              .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
              .listAuditEntries({ action: "payment.discount_kept" });
          const NOTE = "coupon had ended, price kept because the payment had started";

          it.each(["set to Inactive", "end date reached", "limit used up"])(
            "%s while the customer pays: one order at the price shown, the use counted once",
            async (how) => {
              const promo = await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              expect(await marked()).toBe(1);
              expect(JSON.stringify((await read(p.cart)).data)).not.toContain("paying:");
              const promotions = container.resolve(Modules.PROMOTION);
              if (how === "set to Inactive") await end(promo);
              else if (how === "end date reached") {
                await promotions.updateCampaigns({
                  id: promo.campaign_id,
                  ends_at: new Date(Date.now() - 1000),
                });
              } else {
                await promotions.registerUsage([{ code: "PAYING10", amount: 500 }] as never, {
                  customer_id: null,
                  customer_email: null,
                });
              }
              const before = await used();
              paid(p);

              // The gateway's notification and the customer's return at the same moment.
              const [back] = await Promise.all([
                p.cart.complete(),
                ipn({ status: "VALID", tran_id: p.ref, amount: p.amount }),
              ]);
              const orderId = (await paidOrder(p.cart.cartId))!;
              expect(orderId).toBeTruthy();
              if (back.type === "order") expect(back.order!.id).toBe(orderId);
              const again = await api.post(
                `/store/carts/${p.cart.cartId}/complete`,
                {},
                { headers: p.cart.headers },
              );
              expect(again.data.order.id).toBe(orderId);
              expect(await used()).toBe(before + 1);
              expect(await marked()).toBe(0);
              expect(await rows('select id from "order"')).toHaveLength(1);

              // Staff see the coupon, the discount and why it was kept; nobody sees the mark.
              const admin = await api.get(
                `/admin/orders/${orderId}?fields=total,discount_total,*items.adjustments,*promotions`,
                { headers: owner },
              );
              expect(admin.data.order).toMatchObject({
                total: Number(p.amount),
                discount_total: 500,
                items: [{ adjustments: [{ code: "PAYING10", amount: 500 }] }],
                promotions: [{ code: "PAYING10" }],
              });
              const entries = await keptEntries();
              expect(entries).toMatchObject([
                { entity_id: orderId, after: { codes: "PAYING10", note: NOTE } },
              ]);
              expect(logged().filter((l) => l.includes(NOTE))).toHaveLength(1);
              const mails = await rows("select data from notification");
              for (const seen of [again.data, admin.data, entries, mails, logged()]) {
                expect(JSON.stringify(seen)).not.toContain("paying:");
              }
            },
          );

          it("still valid: counted once like any order, and nothing special is noted", async () => {
            await makeCoupon();
            const p = await start(await withCoupon(await openCart()));
            paid(p);
            expect((await p.cart.complete()).type).toBe("order");
            expect(await used()).toBe(1);
            expect(await marked()).toBe(0);
            expect(await keptEntries()).toHaveLength(0);
          });

          const discount = async (cart: Cart) =>
            Number((await read(cart)).data.cart.discount_total);
          /** As when the customer cancels it to choose something else. */
          const dropPayment = async (cart: Cart) =>
            container.resolve(Modules.PAYMENT).deletePaymentSession((await cart.session()).id);
          /** Every payment that is open now was started so many minutes ago. */
          const minutesLater = (n: number) =>
            pg().raw(`update payment_session set created_at = now() - interval '${n} minutes'`);
          const budget = (type: string, limit: number, attribute?: string) => ({
            limit: undefined,
            campaign: {
              name: "Budget",
              campaign_identifier: "budget",
              budget: { type, limit, ...(attribute && { attribute }) },
              ...(type === "spend" && {
                budget: { type, limit, currency_code: "bdt" },
              }),
            },
          });

          it.each([
            ["uses of the coupon", { limit: 1 }],
            ["uses in the campaign", budget("usage", 1)],
            ["taka in the campaign", budget("spend", 900)],
            ["uses per email", budget("use_by_attribute", 1, "customer_email")],
          ])(
            "limit on %s: an open payment holds the last use for 30 minutes, and later still gets its price",
            async (_what, limit) => {
              await makeCoupon(limit);
              const first = await start(await withCoupon(await openCart()));
              const other = await withCoupon(await openCart());
              expect(await discount(other)).toBe(500);

              const res = await other.startPayment(SSL_PROVIDER);
              expect([res.status, res.data]).toMatchObject([
                409,
                { code: "price_changed", changes: [], coupon_removed: "PAYING10" },
              ]);
              expect(await discount(other)).toBe(0);
              // One line for staff: it is not used up.
              const held = () => logged().filter((l) => l.includes("coupon PAYING10 refused"));
              expect(held()).toHaveLength(1);
              // The customer has seen the new total and goes on without the coupon.
              expect((await other.startPayment(SSL_PROVIDER)).status).toBe(200);
              // The first payment is as it was.
              expect(await marked()).toBe(1);

              await minutesLater(31);
              const late = await start(await withCoupon(await openCart()));
              for (const p of [late, first]) {
                paid(p);
                expect((await p.cart.complete()).type).toBe("order");
              }
              expect(await keptEntries()).toHaveLength(1);
              expect(await marked()).toBe(0);
            },
          );

          it("the last use, two payments started at the same moment: one gets it", async () => {
            await makeCoupon();
            const carts = [await withCoupon(await openCart()), await withCoupon(await openCart())];
            const answers = await Promise.all(carts.map((c) => c.startPayment(SSL_PROVIDER)));
            expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
            const refused = answers.findIndex((a) => a.status === 409);
            // The text is how the storefront knows it.
            expect(answers[refused]!.data).toMatchObject({
              code: "price_changed",
              message: expect.stringMatching(/^Prices in this cart have changed/),
            });
            expect(await marked()).toBe(1);
            // Its next price check takes the coupon off, and says so.
            const { cartId, store } = carts[refused]!;
            const asked = await api.post(
              `/store/carts/${cartId}/prices`,
              {},
              { headers: store, validateStatus: () => true },
            );
            expect([asked.status, asked.data]).toMatchObject([
              409,
              { code: "price_changed", coupon_removed: "PAYING10" },
            ]);
          });

          it("the gateway does not answer: the coupon is free again", async () => {
            await makeCoupon();
            const cart = await withCoupon(await openCart());
            gw.down = true;
            expect((await cart.startPayment(SSL_PROVIDER)).status).toBeGreaterThanOrEqual(400);
            gw.down = false;
            expect(await marked()).toBe(0);
            await start(await withCoupon(await openCart()));
          });

          it("a code that a deleted coupon had before: the coupon on the cart is counted", async () => {
            const each = budget("use_by_attribute", 1, "customer_email");
            const old = await makeCoupon(each);
            await api.delete(`/admin/promotions/${old.id}`, { headers: owner });
            const now = await makeCoupon({
              ...each,
              limit: 5,
              campaign: { ...each.campaign, campaign_identifier: "again" },
            });
            const p = await start(await withCoupon(await openCart()));
            paid(p);
            expect((await p.cart.complete()).type).toBe("order");
            expect(await rows("select id, used from promotion where used > 0")).toEqual([
              { id: now.id, used: 1 },
            ]);
            expect(
              await rows(
                `select b.campaign_id, u.used::int from promotion_campaign_budget_usage u
                     join promotion_campaign_budget b on b.id = u.budget_id`,
              ),
            ).toEqual([{ campaign_id: now.campaign_id, used: 1 }]);
            expect(await keptEntries()).toHaveLength(0);
            expect(logged().join()).not.toContain(NOTE);
          });

          it("a cart that is busy does not keep the others from being repaired", async () => {
            await makeCoupon({ limit: undefined });
            const busy = await start(await withCoupon(await openCart()));
            await start(await withCoupon(await openCart()));
            await pg().raw("update payment_session set created_at = now() - interval '25 hours'");
            await container
              .resolve(Modules.LOCKING)
              .execute(busy.cart.cartId, () => repairKeptDiscounts(container));
            expect(await marked()).toBe(1);
            expect(logged().join()).toContain(
              `coupon of cart ${busy.cart.cartId} left for the next run`,
            );
            await repairKeptDiscounts(container);
            expect(await marked()).toBe(0);
          });

          it("the coupon is held by somebody else: the order does not wait, and is counted later", async () => {
            const promo = await makeCoupon();
            const p = await start(await withCoupon(await openCart()));
            paid(p);
            const trx = await pg().transaction();
            await trx.raw("select id from promotion where id = ? for update", [promo.id]);
            expect((await p.cart.complete()).type).toBe("order");
            await trx.rollback();
            expect(await used()).toBe(0);
            expect(await repairKeptDiscounts(container)).toBe(1);
            expect(await used()).toBe(1);
          });

          it.each(["payment-sessions", "prices"])(
            "%s while the payment is open, the coupon ended: refused, nothing changes, paid means one order",
            async (route) => {
              const promo = await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              await end(promo);
              const res =
                route === "prices"
                  ? await api.post(
                      `/store/carts/${p.cart.cartId}/prices`,
                      {},
                      { headers: p.cart.headers, validateStatus: () => true },
                    )
                  : await p.cart.startPayment(SSL_PROVIDER);
              expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
              expect(await marked()).toBe(1);
              expect((await p.cart.session()).data.ref).toBe(p.ref);
              paid(p);
              expect((await p.cart.complete()).type).toBe("order");
              expect(await rows('select id from "order"')).toHaveLength(1);
              expect(await used()).toBe(1);
              expect(await marked()).toBe(0);
            },
          );

          it("failed, the coupon ended, then paid after all: one order at the price that was paid", async () => {
            const promo = await makeCoupon();
            const p = await start(await withCoupon(await openCart()));
            gw.sslRows.set(p.ref, [{ status: "FAILED", amount: p.amount }]);
            expect((await p.cart.complete()).type).toBe("refused");
            await end(promo);
            paid(p);
            const done = await p.cart.complete();
            expect(done.type).toBe("order");
            expect((await p.cart.complete()).order!.id).toBe(done.order!.id);
            expect(await rows('select id from "order"')).toHaveLength(1);
            expect(Number((await orderPayment(done.order!.id))[0].amount)).toBe(Number(p.amount));
            expect([await used(), await marked()]).toEqual([1, 0]);
          });

          it("the coupon ended before the payment starts: the answer names it", async () => {
            const promo = await makeCoupon();
            const cart = await withCoupon(await openCart());
            await end(promo);
            const res = await cart.startPayment(SSL_PROVIDER);
            expect([res.status, res.data]).toMatchObject([
              409,
              { code: "price_changed", coupon_removed: "PAYING10" },
            ]);
            // Nobody holds it, so there is nothing to tell staff.
            expect(logged().join()).not.toContain("coupon PAYING10 refused");
          });

          it("a limit per signed-in customer: their own open payment counts for 24 hours", async () => {
            await makeCoupon(budget("use_by_attribute", 1, "customer_id"));
            const { publishableKey } = await seedStore(container, clients[0]!);
            const pk = { "x-publishable-api-key": publishableKey };
            const { headers } = await newCustomer(api, pk, "own@example.test");
            const own = () => openCart(DELIVERY_DHAKA, clients[0]!, headers).then(withCoupon);
            const first = await start(await own());
            const second = await own();
            await minutesLater(23 * 60);
            const res = await second.startPayment(SSL_PROVIDER);
            expect([res.status, res.data.coupon_removed]).toEqual([409, "PAYING10"]);
            await minutesLater(25 * 60);
            await start(await own());
            paid(first);
            expect((await first.cart.complete()).type).toBe("order");
          });

          it("10 payments with a limited coupon per address and hour; without it, or cash, goes on", async () => {
            await makeCoupon({ limit: 100 });
            for (let i = 0; i < 10; i++) await start(await withCoupon(await openCart()));
            const cart = await withCoupon(await openCart());
            const asked = gw.requests.length;
            const res = await cart.startPayment(SSL_PROVIDER);
            // The text is how the storefront knows it.
            expect([res.status, res.data]).toMatchObject([
              429,
              {
                code: "coupon_starts",
                message: expect.stringContaining("payments were started with this coupon"),
              },
            ]);
            const told = logged().filter((l) => l.includes("10 started from one address"));
            expect(told).toHaveLength(1);
            expect(told[0]).not.toMatch(/127\.0\.0\.1|::1/);
            // Refused before anything was started.
            expect(gw.requests.length).toBe(asked);
            expect(await cart.session()).toBeUndefined();
            expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
            expect((await (await openCart()).startPayment(SSL_PROVIDER)).status).toBe(200);
          });

          it("a limit per customer counts it too, also above the limit", async () => {
            await makeCoupon({
              limit: undefined,
              campaign: {
                name: "Each",
                campaign_identifier: "each",
                budget: { type: "use_by_attribute", attribute: "customer_email", limit: 1 },
              },
            });
            const one = await start(await withCoupon(await openCart()));
            await minutesLater(31);
            const two = await start(await withCoupon(await openCart()));
            for (const p of [one, two]) {
              paid(p);
              expect((await p.cart.complete()).type).toBe("order");
            }
            const usage = await rows(
              "select attribute_value, used::int, raw_used->>'value' as raw from promotion_campaign_budget_usage",
            );
            expect(usage).toEqual([{ attribute_value: "shopper@example.test", used: 2, raw: "2" }]);
            expect(await keptEntries()).toHaveLength(1);
            // Medusa reads the count: the coupon is used up for this customer.
            await expect(openCart().then(withCoupon)).rejects.toMatchObject({
              response: { status: 400 },
            });
          });

          it("cash instead, or another start: the coupon is checked again by today's rules", async () => {
            const promo = await makeCoupon();
            const p = await start(await withCoupon(await openCart()));
            await end(promo);
            await dropPayment(p.cart);
            for (const provider of [COD_PROVIDER, SSL_PROVIDER]) {
              // The first asks again for the new total; nothing of the old discount is left.
              const res = await p.cart.startPayment(provider);
              if (provider === COD_PROVIDER) {
                expect([res.status, res.data.code]).toEqual([409, "price_changed"]);
              }
              expect(await marked()).toBe(0);
              expect(Number((await read(p.cart)).data.cart.discount_total)).toBe(0);
            }
            expect(await used()).toBe(0);
          });

          it("cash instead while the coupon is good: the normal code, counted by Medusa", async () => {
            await makeCoupon();
            const p = await start(await withCoupon(await openCart()));
            await dropPayment(p.cart);
            expect((await p.cart.startPayment(COD_PROVIDER)).status).toBe(200);
            expect(await marked()).toBe(0);
            expect((await p.cart.complete()).type).toBe("order");
            expect(await used()).toBe(1);
          });

          it('"Cancel payment" in the shop: the coupon is free for another customer', async () => {
            await makeCoupon();
            const p = await start(await withCoupon(await openCart()));
            // A refused change leaves the payment and its price as they are.
            await expect(withCoupon(p.cart)).rejects.toMatchObject({ response: { status: 409 } });
            expect(await marked()).toBe(1);

            expect(await p.cart.cancel()).toBe("cancelled");
            expect(await marked()).toBe(0);
            expect(await used()).toBe(0);
            const other = await start(await withCoupon(await openCart()));
            expect(await marked()).toBe(1);
            paid(other);
            expect((await other.cart.complete()).type).toBe("order");
            expect(await used()).toBe(1);
            expect(await keptEntries()).toHaveLength(0);
          });

          it.each(["no answer", "paid just before"])(
            '"Cancel payment", and the gateway says: %s. The coupon stays with that payment',
            async (says) => {
              await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              const other = await withCoupon(await openCart());
              if (says === "no answer") {
                gw.down = true;
                expect(await p.cart.cancel()).toBe("unknown");
                gw.down = false;
              } else {
                paid(p);
                expect(await p.cart.cancel()).toBe("paid");
              }
              expect(await marked()).toBe(1);
              await repairKeptDiscounts(container);
              expect(await marked()).toBe(1);
              // The last use is still held: nobody else pays with it.
              const res = await other.startPayment(SSL_PROVIDER);
              expect([res.status, res.data]).toMatchObject([
                409,
                { code: "price_changed", coupon_removed: "PAYING10" },
              ]);

              // The money arrives after all: the order has the price that was paid.
              paid(p);
              const done = await p.cart.complete();
              expect(done.type).toBe("order");
              expect(await marked()).toBe(0);
              expect(await used()).toBe(1);
            },
          );

          it("a failed payment keeps its price but holds no use; a dropped one frees the coupon", async () => {
            await makeCoupon();
            const p = await start(await withCoupon(await openCart()));
            gw.sslRows.set(p.ref, [{ status: "FAILED", amount: p.amount }]);
            expect((await p.cart.complete()).type).toBe("refused");
            // It may still be paid on the gateway's page.
            await repairKeptDiscounts(container);
            expect(await marked()).toBe(1);
            const other = await start(await withCoupon(await openCart()));
            await dropPayment(other.cart);
            expect(await marked()).toBe(1);

            const q = await start(p.cart);
            expect(await marked()).toBe(1);
            await dropPayment(q.cart);
            expect(await marked()).toBe(0);
            expect(await used()).toBe(0);
          });

          it("a cart that has become an order is not marked: its coupon is counted once", async () => {
            await makeCoupon();
            const cart = await withCoupon(await openCart());
            expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
            const { id } = await cart.session();
            expect((await cart.complete()).type).toBe("order");
            expect(await used()).toBe(1);
            // As when a gateway payment was starting in another tab at that moment.
            await expect(keepDiscounts(container, id)).rejects.toThrow("is already completed");
            expect(await marked()).toBe(0);
            expect(await repairKeptDiscounts(container)).toBe(0);
            expect(await used()).toBe(1);
          });

          it("a link to an order that does not exist: nothing is counted, and the price stays", async () => {
            await makeCoupon();
            const p = await start(await withCoupon(await openCart()));
            const link = {
              [Modules.ORDER]: { order_id: "order_broken_off" },
              [Modules.CART]: { cart_id: p.cart.cartId },
            };
            const links = container.resolve(ContainerRegistrationKeys.LINK);
            await links.create(link);
            expect(await repairKeptDiscounts(container)).toBe(0);
            expect([await used(), await marked()]).toEqual([0, 1]);
            await links.dismiss(link);
            paid(p);
            expect((await p.cart.complete()).type).toBe("order");
            expect([await used(), await marked()]).toEqual([1, 0]);
          });

          it("an older payment that ends does not take the coupon of a newer one", async () => {
            await makeCoupon();
            const p = await start(await withCoupon(await openCart()));
            const old = "payses_old";
            await pg().raw(
              `insert into payment_session
                   (id, currency_code, amount, raw_amount, provider_id, data, status, payment_collection_id)
                 select ?, currency_code, amount, raw_amount, provider_id, data, 'pending', payment_collection_id
                   from payment_session where id = ?`,
              [old, (await p.cart.session()).id],
            );
            await dropKeptDiscounts(container, old);
            expect(await marked()).toBe(1);
          });

          it("a changed cart gets the discounts of that day, once", async () => {
            await makeCoupon();
            const p = await start(await withCoupon(await openCart()));
            await refreshCartItemsWorkflow(container).run({ input: { cart_id: p.cart.cartId } });
            expect(await marked()).toBe(0);
            expect(Number((await read(p.cart)).data.cart.discount_total)).toBe(500);
          });

          it("is kept for 24 hours, not longer; an open payment younger than that keeps it", async () => {
            await makeCoupon();
            await start(await withCoupon(await openCart()));
            await repairKeptDiscounts(container);
            expect(await marked()).toBe(1);
            await pg().raw("update payment_session set created_at = now() - interval '25 hours'");
            await repairKeptDiscounts(container);
            expect(await marked()).toBe(0);
            expect(await used()).toBe(0);
          });

          it("the count fails: the order stays, staff are told, and the repair finishes it once", async () => {
            const promo = await makeCoupon();
            const p = await start(await withCoupon(await openCart()));
            await end(promo);
            paid(p);
            await pg().raw(
              `create function no_count() returns trigger language plpgsql as
                 $$ begin raise exception 'not now'; end $$`,
            );
            await pg().raw(
              "create trigger no_count before update of used on promotion for each row execute function no_count()",
            );
            const done = await p.cart.complete();
            expect(done.type).toBe("order");
            expect(logged().join()).toContain("the use of a coupon is not counted yet: ");
            expect(await used()).toBe(0);
            const admin = await api.get(
              `/admin/orders/${done.order!.id}?fields=*items.adjustments`,
              { headers: owner },
            );
            expect(admin.data.order.items[0].adjustments[0].code).toBe("PAYING10");

            await pg().raw("drop trigger no_count on promotion");
            expect(await repairKeptDiscounts(container)).toBe(1);
            expect(await used()).toBe(1);
            expect(await repairKeptDiscounts(container)).toBe(0);
            expect(await used()).toBe(1);
            expect(await keptEntries()).toHaveLength(1);
          });

          it("staff cannot make a coupon that starts like the mark", async () => {
            const promo = await makeCoupon();
            for (const path of ["/admin/promotions", `/admin/promotions/${promo.id}`]) {
              const res = await api.post(
                path,
                { code: " Paying:10" },
                { headers: owner, validateStatus: () => true },
              );
              expect(res.status).toBe(400);
              expect(res.data.message).toContain('cannot start with "paying:"');
            }
          });

          it("Medusa and an unknown code: takes it off when it works the cart out, ignores it when it counts", async () => {
            // If a new Medusa version changes this, kept-discount.ts does not work any more.
            const promotions = container.resolve(Modules.PROMOTION);
            const actions = await promotions.computeActions([], {
              currency_code: "bdt",
              items: [
                {
                  id: "item_1",
                  quantity: 1,
                  subtotal: 5000,
                  original_total: 5000,
                  is_discountable: true,
                  adjustments: [{ id: "adj_1", code: "paying:PAYING10" }],
                },
              ],
            } as never);
            expect(actions).toEqual([
              expect.objectContaining({ action: "removeItemAdjustment", adjustment_id: "adj_1" }),
            ]);
            await expect(
              promotions.registerUsage([{ code: "paying:PAYING10", amount: 500 }] as never, {
                customer_id: null,
                customer_email: null,
              }),
            ).resolves.toBeUndefined();
          });
        });
      });
    });
  },
});
