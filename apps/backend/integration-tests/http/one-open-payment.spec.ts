import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { resetBkashTokens } from "../../src/lib/payments/bkash";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, seedStore } from "../../src/lib/seed-store";
import { BKASH_KEYS, mockBkash } from "../helpers/bkash-mock";
import { loadAllClients } from "../helpers/clients";
import { gatewayCart } from "../helpers/gateway-cart";
import { mockSslcommerz, SSL_KEYS } from "../helpers/sslcommerz-mock";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Only one payment can be open for a cart, and its amount is the cart's total, also when two
// requests arrive together (issue 1999, `inTurn` in src/lib/cart-owner.ts). Both gateways are mocks
// on this machine: no request leaves the test.

const SSL_PROVIDER = "pp_sslcommerz_default";
const BKASH_PROVIDER = "pp_bkash_default";
const [client] = loadAllClients();

medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    describe("one open payment per cart (issue 1999)", () => {
      let container: MedusaContainer;
      let ssl: Awaited<ReturnType<typeof mockSslcommerz>>;
      let bkash: Awaited<ReturnType<typeof mockBkash>>;
      let owner: { authorization: string };

      beforeEach(async () => {
        container = getContainer();
        ssl = await mockSslcommerz();
        bkash = await mockBkash();
        resetBkashTokens();
        resetRateLimits();
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        await seedStore(container, client!);
      });
      afterEach(async () => {
        await bkash.close();
        await ssl.close();
        jest.restoreAllMocks();
      });

      const switchOn = async (gateway: "sslcommerz" | "bkash") => {
        const keys = gateway === "bkash" ? BKASH_KEYS : SSL_KEYS;
        await api.post(
          `/admin/integrations/${gateway}`,
          { values: { enabled: "on", mode: "sandbox", ...keys } },
          { headers: owner },
        );
      };
      const openCart = () => gatewayCart(api, container);

      it("the order fails after the money was taken, and there is no entry for staff: read from the payment", async () => {
        await switchOn("sslcommerz");
        const cart = await openCart();
        await cart.startPayment(SSL_PROVIDER);
        const { data } = await cart.session();
        ssl.attempt(data.ref, { status: "VALID", amount: data.amount });
        jest
          .spyOn(container.resolve(Modules.ORDER), "addOrderTransactions")
          .mockRejectedValueOnce(new Error("order could not be saved"));
        const audit = container.resolve(AUDIT_LOG_MODULE) as unknown as {
          createAuditEntries: (...args: unknown[]) => Promise<unknown>;
        };
        const failing = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValue(new Error("the log could not be written"));
        expect((await cart.complete()).type).toBe("refused");
        failing.mockRestore();
        expect(
          await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "payment.refund_needed" }),
        ).toEqual([]);
        expect([await cart.ask(), await cart.cancel()]).toEqual(["settled", "paid"]);

        // Also when the unpaid payment that Medusa opened instead is gone.
        await container.resolve(Modules.PAYMENT).deletePaymentSession((await cart.session()).id);
        for (const provider of [SSL_PROVIDER, COD_PROVIDER]) {
          const res = await cart.startPayment(provider);
          expect([res.status, res.data.code]).toEqual([409, "cart_paying"]);
        }
        expect((await cart.complete()).type).toBe("refused");
        expect(await container.resolve(Modules.ORDER).listOrders({})).toEqual([]);
      });

      describe.each(["sslcommerz", "bkash"] as const)(
        "%s: two requests for one cart at the same moment",
        (gateway) => {
          const provider = gateway === "bkash" ? BKASH_PROVIDER : SSL_PROVIDER;
          beforeEach(() => switchOn(gateway));

          /** The cart's total and its payment sessions. */
          const look = async (cartId: string) => {
            const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
              entity: "cart",
              fields: [
                "total",
                "items.id",
                "payment_collection.amount",
                "payment_collection.payment_sessions.id",
                "payment_collection.payment_sessions.amount",
                "payment_collection.payment_sessions.data",
              ],
              filters: { id: cartId },
            });
            const cart = JSON.parse(JSON.stringify(data[0])) as {
              total: number;
              items: { id: string }[];
              payment_collection: {
                amount: number;
                payment_sessions: { id: string; amount: number; data: { amount: string } }[];
              };
            };
            return { ...cart, sessions: cart.payment_collection.payment_sessions };
          };
          /** Both requests, the second one a little later, in either order. */
          const DELAYS = [0, 10, 30, 60, 120];
          type Answer = { status: number; data: unknown };
          const later = async <T>(ms: number, send: () => Promise<T>) => {
            await new Promise((resolve) => setTimeout(resolve, ms));
            return send();
          };
          const open = { status: 409, data: { code: "cart_payment_open" } };

          it("two starts: one payment, and the other request is told", async () => {
            for (const ms of DELAYS) {
              const cart = await openCart();
              const both = await Promise.all([
                cart.startPayment(provider),
                later(ms, () => cart.startPayment(provider)),
              ]);
              expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
              expect(both.find((r) => r.status === 409)).toMatchObject(open);
              expect((await look(cart.cartId)).sessions).toHaveLength(1);
            }
          });

          it("a change and a start: the payment is for the total the cart then has", async () => {
            for (const ms of [...DELAYS, ...DELAYS.map((d) => -d)]) {
              const cart = await openCart();
              const line = (await look(cart.cartId)).items[0]!.id;
              const [change, start] = await Promise.all([
                later<Answer>(Math.max(0, -ms), () =>
                  api.post(
                    `/store/carts/${cart.cartId}/line-items/${line}`,
                    { quantity: 2 },
                    { headers: cart.headers, validateStatus: () => true },
                  ),
                ),
                later<Answer>(Math.max(0, ms), () => cart.startPayment(provider)),
              ]);
              expect(start.status).toBe(200);
              if (change.status !== 200) expect(change).toMatchObject(open);
              const { total, payment_collection, sessions } = await look(cart.cartId);
              expect(sessions).toHaveLength(1);
              expect(payment_collection.amount).toBe(total);
              expect(sessions[0]!.amount).toBe(total);
              expect(Number(sessions[0]!.data.amount)).toBe(total);
              // The change that was answered with success is in the cart, a refused one is not.
              expect(total > 10_000).toBe(change.status === 200);
            }
          });

          it("a cash order and a start: the order or the payment, and the other is told", async () => {
            for (const ms of [...DELAYS, ...DELAYS.map((d) => -d)]) {
              const cart = await openCart();
              expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
              const [order, start] = await Promise.all([
                later<Answer>(Math.max(0, -ms), () =>
                  api.post(
                    `/store/carts/${cart.cartId}/complete`,
                    {},
                    { headers: cart.headers, validateStatus: () => true },
                  ),
                ),
                later<Answer>(Math.max(0, ms), () => cart.startPayment(provider)),
              ]);
              const { sessions } = await look(cart.cartId);
              expect(sessions).toHaveLength(1);
              const online = (await cart.session()).provider_id === provider;
              if (order.status === 200) {
                expect(order.data).toMatchObject({ type: "order" });
                expect(start).toMatchObject({ status: 409, data: { code: "cart_ordered" } });
                expect(online).toBe(false);
              } else {
                // Waited for its turn, or arrived after the start: then the gateway was asked.
                expect([400, 409]).toContain(order.status);
                if (order.status === 409) expect(order).toMatchObject(open);
                expect(start.status).toBe(200);
                expect(online).toBe(true);
              }
            }
          });

          it("a start and a cancel: what is cancelled is gone, what is open started after it", async () => {
            for (const ms of [...DELAYS, ...DELAYS.map((d) => -d)]) {
              const cart = await openCart();
              const ended: string[] = [];
              const [cancelled, start] = await Promise.all([
                later(Math.max(0, -ms), cart.cancel).finally(() => ended.push("cancel")),
                later<Answer>(Math.max(0, ms), () => cart.startPayment(provider)).finally(() =>
                  ended.push("start"),
                ),
              ]);
              expect(cancelled).toBe("cancelled");
              expect(start.status).toBe(200);
              const { total, payment_collection, sessions } = await look(cart.cartId);
              expect(payment_collection.amount).toBe(total);
              // Whichever had the second turn decides.
              expect(sessions).toHaveLength(ended[1] === "start" ? 1 : 0);
            }
          });
        },
      );

      describe("placing a cash order and starting a payment, one waiting for the other", () => {
        beforeEach(() => switchOn("sslcommerz"));
        /** Runs `then` while the first call of a module's method is going on. */
        const during = (key: string, method: string, then: () => void) => {
          const service = container.resolve(key) as Record<string, (...a: unknown[]) => unknown>;
          const original = service[method]!.bind(service);
          let done = false;
          jest.spyOn(service, method).mockImplementation(async (...args: unknown[]) => {
            if (!done) {
              done = true;
              then();
              await new Promise((resolve) => setTimeout(resolve, 1_000));
            }
            return original(...args);
          });
        };
        const order = (cart: Awaited<ReturnType<typeof openCart>>) =>
          api.post(
            `/store/carts/${cart.cartId}/complete`,
            {},
            { headers: cart.headers, validateStatus: () => true },
          );

        it("the order came first: the payment is told that the cart is ordered", async () => {
          const cart = await openCart();
          await cart.startPayment(COD_PROVIDER);
          let start: ReturnType<typeof cart.startPayment> | undefined;
          during(Modules.ORDER, "createOrders", () => (start = cart.startPayment(SSL_PROVIDER)));
          expect((await order(cart)).data.type).toBe("order");
          expect(await start).toMatchObject({ status: 409, data: { code: "cart_ordered" } });
          expect((await cart.session()).provider_id).toBe(COD_PROVIDER);
          // Later too, from a page that is still open.
          expect((await cart.startPayment(SSL_PROVIDER)).data.code).toBe("cart_ordered");
          expect(ssl.state.sessions.size).toBe(0);
        });

        it("the order is there but the cart is not marked as ordered: the same answer", async () => {
          const cart = await openCart();
          await cart.startPayment(COD_PROVIDER);
          expect((await order(cart)).data.type).toBe("order");
          // As after a stop of the server in between.
          await container
            .resolve(Modules.CART)
            .updateCarts(cart.cartId, { completed_at: null } as never);
          expect((await cart.startPayment(SSL_PROVIDER)).data.code).toBe("cart_ordered");
          expect(ssl.state.sessions.size).toBe(0);
        });

        it("the order is linked only to the payment collection yet: the same answer", async () => {
          const cart = await openCart();
          await cart.startPayment(COD_PROVIDER);
          expect((await order(cart)).data.type).toBe("order");
          // As after a stop of the server between the order's two links.
          await container
            .resolve(Modules.CART)
            .updateCarts(cart.cartId, { completed_at: null } as never);
          const { rowCount } = await container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw("delete from order_cart where cart_id = ?", [cart.cartId]);
          expect(rowCount).toBe(1);
          for (const provider of [SSL_PROVIDER, COD_PROVIDER]) {
            const res = await cart.startPayment(provider);
            expect([res.status, res.data.code]).toEqual([409, "cart_ordered"]);
          }
          expect(ssl.state.sessions.size).toBe(0);
        });

        it("the payment came first: the order is told that a payment is open", async () => {
          const cart = await openCart();
          await cart.startPayment(COD_PROVIDER);
          let placing: ReturnType<typeof order> | undefined;
          during(Modules.PAYMENT, "createPaymentSession", () => (placing = order(cart)));
          expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
          expect(await placing).toMatchObject({ status: 409, data: { code: "cart_payment_open" } });
          const orders = await container.resolve(Modules.ORDER).listOrders({});
          expect(orders).toEqual([]);
          expect((await cart.session()).status).toBe("pending");
        });

        it("a cash order on its own gets its turn at once, and gives it back", async () => {
          const cart = await openCart();
          await cart.startPayment(COD_PROVIDER);
          const locking = container.resolve(Modules.LOCKING);
          const execute = locking.execute.bind(locking);
          const waited: number[] = [];
          jest.spyOn(locking, "execute").mockImplementation(async (keys, job, args) => {
            const at = Date.now();
            return execute(
              keys,
              async () => {
                if (keys === `cart-payment:${cart.cartId}`) waited.push(Date.now() - at);
                return job();
              },
              args,
            );
          });
          expect((await order(cart)).data.type).toBe("order");
          expect((await order(cart)).data.type).toBe("order"); // asked again: the same order
          expect(waited).toHaveLength(1);
          expect(waited[0]).toBeLessThan(100);
          // Free again: this would wait for a second at most.
          await execute(`cart-payment:${cart.cartId}`, async () => undefined, { timeout: 1 });
        });
      });
    });
  },
});
