import type { EventEmitter } from "node:events";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import runJob from "../../src/jobs/unfinished-orders";
import { resetBkashTokens } from "../../src/lib/payments/bkash";
import { countForOrder } from "../../src/lib/payments/count-for-order";
import {
  announceCountedOrder,
  finishPaidOrder,
  finishPaidOrders,
  savePaymentForOrder,
} from "../../src/lib/payments/finish-paid-order";
import { tellRefundNeeded } from "../../src/lib/payments/refund-needed";
import { recordAudit } from "../../src/lib/audit/record";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, seedStore } from "../../src/lib/seed-store";
import { tidyUpUnfinished } from "../../src/lib/unfinished-orders";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { BKASH_KEYS, mockBkash } from "../helpers/bkash-mock";
import { loadAllClients } from "../helpers/clients";
import { withConnectionsLeft } from "../helpers/connections";
import { gatewayCart, orderPayments } from "../helpers/gateway-cart";
import { orderNumbers } from "../helpers/order-numbers";
import { mockSslcommerz, SSL_KEYS } from "../helpers/sslcommerz-mock";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const BKASH = "pp_bkash_default";
const SSL = "pp_sslcommerz_default";
const later = (min = 20) => new Date(Date.now() + min * 60_000);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

// The checkout stopped after it made the order and before it saved the online payment (issue 2119).
medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    describe("a paid order whose checkout stopped halfway (issue 2119)", () => {
      let container: MedusaContainer;
      let owner: { authorization: string };
      let bk: Awaited<ReturnType<typeof mockBkash>>;
      let ssl: Awaited<ReturnType<typeof mockSslcommerz>>;
      /** The one of the test: both take over fetch, so only one can run. */
      let mock: { close: () => Promise<void> } | undefined;
      /** The orders the repair sent `order.placed` for; a checkout keeps its own until it ends. */
      let placed: string[];
      /** Listeners at work, of `order.placed` above all. */
      const listening = new Set<Promise<unknown>>();

      beforeAll(() => {
        const { eventEmitter_: bus } = getContainer().resolve(Modules.EVENT_BUS) as unknown as {
          eventEmitter_: EventEmitter;
        };
        for (const name of bus.eventNames()) {
          for (const listener of bus.listeners(name)) {
            bus.off(name, listener as () => void);
            bus.on(name, (...a) => {
              const run = Promise.resolve(listener(...a)).finally(() => listening.delete(run));
              listening.add(run);
            });
          }
        }
      });
      beforeEach(async () => {
        container = getContainer();
        resetBkashTokens();
        resetRateLimits();
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        placed = [];
        const bus = container.resolve(Modules.EVENT_BUS);
        const emit = bus.emit.bind(bus);
        jest.spyOn(bus, "emit").mockImplementation((async (...a: Parameters<typeof emit>) => {
          for (const e of [a[0]].flat() as {
            name: string;
            data: { id: string };
            metadata?: { eventGroupId?: string };
          }[]) {
            if (e.name === "order.placed" && !e.metadata?.eventGroupId) placed.push(e.data.id);
          }
          return emit(...a);
        }) as never);
      });
      afterEach(async () => {
        // The next test gets a new database: a listener still at work would lose its connection,
        // and that test could get it.
        await wait(20);
        while (listening.size) await Promise.all(listening);
        jest.restoreAllMocks();
        await mock?.close();
        mock = undefined;
      });

      const rows = async (sql: string, ...bindings: string[]) =>
        (await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(sql, bindings))
          .rows as Record<string, string>[];
      const audit = () => container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
      const actions = async () =>
        (await audit().listAuditEntries({}, { order: { created_at: "ASC" } }))
          .map((e) => e.action)
          .filter((a) => /^(order|payment)\./.test(a));

      /**
       * The server stops while the checkout does `method` (`after`: once that is done). The running
       * checkout never goes on and undoes nothing; its connection and its lock end.
       */
      async function stopAt(
        cart: { cartId: string; headers: Record<string, string> },
        target: object,
        method: string,
        after = false,
      ) {
        const t = target as Record<string, (...a: unknown[]) => Promise<unknown>>;
        const real = t[method]!.bind(target);
        let reached = () => {};
        const there = new Promise<void>((done) => (reached = done));
        const spy = jest.spyOn(t, method).mockImplementation(async (...a: unknown[]) => {
          if (after) await real(...a);
          reached();
          return new Promise(() => {});
        });
        const connection = new AbortController();
        void api
          .post(
            `/store/carts/${cart.cartId}/complete`,
            {},
            { headers: cart.headers, signal: connection.signal },
          )
          .catch(() => {});
        await there;
        await wait(300); // the steps beside it end
        spy.mockRestore();
        // Left open, it would also keep the test server from closing.
        connection.abort();
        await container.resolve(Modules.LOCKING).releaseAll();
        expect(placed).toEqual([]);
      }

      /** What asks the gateways. */
      const provider = () =>
        (container.resolve(Modules.PAYMENT) as unknown as { paymentProviderService_: object })
          .paymentProviderService_;

      async function open(gateway: "bkash" | "sslcommerz") {
        if (gateway === "bkash") mock = bk = await mockBkash();
        else mock = ssl = await mockSslcommerz();
        await seedStore(container, client!);
        const keys = gateway === "bkash" ? BKASH_KEYS : SSL_KEYS;
        await api.post(
          `/admin/integrations/${gateway}`,
          { values: { enabled: "on", mode: "sandbox", ...keys } },
          { headers: owner },
        );
        const cart = await gatewayCart(api, container);
        expect((await cart.startPayment(gateway === "bkash" ? BKASH : SSL)).status).toBe(200);
        const session = await cart.session();
        return {
          ...cart,
          sessionId: session.id,
          ref: session.data.ref as string,
          pay: (amount = cart.total) => {
            if (gateway === "bkash") bk.only().payment.approved = true;
            else ssl.attempt(session.data.ref, { status: "VALID", amount });
          },
        };
      }
      type Cart = Awaited<ReturnType<typeof open>>;

      /** The server stopped before it asked SSLCOMMERZ. */
      async function sslStopped() {
        const cart = await open("sslcommerz");
        await stopAt(cart, provider(), "authorizePayment");
        return cart;
      }
      const orderIds = async () => (await rows(`select id from "order"`)).map((r) => r.id!);

      /** One order with one payment, counted and announced once. */
      const finished = async (cart: Cart) => {
        const ids = await orderIds();
        expect(ids).toHaveLength(1);
        const payments = await orderPayments(container, ids[0]!);
        expect(payments).toHaveLength(1);
        expect(payments[0].captures).toHaveLength(1);
        expect(await rows(`select 1 from refund`)).toHaveLength(0);
        const counted = await rows(
          `select amount, reference from order_transaction where deleted_at is null`,
        );
        expect(counted.map((t) => [Number(t.amount).toFixed(2), t.reference])).toEqual([
          [cart.total, "capture"],
        ]);
        const { data } = await api.get(`/admin/orders/${ids[0]}`, { headers: owner });
        expect(data.order.payment_status).toBe("captured");
        expect(placed).toEqual(ids);
        expect(await actions()).toEqual(["order.late_payment_found", "order.finished_late"]);
        // A shop without the switch of issue 2271: both entries have the number.
        const [numbered] = await rows(`select display_id from "order"`);
        expect(Number(numbered!.display_id)).toBeGreaterThan(0);
        for (const { after } of await audit().listAuditEntries({ entity_id: ids[0]! })) {
          expect(after).toMatchObject({ order: numbered!.display_id });
        }
        expect(await finishPaidOrder(container, cart)).toBe("complete");
        return ids[0]!;
      };
      /** SSLCOMMERZ's message. Medusa answers at once and handles it some seconds later. */
      const messages = (cart: Cart) => {
        const payments = container.resolve(Modules.PAYMENT);
        const handled = jest.spyOn(payments, "getWebhookActionAndData");
        return async (nth: number) => {
          await api.post("/hooks/payment/sslcommerz_default", ssl.ipn(cart.ref, "VALID"), {
            headers: { "content-type": "application/x-www-form-urlencoded" },
          });
          for (let i = 0; handled.mock.calls.length < nth && i < 200; i++) await wait(100);
          expect(handled).toHaveBeenCalledTimes(nth);
          await handled.mock.results[nth - 1]!.value;
        };
      };
      const untouched = async () => {
        expect(await orderIds()).toHaveLength(1);
        expect(await rows(`select 1 from payment`)).toHaveLength(0);
        expect(placed).toEqual([]);
        expect(await actions()).toEqual([]);
      };
      const press = async (cart: Cart) =>
        (await api.post(`/store/carts/${cart.cartId}/complete`, {}, { headers: cart.headers }))
          .data;
      const runLater = () => finishPaidOrders(container, later().toISOString());

      it("bKash took the money: the next press shows the placed order, without a second execute", async () => {
        const cart = await open("bkash");
        cart.pay();
        await stopAt(cart, provider(), "authorizePayment", true);
        expect(bk.only().executes).toBe(1);
        const answer = await press(cart);
        expect(answer.type).toBe("order");
        expect(answer.order_progress).toBeUndefined();
        expect(await finished(cart)).toBe(answer.order.id);
        expect(bk.sent("/payment/execute")).toHaveLength(1);
        expect(bk.sent("/refund/payment/transaction")).toHaveLength(0);
        expect((await press(cart)).order.id).toBe(answer.order.id);
        expect(placed).toHaveLength(1);
      });

      it("SSLCOMMERZ's message finishes it; sent again it changes nothing", async () => {
        const cart = await sslStopped();
        cart.pay();
        const ipn = messages(cart);
        await ipn(1);
        await finished(cart);
        await ipn(2);
        await finished(cart);
      });

      it("the job finishes it once, also with two workers, but leaves a young one alone", async () => {
        const cart = await sslStopped();
        cart.pay();
        await runJob(container);
        await untouched();
        expect((await Promise.all([runLater(), runLater()])).sort()).toEqual([0, 1]);
        await finished(cart);
      });

      it("not paid, no answer, another amount: not placed; paid later it is", async () => {
        const cart = await sslStopped();
        expect(await finishPaidOrder(container, cart)).toBe("not_paid");
        expect((await press(cart)).order_progress).toBe("running");
        ssl.state.down = true;
        expect(await finishPaidOrder(container, cart)).toBe("unclear");
        ssl.state.down = false;
        cart.pay("10.00");
        expect(await finishPaidOrder(container, cart)).toBe("staff");
        await untouched();
        cart.pay();
        expect(
          await withConnectionsLeft(container, 1, () => finishPaidOrder(container, cart)),
        ).toBe("repaired");
        await finished(cart);
      });

      it("bKash, approved, and the server stopped before the execute: only asked, never confirmed", async () => {
        const cart = await open("bkash");
        cart.pay();
        await stopAt(cart, provider(), "authorizePayment");
        expect(await finishPaidOrder(container, cart)).toBe("not_paid");
        // An execute may have been sent: "not paid" is not certain any more.
        await rows(
          `update payment_session set data = data || '{"execute_sent_at": "2026-12-27"}'::jsonb`,
        );
        expect(await finishPaidOrder(container, cart)).toBe("unclear");
        expect(bk.only().executes).toBe(0);
        await untouched();
      });

      it("the server stopped after the payment was saved: the order counts it", async () => {
        const cart = await open("sslcommerz");
        cart.pay();
        await stopAt(cart, container.resolve(Modules.ORDER), "addOrderTransactions");
        expect(
          await withConnectionsLeft(container, 1, () => finishPaidOrder(container, cart)),
        ).toBe("repaired");
        await finished(cart);
      });

      it("an order without a number yet: the activity log never gets the one below 0 (issue 2271)", async () => {
        const numbers = orderNumbers(getContainer);
        await numbers.on();
        try {
          const cart = await sslStopped();
          const [id] = await orderIds();
          expect(await numbers.numberOf(id!)).toBeLessThan(0);
          await rows(
            `update "order" set metadata = '{"stock_short": [{"title": "Camera", "short": 1}]}'
              where id = ?`,
            id!,
          );
          cart.pay();
          expect(
            await withConnectionsLeft(container, 1, () => finishPaidOrder(container, cart)),
          ).toBe("repaired");
          await wait(20);
          while (listening.size) await Promise.all(listening);
          expect((await actions()).sort()).toEqual([
            "order.finished_late",
            "order.late_payment_found",
            "order.paid_without_stock",
          ]);
          for (const { action, after } of await audit().listAuditEntries({ entity_id: id! })) {
            expect([action, after]).toEqual([
              action,
              expect.objectContaining({ gateway: "sslcommerz" }),
            ]);
            expect(after).not.toHaveProperty("order");
          }
        } finally {
          await numbers.asBefore();
        }
      });

      it.each([
        ["authorizePaymentSession", Modules.PAYMENT],
        ["addOrderTransactions", Modules.ORDER],
        ["emit", Modules.EVENT_BUS],
      ])(
        "the repair is cut off at %s: the job ends it, and the order is announced",
        async (m, of) => {
          const cart = await sslStopped();
          cart.pay();
          const target = container.resolve(of) as unknown as Record<string, () => Promise<unknown>>;
          const real = target[m]!;
          target[m] = async () => {
            target[m] = real;
            throw new Error("the server stopped");
          };
          await expect(finishPaidOrder(container, cart)).rejects.toThrow("the server stopped");
          expect(placed).toEqual([]);
          expect(await actions()).toEqual(["order.late_payment_found"]);
          expect(await runLater()).toBe(1);
          await finished(cart);
        },
      );

      it("the checkout is still running: nothing is asked or changed", async () => {
        const cart = await sslStopped();
        cart.pay();
        const asked = ssl.requests.length;
        const locking = container.resolve(Modules.LOCKING);
        await locking.acquire(cart.cartId, { ownerId: "checkout", expire: 60 });
        expect(await finishPaidOrder(container, cart)).toBe("unclear");
        await locking.release(cart.cartId, { ownerId: "checkout" });
        expect(ssl.requests).toHaveLength(asked);
        await untouched();
      });

      it("staff were told to send the money back: it stays theirs", async () => {
        const cart = await sslStopped();
        cart.pay();
        await tellRefundNeeded({
          gateway: "sslcommerz",
          ref: cart.ref,
          reference: cart.ref,
          amount: cart.total,
        });
        expect(await finishPaidOrder(container, cart)).toBe("staff");
        expect(await runLater()).toBe(0);
        expect(await rows(`select 1 from payment`)).toHaveLength(0);
        expect(placed).toEqual([]);
      });

      it("a stop after the payment was saved: the job counts it and the order is announced", async () => {
        const cart = await open("sslcommerz");
        cart.pay();
        await stopAt(cart, container.resolve(Modules.ORDER), "addOrderTransactions");
        expect(await Promise.all([runLater(), runLater()])).toContain(1);
        await finished(cart);
        expect(await runLater()).toBe(0);
      });

      it.each(["still open", "saved"])(
        "an order with another total or none, its payment %s: staff decide, never a refund",
        async (state) => {
          const cart = await open("sslcommerz");
          cart.pay();
          await (state === "saved"
            ? stopAt(cart, container.resolve(Modules.ORDER), "addOrderTransactions")
            : stopAt(cart, provider(), "authorizePayment"));
          await rows(
            `update order_summary set totals = totals || '{"current_order_total": 4000}'::jsonb`,
          );
          expect(await finishPaidOrder(container, cart)).toBe("staff");
          await rows(`update order_summary set totals = totals - 'current_order_total'`);
          expect(await finishPaidOrder(container, cart)).toBe("staff");
          expect(await runLater()).toBe(0);
          expect(placed).toEqual([]);
          expect(await actions()).toEqual([]);
        },
      );

      it("a payment of another cart: staff, also when this order is cancelled", async () => {
        const cart = await sslStopped();
        const other = await gatewayCart(api, container);
        expect((await other.startPayment(SSL)).status).toBe(200);
        const { id: sessionId } = await other.session();
        await rows(`update payment_session set amount = 10 where id = ?`, sessionId);
        const asked = { cartId: cart.cartId, sessionId };
        expect(await finishPaidOrder(container, asked)).toBe("staff");
        await rows(`update "order" set status = 'canceled'`);
        expect(await finishPaidOrder(container, asked)).toBe("staff");
        await untouched();
      });

      it("paid after the order was cancelled: staff are told once, nothing is placed", async () => {
        const cart = await sslStopped();
        await rows(`update "order" set status = 'canceled'`);
        cart.pay();
        const ipn = messages(cart);
        await ipn(1);
        await ipn(2);
        expect(await actions()).toEqual(["payment.refund_needed"]);
        expect(await rows(`select 1 from payment`)).toHaveLength(0);
        expect(placed).toEqual([]);
      });

      it("cancelled while the gateway is asked: no order messages", async () => {
        const cart = await sslStopped();
        cart.pay();
        const payments = container.resolve(Modules.PAYMENT);
        const real = payments.authorizePaymentSession.bind(payments);
        jest.spyOn(payments, "authorizePaymentSession").mockImplementation(async (...a) => {
          await rows(`update "order" set status = 'canceled'`);
          return real(...a);
        });
        expect(await finishPaidOrder(container, cart)).toBe("not_for_order");
        expect(await rows(`select 1 from payment`)).toHaveLength(1);
        expect(placed).toEqual([]);
        expect(await actions()).toEqual(["order.late_payment_found"]);
      });

      it("failed at first: stays with staff; a cancelled order: not for that order", async () => {
        const cart = await sslStopped();
        cart.pay();
        await rows(`update payment_session set status = 'error'`);
        expect(await finishPaidOrder(container, cart)).toBe("staff");
        await rows(`update payment_session set status = 'pending'`);
        await rows(`update "order" set status = 'canceled'`);
        expect(await finishPaidOrder(container, cart)).toBe("not_for_order");
        await untouched();
      });

      it("a finished cash order: an older online payment is not for it", async () => {
        const cart = await open("sslcommerz");
        expect(await finishPaidOrder(container, cart)).toBe("no_order");
        expect(await cart.cancel()).toBe("cancelled");
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
        expect((await cart.complete()).type).toBe("order");
        cart.pay();
        expect(await finishPaidOrder(container, { cartId: cart.cartId })).toBe("complete");
        expect(await finishPaidOrder(container, cart)).toBe("not_for_order");
      });

      it("a cash order without its payment is never finished here", async () => {
        const cart = await open("sslcommerz");
        expect(await cart.cancel()).toBe("cancelled");
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
        await stopAt(cart, provider(), "authorizePayment");
        cart.pay();
        expect(await finishPaidOrder(container, { cartId: cart.cartId })).toBe("staff");
        expect(await finishPaidOrder(container, cart)).toBe("staff");
        expect(await runLater()).toBe(0);
        expect(await rows(`select 1 from payment`)).toHaveLength(0);
      });

      it("a stop before the stock was held: the payment is saved, and the entry says so", async () => {
        const cart = await open("sslcommerz");
        const inventory = container.resolve(Modules.INVENTORY);
        const [item] = await inventory.createInventoryItems([{ sku: "HELD" }]);
        await inventory.createInventoryLevels([
          { inventory_item_id: item!.id, location_id: cart.locationId, stocked_quantity: 5 },
        ]);
        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.PRODUCT]: { variant_id: cart.variantId },
          [Modules.INVENTORY]: { inventory_item_id: item!.id },
          data: { required_quantity: 1 },
        });
        await container
          .resolve(Modules.PRODUCT)
          .updateProductVariants(cart.variantId, { manage_inventory: true });
        await stopAt(cart, inventory, "createReservationItems");
        cart.pay();
        expect(
          await withConnectionsLeft(container, 1, () => finishPaidOrder(container, cart)),
        ).toBe("repaired");
        await finished(cart);
        const [entry] = await audit().listAuditEntries({ action: "order.finished_late" });
        expect(entry!.after).toMatchObject({
          gateway: "sslcommerz",
          reference: cart.ref,
          amount: cart.total,
          cart_id: cart.cartId,
          stock_held: false,
        });
      });

      it("a cart that points to no order stays held by a payment that was taken, however old", async () => {
        await sslStopped();
        for (const table of ["order_cart", "order_payment_collection"]) {
          await rows(`update ${table} set order_id = 'order_gone'`);
        }
        await rows(
          `update payment_session
              set status = 'authorized', created_at = now() - interval '9 days'`,
        );
        expect((await tidyUpUnfinished(container, later())).carts).toBe(0);
        await rows(`update payment_session set status = 'pending'`);
        expect((await tidyUpUnfinished(container, later())).carts).toBe(1);
      });

      it("a wrong amount first, then paid right: finished", async () => {
        const cart = await sslStopped();
        cart.pay("10.00");
        const payments = container.resolve(Modules.PAYMENT);
        await expect(payments.authorizePaymentSession(cart.sessionId, {})).rejects.toThrow();
        expect((await cart.session()).data.mismatch).toBe(true);
        await rows(`update payment_session set status = 'pending'`);
        expect(await finishPaidOrder(container, cart)).toBe("staff");
        cart.pay();
        expect(
          await withConnectionsLeft(container, 1, () => finishPaidOrder(container, cart)),
        ).toBe("repaired");
        await finished(cart);
      });

      describe("staff say that the payment belongs to the order (issue 521)", () => {
        const nobody = { user_id: null, role: null };
        const asked = async (cart: Cart) => ({
          orderId: (await orderIds())[0]!,
          cartId: cart.cartId,
          sessionId: cart.sessionId,
        });
        /** The customer chose another payment: Medusa deletes this one. Returns what #521 keeps. */
        const giveUp = async (cart: Cart, provider_id: string) => {
          const { data } = await cart.session();
          await container.resolve(Modules.PAYMENT).deletePaymentSession(cart.sessionId);
          expect(await rows(`select 1 from payment_session`)).toHaveLength(0);
          return {
            provider_id,
            amount: cart.total,
            currency_code: "bdt" as const,
            data: {
              ref: data.ref,
              amount: data.amount,
              created_at: later().toISOString(),
              executed: false,
              ...(data.payment_id && { payment_id: data.payment_id, account: data.account }),
            },
          };
        };
        const nothingSaved = async (sessions: number) => {
          expect(await rows(`select 1 from payment`)).toHaveLength(0);
          expect(await rows(`select 1 from payment_session`)).toHaveLength(sessions);
          expect(placed).toEqual([]);
        };
        const settle = (action: string, sessionId: string, after: object = {}) =>
          recordAudit(container, {
            actor: nobody,
            action,
            entity_type: "payment",
            entity_id: sessionId,
            after,
            source: "system",
          });

        it("failed at first: saved once, counted, and the order messages go out once", async () => {
          const cart = await sslStopped();
          cart.pay();
          await rows(`update payment_session set status = 'error'`);
          const input = await asked(cart);
          const [one, two] = await withConnectionsLeft(container, 2, () =>
            Promise.all([
              savePaymentForOrder(container, input),
              savePaymentForOrder(container, input),
            ]),
          );
          const { paymentId } = one as { paymentId: string };
          expect(paymentId).toMatch(/^pay_/);
          expect(two).toEqual(one);
          // Only saved: no count, no entry, no messages.
          expect(await rows(`select 1 from order_transaction`)).toHaveLength(0);
          expect(await actions()).toEqual([]);
          expect(placed).toEqual([]);

          await rows(`update payment set captured_at = now() - interval '1 hour'`);
          expect(await countForOrder(paymentId, nobody)).toBe("counted");
          expect(
            await Promise.all([
              announceCountedOrder(container, input.orderId),
              announceCountedOrder(container, input.orderId),
            ]),
          ).toEqual(expect.arrayContaining([true, false]));
          expect(await announceCountedOrder(container, input.orderId)).toBe(false);
          expect(placed).toEqual([input.orderId]);
          expect(await savePaymentForOrder(container, input)).toEqual(one);
          expect(await rows(`select 1 from payment`)).toHaveLength(1);
          expect(await rows(`select 1 from refund`)).toHaveLength(0);
          expect(await finishPaidOrder(container, cart)).toBe("complete");
        });

        it("two orders at the same moment: one after the other, each saved once", async () => {
          const inputs: { orderId: string; cartId: string; sessionId: string }[] = [];
          const pays: (() => void)[] = [];
          const mocks: (typeof ssl)[] = [];
          for (let i = 0; i < 2; i++) {
            const { pay, cartId, sessionId } = await sslStopped();
            pays.push(pay);
            mocks.push(ssl);
            const [link] = await rows(`select order_id from order_cart where cart_id = ?`, cartId);
            inputs.push({ orderId: link!.order_id!, cartId, sessionId });
          }
          pays.forEach((pay) => pay()); // at the newest mock, which answers now
          await rows(`update payment_session set status = 'error'`);
          const saved = await withConnectionsLeft(container, 2, () =>
            Promise.all(inputs.map((input) => savePaymentForOrder(container, input))),
          );
          expect(saved).toEqual(inputs.map(() => ({ paymentId: expect.stringMatching(/^pay_/) })));
          expect(await rows(`select 1 from payment`)).toHaveLength(2);
          await mocks[0]!.close();
        });

        it("counted a moment after the saving, then the server stops: the job sends the messages, once", async () => {
          const cart = await sslStopped();
          cart.pay();
          // The repair leaves such an order to staff.
          await rows(`update payment_session set status = 'error'`);
          await settle("payment.refund_needed", cart.sessionId);
          const { paymentId } = (await savePaymentForOrder(container, await asked(cart))) as {
            paymentId: string;
          };
          const ofOrder = async () => (await actions()).filter((a) => a.startsWith("order."));
          const count = (more = {}) => countForOrder(paymentId, nobody, {}, more);
          expect(await count()).toBe("gone");
          await rows(`update "order" set status = 'canceled'`);
          expect(await count({ now: true })).toBe("no_order");
          expect(await ofOrder()).toEqual([]);
          await rows(`update "order" set status = 'pending'`);

          expect(await count({ now: true })).toBe("counted");
          expect(await ofOrder()).toEqual(["order.late_payment_found"]);
          expect(placed).toEqual([]);
          expect(await runLater()).toBe(1);
          expect(await ofOrder()).toEqual(["order.late_payment_found", "order.finished_late"]);
          expect(await runLater()).toBe(0);
          expect(placed).toEqual(await orderIds());
        });

        it("bKash, its session deleted: asked again, saved, never confirmed a second time", async () => {
          const cart = await open("bkash");
          cart.pay();
          await stopAt(cart, provider(), "authorizePayment", true);
          const started = await giveUp(cart, BKASH);
          const input = await asked(cart);
          expect(await savePaymentForOrder(container, input)).toEqual({ refused: "unclear" });
          await nothingSaved(0);
          const saved = await savePaymentForOrder(container, { ...input, started });
          expect(saved).toEqual({ paymentId: expect.stringMatching(/^pay_/) });
          expect(await savePaymentForOrder(container, { ...input, started })).toEqual(saved);
          const [payment] = await orderPayments(container, input.orderId);
          expect(payment.captures).toHaveLength(1);
          expect(Number(payment.amount).toFixed(2)).toBe(cart.total);
          const session = await cart.session();
          expect(session.id).toBe(cart.sessionId);
          expect(session.data).toMatchObject({ executed: true, trx_id: expect.any(String) });
          expect(session.data.created_at).toBeUndefined();
          expect(bk.sent("/payment/execute")).toHaveLength(1);
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(0);
        });

        it("SSLCOMMERZ, its session deleted: what the shop kept is no proof of payment", async () => {
          const cart = await sslStopped();
          const started = await giveUp(cart, SSL);
          const input = { ...(await asked(cart)), started };
          const save = () => savePaymentForOrder(container, input);
          // The caller says "paid": only the gateway can.
          Object.assign(started.data, { paid_amount: cart.total, val_id: "x" });
          expect(await save()).toEqual({ refused: "not_paid" });
          ssl.state.down = true;
          expect(await save()).toEqual({ refused: "unclear" });
          ssl.state.down = false;
          cart.pay("10.00");
          expect(await save()).toEqual({ refused: "not_paid" });
          await nothingSaved(0);
          cart.pay();
          // Asked twice; the second time there is no clear answer: the session does not come back.
          const spy = jest
            .spyOn(
              provider() as { authorizePayment: () => Promise<{ status: string; data: object }> },
              "authorizePayment",
            )
            .mockResolvedValue({ status: "pending", data: {} });
          expect(await save()).toEqual({ refused: "unclear" });
          await nothingSaved(0);
          spy.mockRestore();
          expect(await save()).toEqual({ paymentId: expect.stringMatching(/^pay_/) });
          expect(await actions()).toEqual([]);
        });

        it("bKash not confirmed: unclear when an execute may have been sent, else not paid", async () => {
          const cart = await open("bkash");
          await stopAt(cart, provider(), "authorizePayment");
          const input = await asked(cart);
          expect(await savePaymentForOrder(container, input)).toEqual({ refused: "not_paid" });
          const started = await giveUp(cart, BKASH);
          expect(await savePaymentForOrder(container, { ...input, started })).toEqual({
            refused: "unclear",
          });
          await nothingSaved(0);
          expect(bk.sent("/payment/execute")).toHaveLength(0);
        });

        it.each([
          ["payment.refund_needed_settled", {}],
          ["payment.unclear_settled", { outcome: "send_back" }],
          ["payment.unclear_settled", { outcome: "by_hand" }],
        ])("staff closed it before (%s %j): settled", async (action, after) => {
          const cart = await sslStopped();
          cart.pay();
          await settle(action, cart.sessionId, after);
          expect(await savePaymentForOrder(container, await asked(cart))).toEqual({
            refused: "settled",
          });
          if (action === "payment.unclear_settled") {
            expect(await finishPaidOrder(container, cart)).toBe("staff");
          }
          await nothingSaved(1);
        });

        it("an open unclear entry stops nothing; neither does another total of the order", async () => {
          const cart = await sslStopped();
          cart.pay();
          await settle("payment.unclear", cart.sessionId);
          await settle("payment.unclear_settled", cart.sessionId, { outcome: "not_paid" });
          await rows(
            `update order_summary set totals = totals || '{"current_order_total": 4000}'::jsonb`,
          );
          expect(await finishPaidOrder(container, cart)).toBe("staff");
          expect(await savePaymentForOrder(container, await asked(cart))).toEqual({
            paymentId: expect.stringMatching(/^pay_/),
          });
        });

        it("a cancelled order, a payment of another cart, an order of another cart: refused", async () => {
          const cart = await sslStopped();
          cart.pay();
          const input = await asked(cart);
          const other = await gatewayCart(api, container);
          expect((await other.startPayment(SSL)).status).toBe(200);
          const foreign = (await other.session()).id;
          const refused = { refused: "not_for_order" };
          expect(await savePaymentForOrder(container, { ...input, sessionId: foreign })).toEqual(
            refused,
          );
          expect(await savePaymentForOrder(container, { ...input, cartId: other.cartId })).toEqual(
            refused,
          );
          expect(await savePaymentForOrder(container, { ...input, orderId: "order_x" })).toEqual(
            refused,
          );
          await rows(`update "order" set status = 'canceled'`);
          expect(await savePaymentForOrder(container, input)).toEqual(refused);
          expect(await announceCountedOrder(container, input.orderId)).toBe(false);
          await nothingSaved(2);
        });

        it("an order placed with cash: not for it, and its messages are not sent again", async () => {
          const cart = await open("sslcommerz");
          const started = await giveUp(cart, SSL);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
          cart.pay();
          const input = { ...(await asked(cart)), started };
          expect(await savePaymentForOrder(container, input)).toEqual({
            refused: "not_for_order",
          });
          expect(await announceCountedOrder(container, input.orderId)).toBe(false);
          expect(placed).toEqual([]);
        });

        it("the cart is in use: unclear, and nothing is asked", async () => {
          const cart = await sslStopped();
          cart.pay();
          const before = ssl.requests.length;
          const locking = container.resolve(Modules.LOCKING);
          await locking.acquire(cart.cartId, { ownerId: "checkout", expire: 60 });
          expect(await savePaymentForOrder(container, await asked(cart))).toEqual({
            refused: "unclear",
          });
          await locking.release(cart.cartId, { ownerId: "checkout" });
          expect(ssl.requests).toHaveLength(before);
          await nothingSaved(1);
        });
      });
    });
  },
});
