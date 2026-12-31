import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { newCustomer } from "../helpers/customer";
import {
  SSL_PROVIDER,
  BKASH_PROVIDER,
  SSL_KEYS,
  BKASH_KEYS,
  clients,
  onlinePaymentShop,
  type OnlinePaymentShop,
} from "../helpers/online-payments";

jest.setTimeout(180 * 1000);

// The cart while its online payment is open: for its shopper, and after the sign-in ended.
// Both gateways are mocks (helpers/online-payments.ts): no request leaves the test.

medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    describe("online payments: the cart while one is open", () => {
      const shop = onlinePaymentShop({ api, getContainer });
      const { switchOn, openCart, orderPayment } = shop;
      let container: MedusaContainer;
      let gw: OnlinePaymentShop["gw"];
      let logged: OnlinePaymentShop["logged"];
      let owner: OnlinePaymentShop["owner"];
      beforeEach(() => {
        ({ container, gw, logged, owner } = shop.now());
      });

      describe("the shopper's own cart while a payment is open (issue 1887)", () => {
        const PROVIDERS = { sslcommerz: SSL_PROVIDER, bkash: BKASH_PROVIDER };
        const KEYS = { sslcommerz: SSL_KEYS, bkash: BKASH_KEYS };
        type Gateway = keyof typeof PROVIDERS;
        const OPEN = {
          type: "not_allowed",
          code: "cart_payment_open",
          message: "An online payment for this cart is open.",
        };

        /** A guest's or a signed-in customer's cart with a payment open at the gateway. */
        async function paying(gateway: Gateway, who: "guest" | "account" = "guest") {
          await switchOn(gateway, KEYS[gateway]);
          const { publishableKey } = await seedStore(container, clients[0]!);
          const pk = { "x-publishable-api-key": publishableKey };
          const signedIn =
            who === "account" ? (await newCustomer(api, pk, "owner@example.test")).headers : {};
          const cart = await openCart(DELIVERY_DHAKA, clients[0]!, signedIn);
          expect((await cart.startPayment(PROVIDERS[gateway])).status).toBe(200);
          const state = async () => {
            const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
              entity: "cart",
              fields: [
                "email",
                "total",
                "customer.id",
                "items.id",
                "items.quantity",
                "shipping_methods.id",
                "shipping_address.city",
                "payment_collection.payment_sessions.id",
              ],
              filters: { id: cart.cartId },
            });
            return JSON.parse(JSON.stringify(data[0])) as {
              items: { id: string }[];
              shipping_methods: { id: string }[];
            };
          };
          /** The shopper finishes the payment on the gateway's page. */
          const pay = async () => {
            const { ref, amount, payment_id } = (await cart.session()).data;
            if (gateway === "bkash") gw.bkash.get(payment_id!)!.approved = true;
            else gw.sslRows.set(ref!, [{ status: "VALID", amount: amount! }]);
          };
          return { ...cart, state, pay };
        }
        const audited = async (action: string) => {
          const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
            raw: (sql: string, b: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
          };
          return (await pg.raw(`select * from audit_entry where action = ?`, [action])).rows;
        };

        it.each([
          ["guest", "sslcommerz"],
          ["account", "sslcommerz"],
          ["guest", "bkash"],
          ["account", "bkash"],
        ] as const)(
          "%s, %s: nothing changes the cart; after the cancel everything does",
          async (who, gateway) => {
            const cart = await paying(gateway, who);
            const before = await cart.state();
            const line = before.items[0]!.id;
            const own = `/store/carts/${cart.cartId}`;
            const changes: [string, string, object?][] = [
              ["post", own, { email: "other@example.test" }],
              ["post", `${own}/`, { email: "other@example.test" }],
              ["post", `${own}/line-items`, { variant_id: cart.variantId, quantity: 1 }],
              ["post", `${own}/line-items/${line}`, { quantity: 3 }],
              ["delete", `${own}/line-items/${line}`],
              ["post", `${own}/coupon`, { code: "SAVE10" }],
              ["delete", `${own}/coupon`],
              ["post", `${own}/shipping-methods`, { option_id: "so_x" }],
              ["post", `${own}/customer`],
              ["post", `${own}/prices`, {}],
              ["post", `${own}/packages`, {}],
              ["delete", `${own}/packages/pkg_12345678`],
              ["post", "/store/payment-collections", { cart_id: cart.cartId }],
              [
                "post",
                `/store/payment-collections/${cart.collectionId}/payment-sessions`,
                { provider_id: COD_PROVIDER },
              ],
            ];
            if (who === "account") {
              // Refused for the cart, before the quotation is looked for.
              changes.push([
                "post",
                "/store/customers/me/quotations/quo_x/accept",
                { cart_id: cart.cartId },
              ]);
            }
            const send = ([method, url, data]: (typeof changes)[number]) =>
              api.request({
                method,
                url,
                data: data ?? {},
                headers: cart.headers,
                validateStatus: () => true,
              });
            for (const change of changes) {
              const res = await send(change);
              expect([change[0], change[1], res.status, res.data]).toEqual([
                change[0],
                change[1],
                409,
                OPEN,
              ]);
            }
            // The customer is no field of a cart update, with or without a payment.
            expect((await send(["post", own, { customer_id: "cus_other" }])).status).toBe(400);
            expect(await cart.state()).toEqual(before);
            expect((await api.get(own, { headers: cart.headers })).status).toBe(200);

            expect(await cart.cancel()).toBe("cancelled");
            expect(await cart.cancel()).toBe("cancelled"); // pressed twice
            expect(await cart.session()).toBeUndefined();
            expect((await send(changes[3]!)).status).toBe(200);
            // Kept for staff, with the cart and without anything about the person.
            const [entry, ...more] = await audited("payment.cancelled_by_shopper");
            expect(more).toEqual([]);
            expect(entry!.after).toEqual({
              gateway,
              reference: expect.any(String),
              amount: cart.total,
              cart_id: cart.cartId,
            });

            expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
            // Cash on delivery holds nothing.
            expect((await send(["post", own, { email: "new@example.test" }])).status).toBe(200);
          },
        );

        it.each(["sslcommerz", "bkash"] as const)(
          "%s: a guest signs in while the payment is open: the cart stays a guest's, and so does its order",
          async (gateway) => {
            const cart = await paying(gateway);
            const before = await cart.state();
            const own = `/store/carts/${cart.cartId}`;
            // An account with the very email of the cart, made while the payment is open.
            const me = await newCustomer(api, cart.headers, "shopper@example.test");
            const as = { headers: me.headers, validateStatus: () => true };
            for (const [path, body] of [
              ["/customer", {}],
              ["", { email: "me@example.test" }],
            ] as const) {
              const res = await api.post(own + path, body, as);
              expect([path, res.status, res.data]).toEqual([path, 409, OPEN]);
            }
            expect(await cart.state()).toEqual(before);

            await cart.pay();
            const done = await api.post(`${own}/complete`, {}, as);
            expect([done.status, done.data.type]).toEqual([200, "order"]);
            const { id, display_id } = done.data.order;
            // The confirmation opens it with the order's token, and it can be tracked.
            const shown = await api.get(`/store/orders/${id}`, {
              ...as,
              headers: { ...me.headers, "x-order-token": done.data.order_token },
            });
            expect(shown.status).toBe(200);
            const found = await api.post(
              "/store/orders/lookup",
              { display_id, phone: "01700000000" },
              as,
            );
            expect(found.status).toBe(200);
            // The account does not list it, although the email is the same.
            expect((await api.get("/store/orders", as)).data.orders).toEqual([]);
            expect((await api.get(`/store/orders/${id}`, as)).status).toBe(404);
          },
        );

        it("the payment ended without success: signing in takes the cart over", async () => {
          const cart = await paying("sslcommerz");
          const me = await newCustomer(api, cart.headers, "me@example.test");
          const take = () =>
            api.post(
              `/store/carts/${cart.cartId}/customer`,
              {},
              { headers: me.headers, validateStatus: () => true },
            );
          expect((await take()).status).toBe(409);
          expect(await cart.cancel()).toBe("cancelled");
          expect((await take()).status).toBe(200);
          expect(await cart.state()).toMatchObject({
            email: "me@example.test",
            customer: { id: me.id },
          });
        });

        it("already paid at SSLCOMMERZ: the cancel changes nothing, and the cart becomes the order", async () => {
          const cart = await paying("sslcommerz");
          await cart.pay();
          expect(await cart.cancel()).toBe("paid");
          expect((await cart.session()).status).toBe("pending");
          const done = await cart.complete();
          expect(done.type).toBe("order");
          expect(await orderPayment(done.order!.id)).toHaveLength(1);
          expect(await cart.cancel()).toBe("paid");
          expect(await audited("payment.cancelled_by_shopper")).toEqual([]);
        });

        it.each(["sslcommerz", "bkash"] as const)(
          "%s, asked before the link to pay: only a question, and paid at once ends the link",
          async (gateway) => {
            const cart = await paying(gateway);
            expect(await cart.ask()).toBe("open");
            await cart.pay();
            // bKash takes the money only when the cart is completed: until then nothing was paid.
            expect(await cart.ask()).toBe(gateway === "bkash" ? "open" : "settled");
            expect([...gw.bkash.values()].map((p) => p.executed)).toEqual(
              gateway === "bkash" ? [0] : [],
            );
            expect((await cart.session()).status).toBe("pending");
            const done = await cart.complete();
            expect(done.type).toBe("order");
            expect(await orderPayment(done.order!.id)).toHaveLength(1);
            expect(await cart.ask()).toBe("settled");
            expect(await audited("payment.unanswered")).toEqual([]);
          },
        );

        it("asked before the link to pay, no answer: unknown, and staff find it once", async () => {
          const cart = await paying("sslcommerz");
          const { data } = await cart.session();
          gw.down = true;
          expect(await cart.ask()).toBe("unknown");
          expect(await cart.ask()).toBe("unknown");
          expect(await cart.cancel()).toBe("unknown");
          expect((await audited("payment.unanswered")).map((e) => e.after)).toEqual([
            {
              gateway: "sslcommerz",
              reference: data.ref,
              amount: cart.total,
              cart_id: cart.cartId,
            },
          ]);
          gw.down = false;
          expect(await cart.ask()).toBe("open");
        });

        it("asked before the link to pay: for whoever may read the cart, only the status, limited", async () => {
          const cart = await paying("sslcommerz", "account");
          const ask = async (headers: Record<string, string>) => {
            const path = `/store/carts/${cart.cartId}/open-payment`;
            const res = await api.get(path, { headers, validateStatus: () => true });
            return [res.status, res.data] as const;
          };
          const own = cart.headers as Record<string, string>;
          expect(await ask(own)).toEqual([200, { status: "open" }]);
          const guest = { "x-publishable-api-key": own["x-publishable-api-key"]! };
          expect(await ask(guest)).toEqual([
            409,
            {
              type: "not_allowed",
              code: "cart_paying",
              message: "A payment for this cart is in progress.",
            },
          ]);
          let last = 200;
          for (let i = 0; i < 30 && last === 200; i++) [last] = await ask(own);
          expect(last).toBe(429);
          // Only the question is limited: the payment still becomes the order.
          await cart.pay();
          expect((await cart.complete()).type).toBe("order");
        });

        it("the page and its button share one limit on asking whether it was paid (issue 2270)", async () => {
          const cart = await paying("sslcommerz");
          const complete = () =>
            api
              .post(
                `/store/carts/${cart.cartId}/complete`,
                {},
                { headers: cart.headers, validateStatus: () => true },
              )
              .then((r: { status: number }) => r.status);
          // As the storefront reads it from the cart: nobody could say.
          const read = async () => {
            const res = await api.get(`/store/carts/${cart.cartId}`, { headers: cart.headers });
            return res.data.cart.payment_collection.payment_sessions[0].data;
          };
          const { redirect_url } = await read();
          gw.down = true;
          expect(await complete()).toBe(400); // "not authorized with the provider"
          expect(await read()).toEqual({ redirect_url, no_answer: true });
          gw.down = false;
          for (let i = 1; i < 30; i++) expect(await complete()).toBe(400);
          expect(await read()).toEqual({ redirect_url });
          expect(await complete()).toBe(429);
          // Paid meanwhile: nothing is lost by the refusal, and another cart is not held up.
          await cart.pay();
          expect(await complete()).toBe(429);
          expect((await cart.session()).status).toBe("pending");
          const other = await paying("sslcommerz");
          await other.pay();
          expect((await other.complete()).type).toBe("order");
          resetRateLimits();
          expect((await cart.complete()).type).toBe("order");
        });

        it("asked before the link to pay: refused, or paid with another amount, is not open", async () => {
          for (const row of [
            { status: "FAILED", amount: "0.00" },
            { status: "VALID", amount: "10.00" },
          ]) {
            const cart = await paying("sslcommerz");
            gw.sslRows.set((await cart.session()).data.ref!, [row]);
            expect(await cart.ask()).toBe("settled");
          }
        });

        it("the gateway does not answer: nothing changes, and the shopper can try again", async () => {
          const cart = await paying("sslcommerz");
          gw.down = true;
          expect(await cart.cancel()).toBe("unknown");
          expect(await cart.cancel()).toBe("unknown"); // pressed again
          const { status, data } = await cart.session();
          expect(status).toBe("pending");
          // Staff find the payment, also when the shopper goes on with a new cart.
          const noted = await audited("payment.unanswered");
          expect(noted.map((e) => e.after)).toEqual([
            {
              gateway: "sslcommerz",
              reference: data.ref,
              amount: cart.total,
              cart_id: cart.cartId,
            },
          ]);
          gw.down = false;
          expect(await cart.cancel()).toBe("cancelled");
        });

        it("paid with another amount: the shopper is told and orders again, the staff entry stays", async () => {
          const cart = await paying("sslcommerz");
          const { ref } = (await cart.session()).data;
          gw.sslRows.set(ref!, [{ status: "VALID", amount: "10.00" }]);
          expect(await cart.cancel()).toBe("cancelled_paid");
          expect(await cart.session()).toBeUndefined();
          expect(await audited("payment.refund_needed")).toHaveLength(1);

          // The money is not of the new order, which is paid in cash.
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          const { order } = await cart.complete();
          const { notes, payments } = (
            await api.get("/admin/unsettled-payments", { headers: owner })
          ).data;
          expect(payments).toEqual([]);
          // Still open, by the earlier payment's reference; the new order is only named beside it.
          expect(notes).toMatchObject([
            {
              kind: "payment_not_saved",
              reference: ref,
              order: null,
              newer_order: { id: order!.id },
            },
          ]);
          // Nothing was sent back by the shop itself.
          expect(gw.requests.filter((r) => /refund/i.test(r.url))).toEqual([]);
        });

        it.each(["sslcommerz", "bkash"] as const)(
          "%s, a cancel and the shopper's return at once: an order or a free cart, never both",
          async (gateway) => {
            for (let i = 0; i < 4; i++) {
              const cart = await paying(gateway);
              await cart.pay();
              const both = [() => cart.cancel(), () => cart.complete()] as const;
              const [cancelled, done] = (await Promise.all(
                i % 2 ? [both[0](), both[1]()] : [both[1](), both[0]()].reverse(),
              )) as [string, { type: string }];
              const payment = gateway === "bkash" ? [...gw.bkash.values()].at(-1)! : null;
              if (done.type === "order") {
                expect(cancelled).toBe("paid");
              } else if (cancelled === "cancelled") {
                expect(await cart.session()).toBeUndefined();
                expect(payment?.executed).toBe(0); // only bKash can still say "not paid" here
              } else {
                // Asked first and paid already: the return finishes it.
                expect(cancelled).toBe("paid");
                expect((await cart.complete()).type).toBe("order");
              }
            }
          },
        );
      });

      describe("the customer's session ended while they were paying", () => {
        /** A signed-in customer's cart with a payment open at the gateway. */
        async function paying(provider: string) {
          const seeded = await seedStore(container, clients[0]!);
          const pk = { "x-publishable-api-key": seeded.publishableKey };
          const owner = await newCustomer(api, pk, "owner@example.test");
          const cart = await openCart(DELIVERY_DHAKA, clients[0]!, {
            authorization: owner.headers.authorization,
          });
          expect((await cart.startPayment(provider)).status).toBe(200);
          const as =
            (headers: Record<string, string>) =>
            (method: "get" | "post", path = "", body: object = {}) =>
              method === "get"
                ? api.get(`/store/carts/${cart.cartId}${path}`, {
                    headers,
                    validateStatus: () => true,
                  })
                : api.post(`/store/carts/${cart.cartId}${path}`, body, {
                    headers,
                    validateStatus: () => true,
                  });
          const ownOrders = async () =>
            (await api.get("/store/orders", { headers: owner.headers })).data.orders as {
              id: string;
            }[];
          return { ...cart, pk, guest: as(pk), as, ownOrders };
        }
        /** All that anybody but the customer is told once the order is there. */
        const RECEIVED = {
          type: "not_allowed",
          code: "cart_paid",
          message: "The payment for this cart was received.",
        };
        const paid = async (cart: { session: () => Promise<{ data: Record<string, string> }> }) => {
          const { ref, amount } = (await cart.session()).data;
          gw.sslRows.set(ref!, [{ status: "VALID", amount: amount! }]);
        };

        it("the cart is not swapped or changed, and the payment still becomes the customer's order", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await paying(SSL_PROVIDER);
          for (const [method, path, body] of [
            ["get", ""],
            ["post", ""],
            ["post", "/renew"],
            ["post", "/line-items", { variant_id: "variant_x", quantity: 1 }],
            ["get", "/payment-methods"],
          ] as const) {
            const res = await cart.guest(method, path, body);
            expect([path, res.status, res.data.code]).toEqual([path, 409, "cart_paying"]);
            expect(JSON.stringify(res.data)).not.toContain("example.test");
          }
          // Not paid yet: no order, and still the same cart.
          const early = await cart.guest("post", "/complete");
          expect(early.data.type).not.toBe("order");
          expect(JSON.stringify(early.data)).not.toContain("example.test");
          expect((await cart.guest("post", "/renew")).status).toBe(409);

          await paid(cart);
          const done = await cart.guest("post", "/complete");
          expect(done.data).toMatchObject({
            type: "order",
            order_token: expect.any(String),
            guest_return: true,
          });
          expect((await cart.ownOrders()).map((o) => o.id)).toEqual([done.data.order.id]);
          // Reload of the return page: the same order.
          const again = await cart.guest("post", "/complete");
          expect(again.data.order.id).toBe(done.data.order.id);
        });

        it("another customer on the browser: it completes for the one who paid, and shows nothing", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const other = await paying(SSL_PROVIDER);
          await paid(other);
          const b = await newCustomer(api, other.pk, "other@example.test");
          const refused = await other.as(b.headers)("post", "/complete");
          expect([refused.status, JSON.stringify(refused.data)]).toEqual([
            409,
            expect.not.stringMatching(/example\.test|order_|Shopper/),
          ]);
          expect(await other.ownOrders()).toHaveLength(1);
        });

        it("an old payment completes for the customer; a guest is told nothing", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await paying(SSL_PROVIDER);
          await paid(cart);
          await container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw("update payment_session set created_at = now() - interval '61 minutes'");
          const late = await cart.guest("post", "/complete");
          expect([late.status, late.data]).toEqual([409, RECEIVED]);
          expect(await cart.ownOrders()).toHaveLength(1);
          expect((await cart.guest("get")).data).toEqual(RECEIVED);
        });

        it("a payment nobody finished: after an hour a new cart; paid late, it is the customer's order", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await paying(SSL_PROVIDER);
          const startedAgo = (minutes: number) =>
            container
              .resolve(ContainerRegistrationKeys.PG_CONNECTION)
              .raw(`update payment_session set created_at = now() - interval '${minutes} minutes'`);
          await startedAgo(58);
          expect((await cart.guest("post", "/renew")).data.code).toBe("cart_paying");

          await startedAgo(61);
          expect((await cart.guest("get")).data.code).toBe("cart_not_yours");
          // The gateway knows of no payment: asking it changes nothing, and it does not hold the cart.
          expect((await cart.guest("post", "/complete")).data.type).not.toBe("order");
          expect((await cart.session()).status).toBe("pending");
          const renewed = await cart.guest("post", "/renew");
          expect(renewed.status).toBe(200);

          await paid(cart);
          const late = await cart.guest("post", "/complete");
          expect([late.status, late.data]).toEqual([409, RECEIVED]);
          expect(await cart.ownOrders()).toHaveLength(1);
          // The new cart is untouched by it, and still the guest's.
          const mine = await api.get(`/store/carts/${renewed.data.cart_id}`, {
            headers: cart.pk,
          });
          expect(mine.data.cart).toMatchObject({ email: null, completed_at: null });
          expect(mine.data.cart.items).toHaveLength(1);
        });

        describe("started 61 minutes ago and never finished: the gateway is asked before a new cart", () => {
          const old = async () => {
            await switchOn("sslcommerz", SSL_KEYS);
            const cart = await paying(SSL_PROVIDER);
            await container
              .resolve(ContainerRegistrationKeys.PG_CONNECTION)
              .raw("update payment_session set created_at = now() - interval '61 minutes'");
            return { ...cart, ref: (await cart.session()).data.ref! };
          };
          const asked = () => gw.requests.filter((r) => r.url.includes("merchantTransID")).length;

          it("paid: the order is the customer's, there is no new cart, and the shopper is told", async () => {
            const cart = await old();
            await paid(cart);
            const both = await Promise.all([
              cart.guest("post", "/renew"),
              cart.guest("post", "/renew"),
            ]);
            for (const res of both) expect([res.status, res.data]).toEqual([409, RECEIVED]);
            expect(asked()).toBe(1);
            expect(await cart.ownOrders()).toHaveLength(1);
            // Every later request says the same, so the shopper hears it whichever page asked.
            expect((await cart.guest("get")).data).toEqual(RECEIVED);
            const b = await newCustomer(api, cart.pk, "other@example.test");
            expect((await cart.as(b.headers)("post", "/renew")).data).toEqual(RECEIVED);
            expect(await cart.ownOrders()).toHaveLength(1);
          });

          it("not paid: a new cart; two calls at once ask once and get the same one", async () => {
            const cart = await old();
            const both = await Promise.all([
              cart.guest("post", "/renew"),
              cart.guest("post", "/renew"),
            ]);
            expect(both.map((r) => r.status)).toEqual([200, 200]);
            expect(both[0]!.data.cart_id).not.toBe(cart.cartId);
            expect(both[1]!.data.cart_id).toBe(both[0]!.data.cart_id);
            expect(asked()).toBe(1);
            expect(await cart.ownOrders()).toHaveLength(0);
            expect(logged().join("\n")).not.toContain("could not be checked");
          });

          /** The cart's product becomes a tracked one with nothing left: no order can be placed. */
          const soldOut = async (cart: { variantId: string; locationId: string }) => {
            const inventory = container.resolve(Modules.INVENTORY);
            const [item] = await inventory.createInventoryItems([{ sku: "GONE" }]);
            await inventory.createInventoryLevels([
              { inventory_item_id: item!.id, location_id: cart.locationId, stocked_quantity: 0 },
            ]);
            await container.resolve(ContainerRegistrationKeys.LINK).create({
              [Modules.PRODUCT]: { variant_id: cart.variantId },
              [Modules.INVENTORY]: { inventory_item_id: item!.id },
              data: { required_quantity: 1 },
            });
            await container
              .resolve(Modules.PRODUCT)
              .updateProductVariants(cart.variantId, { manage_inventory: true });
          };

          it("paid, and sold out meanwhile: the order is the customer's all the same (issue 1820)", async () => {
            const cart = await old();
            await paid(cart);
            await soldOut(cart);
            expect((await cart.guest("post", "/renew")).data).toEqual(RECEIVED);
            expect(await cart.ownOrders()).toHaveLength(1);
          });

          it("paid, but the order cannot be placed: no new cart, and staff get the reference", async () => {
            const cart = await old();
            await paid(cart);
            // No delivery option any more: a reason of another kind than the stock.
            await container
              .resolve(ContainerRegistrationKeys.PG_CONNECTION)
              .raw("update cart_shipping_method set deleted_at = now()");
            const res = await cart.guest("post", "/renew");
            expect([res.status, res.data.code]).toEqual([409, "cart_paying"]);
            expect(await cart.ownOrders()).toHaveLength(0);
            const line = logged().find((l) => l.includes("COULD NOT BE PLACED"));
            expect(line).toContain(`reference ${cart.ref}: call the customer`);
            // Why: the step and the kind of error, not its text.
            expect(logged().find((l) => l.includes("not placed as an order"))).toMatch(
              new RegExp(`reference ${cart.ref}, failed: [\\w-]+ \\(\\w+\\)$`),
            );
            expect(logged().join("\n")).not.toMatch(/example\.test|Shopper|01700000000/);
          });

          it("not paid, and the order could not be placed anyway: a new cart, nothing for staff", async () => {
            const cart = await old();
            await soldOut(cart);
            expect((await cart.guest("post", "/renew")).status).toBe(200);
            expect(logged().join("\n")).not.toMatch(/COULD NOT BE PLACED|could not be checked/);
          });

          it("bKash, approved but never confirmed: only asked, so no money is taken for no order", async () => {
            await switchOn("bkash", BKASH_KEYS);
            const cart = await paying(BKASH_PROVIDER);
            const [payment] = [...gw.bkash.values()];
            payment!.approved = true;
            await soldOut(cart);
            await container
              .resolve(ContainerRegistrationKeys.PG_CONNECTION)
              .raw("update payment_session set created_at = now() - interval '61 minutes'");
            expect((await cart.guest("post", "/renew")).status).toBe(200);
            expect(payment!.executed).toBe(0);
          });

          it("the gateway cannot be reached: a new cart, and staff get the reference", async () => {
            const cart = await old();
            gw.down = true;
            expect((await cart.guest("post", "/renew")).status).toBe(200);
            const line = logged().find((l) => l.includes("could not be checked"));
            expect(line).toContain(`reference ${cart.ref}: check the merchant panel`);
            expect(line).not.toMatch(/example\.test|Shopper|01700000000/);
          });

          it("the gateway is slow: the shopper does not wait for it, and a late yes is still the order", async () => {
            const cart = await old();
            await paid(cart);
            let answer = () => {};
            gw.slow = new Promise((r) => (answer = r));
            const start = Date.now();
            const both = await Promise.all([
              cart.guest("post", "/renew"),
              cart.guest("post", "/renew"),
            ]);
            expect(Date.now() - start).toBeLessThan(15_000);
            expect(both.map((r) => r.status)).toEqual([200, 200]);
            expect(both[1]!.data.cart_id).toBe(both[0]!.data.cart_id);
            expect(asked()).toBe(1);
            expect(logged().some((l) => l.includes(`checked, reference ${cart.ref}`))).toBe(true);

            answer();
            for (let i = 0; i < 40 && !(await cart.ownOrders()).length; i++) {
              await new Promise((r) => setTimeout(r, 500));
            }
            expect(await cart.ownOrders()).toHaveLength(1);
          });
        });

        it("the gateway said no: the products go on in a new cart", async () => {
          await switchOn("bkash", BKASH_KEYS);
          const cart = await paying(BKASH_PROVIDER);
          expect((await cart.guest("post", "/renew")).status).toBe(409);
          expect((await cart.guest("post", "/complete")).data.type).not.toBe("order");
          expect((await cart.session()).status).toBe("error");
          const renewed = await cart.guest("post", "/renew");
          expect(renewed.status).toBe(200);
          expect(renewed.data.cart_id).not.toBe(cart.cartId);
          expect(await cart.ownOrders()).toHaveLength(0);
        });
      });
    });
  },
});
