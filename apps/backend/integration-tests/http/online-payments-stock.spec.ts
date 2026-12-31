import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { noteExecute } from "../../src/lib/payments/execute-note";
import { refuseShortOrder } from "../../src/lib/payments/short-order";
import { tellRefundNeeded } from "../../src/lib/payments/refund-needed";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import orderLineLocations from "../../src/subscribers/order-line-locations";
import orderPaidWithoutStock from "../../src/subscribers/order-paid-without-stock";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { staffUser } from "../helpers/staff";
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

// Too little stock before, during and after an online payment
// Both gateways are mocks (helpers/online-payments.ts): no request leaves the test.

medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    describe("online payments: stock", () => {
      const shop = onlinePaymentShop({ api, getContainer });
      const { save, switchOn, openCart, orderPayment, trackStock, paidWithoutStock } = shop;
      let container: MedusaContainer;
      let gw: OnlinePaymentShop["gw"];
      let logged: OnlinePaymentShop["logged"];
      let owner: OnlinePaymentShop["owner"];
      beforeEach(() => {
        ({ container, gw, logged, owner } = shop.now());
      });

      it("a payment never starts for a cart without the stock, also with one line (issue 1795)", async () => {
        await switchOn("sslcommerz", SSL_KEYS);
        expect(
          (await save("bkash", { enabled: "on", mode: "sandbox", ...BKASH_KEYS })).status,
        ).toBe(200);
        const cart = await openCart();
        const setStock = await trackStock(cart, 0);
        for (const provider of [SSL_PROVIDER, BKASH_PROVIDER]) {
          const res = await cart.startPayment(provider);
          expect([res.status, res.data.message]).toEqual([
            400,
            // What the storefront shows its stock message for.
            "Some variant does not have the required inventory",
          ]);
        }
        // The gateway was not asked for anything, and the cart has no payment.
        expect(gw.requests).toEqual([]);
        expect(await cart.session()).toBeUndefined();

        // Cash on delivery as before: it starts, and the order is refused.
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
        expect((await cart.complete()).type).toBe("refused");

        await setStock(1);
        expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
        const { ref, amount } = (await cart.session()).data;
        gw.sslRows.set(ref!, [{ status: "VALID", amount: amount! }]);
        expect((await cart.complete()).type).toBe("order");
        // The last one is not one too many.
        await new Promise((r) => setTimeout(r, 1500));
        expect(await paidWithoutStock()).toEqual([]);
      });

      describe("an open payment, and the last piece is sold meanwhile (issue 1795)", () => {
        const refundNeeded = () =>
          container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "payment.refund_needed" });
        /** The shopper came back, no order could be made, and they press "Place order" again. */
        const soldOut = async (slug: string, keys: Record<string, string>, provider: string) => {
          await switchOn(slug, keys);
          const cart = await openCart();
          await cart.startPayment(provider);
          const setStock = await trackStock(cart, 0);
          return { ...cart, setStock, again: () => cart.startPayment(provider) };
        };

        it("paid: the payment stays on the cart, no second one, and the cart becomes the order (issue 1820)", async () => {
          const cart = await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
          const { id, data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          const starts = () => gw.requests.filter((r) => r.url.endsWith("api.php")).length;
          const before = starts();
          for (const res of [
            ...(await Promise.all([cart.again(), cart.again()])),
            await cart.again(),
          ]) {
            expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
          }
          expect(starts()).toBe(before);
          // The shop asks before it shows the payment again. No entry for staff: with one the cart
          // could not become the order any more.
          expect(await Promise.all([cart.ask(), cart.ask()])).toEqual(["settled", "settled"]);
          expect(await cart.cancel()).toBe("paid");
          // Neither a change of the cart nor a cancel takes the payment off the cart.
          const change = await api.post(
            `/store/carts/${cart.cartId}/line-items`,
            { variant_id: cart.variantId, quantity: 1 },
            { headers: cart.headers, validateStatus: () => true },
          );
          expect([change.status, change.data.code]).toEqual([409, "cart_payment_open"]);
          expect((await cart.session()).id).toBe(id);
          expect((await cart.again()).status).toBe(409);
          expect(await refundNeeded()).toEqual([]);
          expect((await cart.complete()).type).toBe("order");
          expect(starts()).toBe(before);
          expect(await refundNeeded()).toEqual([]);
        });

        it("paid, and staff were told to send it back: never an order, one entry, no second payment", async () => {
          const cart = await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
          const { id, data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          const starts = () => gw.requests.filter((r) => r.url.endsWith("api.php")).length;
          const before = starts();
          const needed = { gateway: "sslcommerz" as const, ref: data.ref!, reference: data.ref! };
          for (let i = 0; i < 2; i++) {
            expect(await tellRefundNeeded({ ...needed, amount: data.amount! })).toBe(true);
            expect([await cart.ask(), await cart.cancel()]).toEqual(["settled", "paid"]);
          }
          // Also while the gateway says "not paid yet" about the payment staff were told of.
          const rows = gw.sslRows.get(data.ref!)!;
          gw.sslRows.set(data.ref!, [{ status: "PENDING", amount: data.amount! }]);
          expect([await cart.ask(), await cart.cancel()]).toEqual(["settled", "paid"]);
          expect(await cart.session()).toMatchObject({ id, status: "pending" });
          gw.sslRows.set(data.ref!, rows);
          expect(await refundNeeded()).toEqual([
            expect.objectContaining({
              entity_type: "payment",
              entity_id: id,
              after: {
                gateway: "sslcommerz",
                reference: data.ref,
                amount: data.amount,
                cart_id: cart.cartId,
              },
            }),
          ]);
          expect(logged().filter((l) => l.includes("REFUND NEEDED BY HAND"))).toHaveLength(1);
          // Theirs from now on: they may have sent the money back, so also with stock again no order.
          await cart.setStock(1);
          expect((await cart.complete()).type).toBe("refused");
          expect(await cart.session()).toMatchObject({ id, status: "pending" });
          // And no second payment next to the money the shop holds: not online, not in cash.
          for (const res of [await cart.again(), await cart.startPayment(COD_PROVIDER)]) {
            expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
          }
          expect(starts()).toBe(before);
          expect(await cart.session()).toMatchObject({ id, status: "pending" });
          // Staff sent the money back and said so: the shopper can order again.
          const list = "/admin/unsettled-payments";
          const { notes } = (await api.get(list, { headers: owner })).data;
          expect(notes).toMatchObject([{ kind: "payment_not_saved", reference: data.ref }]);
          const done = { note: "Sent back" };
          await api.post(`${list}/notes/${notes[0].id}/settle`, done, { headers: owner });
          expect(await cart.session()).toBeUndefined();
          expect(await refundNeeded()).toHaveLength(1);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
        });

        it("paid, and there is stock: nothing for staff, and the cart becomes the order", async () => {
          const cart = await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
          const { data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          await cart.setStock(1);
          expect(await cart.ask()).toBe("settled");
          expect(await cart.cancel()).toBe("paid");
          expect(await refundNeeded()).toEqual([]);
          expect((await cart.complete()).type).toBe("order");
        });

        it("the order fails after the money was taken: no other payment until all of it is sent back", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const { id, data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          jest
            .spyOn(container.resolve(Modules.ORDER), "addOrderTransactions")
            .mockRejectedValueOnce(new Error("order could not be saved"));
          expect((await cart.complete()).type).toBe("refused");
          const entries = await refundNeeded();
          expect(entries).toMatchObject([{ entity_id: id }]);

          const blocked = async () => {
            for (const provider of [SSL_PROVIDER, COD_PROVIDER]) {
              const res = await cart.startPayment(provider);
              expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
            }
            expect((await cart.complete()).type).toBe("refused");
            // The storefront is led to the page that says so and offers a new cart: this payment
            // is not shown to be paid (again), and not given up.
            // Medusa has opened a new one for the cart by now.
            expect([await cart.ask(), await cart.cancel()]).toEqual(["settled", "paid"]);
          };
          await blocked();
          // The same when that new payment has failed at the gateway.
          const { ref, amount } = (await cart.session()).data;
          expect(ref).not.toBe(data.ref);
          gw.sslRows.set(ref!, [{ status: "FAILED", amount: amount! }]);
          expect([await cart.ask(), await cart.cancel()]).toEqual(["settled", "paid"]);
          gw.sslRows.delete(ref!);
          const [payment] = await container
            .resolve(Modules.PAYMENT)
            .listPayments({ payment_session_id: id } as never);
          // Staff can record a refund once no late notification can place the order any more.
          await container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw(`update payment set captured_at = now() - interval '1 hour' where id = ?`, [
              payment!.id,
            ]);
          const sentBack = (amount: number, refund_reference: string) =>
            api.post(
              `/admin/unsettled-payments/${payment!.id}/refund-sent`,
              { amount, refund_reference },
              { headers: owner, validateStatus: () => true },
            );
          const total = Number(data.amount);
          expect((await sentBack(100, "PART-1")).status).toBe(200);
          await blocked();
          expect((await sentBack(total - 100, "REST-1")).status).toBe(200);
          // Only the unpaid payment Medusa opened is left: pay that one, or cancel it.
          expect([await cart.ask(), await cart.cancel()]).toEqual(["open", "cancelled"]);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
          expect(await refundNeeded()).toHaveLength(1);
        });

        /** The last piece, and a payment of it: the cart's own order holds the stock. */
        const lastPiece = async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await openCart();
          await trackStock(cart, 1);
          expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
          const { data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          return { ...cart, again: () => cart.startPayment(SSL_PROVIDER) };
        };
        const nothingForStaff = async () => {
          expect(await refundNeeded()).toEqual([]);
          expect(
            logged().filter((l) => /REFUND NEEDED|COULD NOT BE PLACED|too little stock/.test(l)),
          ).toEqual([]);
        };
        /** Waits until the gateway was asked `times` times about a payment. */
        const gatewayAsked = async (times: number) => {
          const asked = () => gw.requests.filter((r) => r.url.includes("merchantTransID")).length;
          for (let i = 0; asked() < times && i < 200; i++) {
            await new Promise((r) => setTimeout(r, 50));
          }
          expect(asked()).toBe(times);
        };

        it("pressed again while a slow gateway confirms the order: in progress, nothing for staff", async () => {
          const cart = await lastPiece();
          let answer!: () => void;
          gw.slow = new Promise((r) => (answer = r));
          const first = cart.complete();
          try {
            await gatewayAsked(1);
            const again = await cart.again();
            expect([again.status, again.data.code]).toEqual([409, "cart_paying"]);
          } finally {
            answer();
          }
          expect((await first).type).toBe("order");
          await nothingForStaff();
        });

        it("the order is made while the gateway is asked about the payment: the same", async () => {
          const cart = await lastPiece();
          const inventory = container.resolve(Modules.INVENTORY);
          // Short for a moment, as when the order's hold is saved before the cart is marked.
          const [item] = await inventory.listInventoryItems({ sku: "TRACKED" });
          const [held] = await inventory.createReservationItems([
            { inventory_item_id: item!.id, location_id: cart.locationId, quantity: 1 },
          ]);
          let answer!: () => void;
          gw.slow = new Promise((r) => (answer = r));
          const again = cart.ask();
          await gatewayAsked(1);
          await inventory.deleteReservationItems([held!.id]);
          const first = cart.complete();
          await gatewayAsked(2);
          answer();
          expect(await again).toBe("settled");
          expect((await first).type).toBe("order");
          await nothingForStaff();
        });

        it("pressed again just after the order was placed: in progress, not sold out", async () => {
          const cart = await lastPiece();
          expect((await cart.complete()).type).toBe("order");
          const again = await cart.again();
          expect([again.status, again.data.code]).toEqual([409, "cart_paying"]);
          await nothingForStaff();
        });

        it("marked as ordered long ago, but there is no order: the next try places it", async () => {
          const cart = await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
          const { data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          await container.resolve(Modules.CART).updateCarts(cart.cartId, {
            completed_at: new Date(Date.now() - 11 * 60_000),
          } as never);
          expect((await cart.again()).data.code).toBe("cart_paying");
          expect(await refundNeeded()).toEqual([]);
          expect((await cart.complete()).type).toBe("order");
        });

        it("the gateway does not answer: the payment stays, and staff find its reference", async () => {
          const cart = await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
          const { ref } = (await cart.session()).data;
          gw.down = true;
          expect(await cart.ask()).toBe("unknown");
          expect(await cart.cancel()).toBe("unknown");
          expect((await cart.again()).data.code).toBe("cart_payment_open");
          const noted = await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "payment.unanswered" });
          expect(noted).toMatchObject([{ after: { reference: ref } }]);
          expect(await refundNeeded()).toEqual([]);
        });

        it.each(["sslcommerz", "bkash", "bkash, approved but not confirmed"])(
          "%s, not paid: no money is taken, nothing for staff, and after the cancel it is sold out",
          async (what) => {
            const bkash = what !== "sslcommerz";
            const cart = bkash
              ? await soldOut("bkash", BKASH_KEYS, BKASH_PROVIDER)
              : await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
            const [payment] = [...gw.bkash.values()];
            if (what.includes("approved")) payment!.approved = true;
            expect(await cart.ask()).toBe("open");
            expect(await cart.cancel()).toBe("cancelled");
            const res = await cart.again();
            expect([res.status, res.data.code]).toEqual([400, "insufficient_inventory"]);
            if (bkash) expect(payment!.executed).toBe(0);
            expect(await refundNeeded()).toEqual([]);
          },
        );
      });

      describe("the stock runs out while the shopper pays, one line (issue 1820)", () => {
        const start = async (
          slug: string,
          keys: Record<string, string>,
          provider: string,
          lines?: (number | string)[],
        ) => {
          await switchOn(slug, keys);
          await api.post(
            "/admin/settings/order_alerts",
            { value: { emails: ["staff@example.test"] } },
            { headers: owner },
          );
          const cart = await openCart(DELIVERY_DHAKA, clients[0]!, {}, undefined, lines);
          expect((await cart.startPayment(provider)).status).toBe(200);
          const setStock = await trackStock(cart, 0);
          return { ...cart, setStock, data: (await cart.session()).data };
        };
        const startSsl = (lines?: (number | string)[]) =>
          start("sslcommerz", SSL_KEYS, SSL_PROVIDER, lines);
        /** Approved on bKash's page; the next execute takes the money. */
        const startBkash = async () => {
          const cart = await start("bkash", BKASH_KEYS, BKASH_PROVIDER);
          const [payment] = [...gw.bkash.values()];
          payment!.approved = true;
          return { ...cart, payment: payment! };
        };
        const level = async () => {
          const inventory = container.resolve(Modules.INVENTORY);
          const [item] = await inventory.listInventoryItems({ sku: "TRACKED" });
          const [l] = await inventory.listInventoryLevels({ inventory_item_id: item!.id });
          return [Number(l!.stocked_quantity), Number(l!.reserved_quantity)];
        };
        const orders = () => container.resolve(Modules.ORDER).listOrders({});
        const raw = (sql: string) =>
          container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(sql);
        const note = async () => (await cartNote()).note;
        const cartNote = async () =>
          (await raw("select data->>'execute_sent_at' as note, data from payment_session")).rows[0];
        const staffEmails = () =>
          container.resolve(Modules.NOTIFICATION).listNotifications({
            template: "staff-stock-short",
          } as never);
        const settled = () => new Promise((r) => setTimeout(r, 1500));

        it("SSLCOMMERZ, paid: one order, staff told once, the piece is not sold twice", async () => {
          const cart = await startSsl();
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          const { type, order } = await cart.complete();
          expect(type).toBe("order");
          expect((await cart.complete()).order!.id).toBe(order!.id);
          const again = { event: { name: "x", data: { id: order!.id } }, container } as never;
          await Promise.all([1, 2].map(() => orderPaidWithoutStock(again)));
          await settled();

          // Below zero, so nobody else gets a piece that is not there.
          expect(await level()).toEqual([0, 1]);
          const missing = [{ title: expect.stringMatching(/^Test camera/), short: 1 }];
          const { metadata } = await container.resolve(Modules.ORDER).retrieveOrder(order!.id);
          expect(metadata).toMatchObject({ stock_short: missing });
          expect((await paidWithoutStock()).map((e) => e.after)).toEqual([
            expect.objectContaining({ products: missing }),
          ]);
          expect(await staffEmails()).toEqual([
            expect.objectContaining({ to: "staff@example.test" }),
          ]);
          // The customer only learns that something is checked, not what or how many.
          const token = (await api.post(
            `/store/carts/${cart.cartId}/complete`,
            {},
            { headers: cart.headers },
          )) as { data: { order_token: string } };
          const seen = await api.get(`/store/orders/${order!.id}`, {
            headers: { ...cart.headers, "x-order-token": token.data.order_token },
          });
          expect(seen.data.order.metadata).toEqual({ stock_short: true });
          expect(await orderPayment(order!.id)).toHaveLength(1);
        });

        it("until the piece arrives: sold out for others, and packed early it stays visible", async () => {
          const cart = await startSsl();
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          const { order } = await cart.complete();
          const other = await api.post(
            "/store/carts",
            {
              region_id: (await container.resolve(Modules.REGION).listRegions())[0]!.id,
              items: [{ variant_id: cart.variantId, quantity: 1 }],
            },
            { headers: cart.store, validateStatus: () => true },
          );
          expect([other.status, other.data.code]).toEqual([400, "insufficient_inventory"]);
          // A piece that comes in goes to the order that waits for it, not back on sale.
          await cart.setStock(1);
          expect(await level()).toEqual([1, 1]);
          await cart.setStock(0);
          const { items } = await container
            .resolve(Modules.ORDER)
            .retrieveOrder(order!.id, { relations: ["items"] });
          const packed = await api.post(
            `/admin/orders/${order!.id}/fulfillments`,
            { items: [{ id: items![0]!.id, quantity: 1 }], location_id: cart.locationId },
            { headers: owner, validateStatus: () => true },
          );
          expect([packed.status, packed.data.message]).toEqual([200, undefined]);
          expect(await level()).toEqual([-1, 0]);
          // The event comes again, now that the order is packed: nothing changes, nobody is told again.
          await settled();
          const again = { event: { name: "x", data: { id: order!.id } }, container } as never;
          for (let i = 0; i < 2; i++) {
            await Promise.all([orderPaidWithoutStock(again), orderLineLocations(again)]);
          }
          expect(await level()).toEqual([-1, 0]);
          expect(await paidWithoutStock()).toHaveLength(1);
          expect(await staffEmails()).toHaveLength(1);
        });

        /** A paid order whose piece is missing, and what staff do with it (issue 2169). */
        const shortOrder = async (lines?: (number | string)[]) => {
          const cart = await startSsl(lines);
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          const order_id = (await cart.complete()).order!.id;
          const { items } = await container
            .resolve(Modules.ORDER)
            .retrieveOrder(order_id, { relations: ["items"] });
          const post = (path: string, body: object, headers = owner) =>
            api.post(`/admin/orders/${order_id}/${path}`, body, {
              headers,
              validateStatus: () => true,
            });
          return {
            ...cart,
            order_id,
            lineOf: (variantId: string) => items!.findIndex((i) => i.variant_id === variantId),
            /** `packed`: [line, quantity], one line and one piece when left out. */
            pack: (...packed: [number, number][]) =>
              post("fulfillments", {
                items: (packed.length ? packed : [[0, 1] as const]).map(([line, quantity]) => ({
                  id: items![line]!.id,
                  quantity,
                })),
              }),
            solve: (headers = owner) => post("stock-short/solved", {}, headers),
            use: (headers = owner) => post("use-reserved-pieces", {}, headers),
            queued: async (id = order_id) =>
              (await api.get("/admin/order-queue", { headers: owner })).data.orders.find(
                (o: { id: string }) => o.id === id,
              ).stock_short,
            /** In "Paid online: needs your attention" on the order queue. */
            listed: async () =>
              (await api.get("/admin/unsettled-payments", { headers: owner })).data.notes.some(
                (n: { order: { id: string } | null }) => n.order?.id === order_id,
              ),
          };
        };
        /** Another customer's order, paid on delivery, has this many of its pieces reserved. */
        const sellTo = async (variantId: string, quantity = 1) => {
          const cart = await openCart(DELIVERY_DHAKA, clients[0]!, {}, variantId, [quantity]);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
        };
        const audited = (action: string) =>
          container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE).listAuditEntries({ action });

        it("staff: another order's piece is not packed until they allow it; that order shows it", async () => {
          const order = await shortOrder();
          const seen = async (id: string) =>
            (await api.get(`/admin/orders/${id}/packing-locations`, { headers: owner })).data;
          expect(await order.queued()).toBe(true);
          await settled();
          expect(await order.listed()).toBe(true);
          expect(await seen(order.order_id)).toMatchObject({
            takes_reserved: false,
            without_stock: [expect.stringMatching(/^Test camera/)],
          });
          expect((await order.use()).status).toBe(400);
          // Two pieces came in: one waits for this order, the other one is sold to a second order.
          await order.setStock(2);
          const second = await openCart(DELIVERY_DHAKA, clients[0]!, {}, order.variantId);
          expect((await second.startPayment(COD_PROVIDER)).status).toBe(200);
          const other = (await second.complete()).order!.id;
          expect(await level()).toEqual([2, 2]);
          expect(await seen(other)).toMatchObject({ takes_reserved: false, without_stock: [] });
          // One of them is broken.
          await order.setStock(1);
          expect(await seen(order.order_id)).toMatchObject({ takes_reserved: true });
          const refused = await order.pack();
          expect([refused.status, refused.data.code]).toEqual([409, "takes_reserved"]);
          expect(await level()).toEqual([1, 2]);

          // Solved ends the notice and the customer's message, not this check.
          const viewer = (await staffUser(container, "support_readonly")).headers;
          expect((await order.solve(viewer)).status).toBe(403);
          expect(await order.listed()).toBe(true);
          const [first, again] = [await order.solve(), await order.solve()];
          expect([first.status, again.status]).toEqual([200, 200]);
          expect(again.data).toEqual(first.data);
          expect(await order.listed()).toBe(false);
          expect(first.data.stock_short_solved).toEqual({
            at: expect.any(String),
            by: expect.any(String),
          });
          expect(await audited("order.stock_short_solved")).toEqual([
            expect.objectContaining({
              actor_user_id: first.data.stock_short_solved.by,
              after: { products: [expect.objectContaining({ short: 1 })], how: "by staff" },
            }),
          ]);
          expect((await order.pack()).status).toBe(409);
          // None at all: no button that cannot help, and the refusal does not name it.
          await order.setStock(0);
          expect(await seen(order.order_id)).toMatchObject({ takes_reserved: false });
          expect((await order.use()).status).toBe(400);
          const none = await order.pack();
          expect(none.status).toBe(409);
          expect(none.data.message).not.toContain("Use reserved pieces");
          expect(refused.data.message).toContain("Use reserved pieces");
          await order.setStock(1);

          expect((await order.use(viewer)).status).toBe(403);
          const allowed = await order.use();
          expect(allowed.status).toBe(200);
          const twice = await order.use();
          expect([twice.status, twice.data]).toEqual([200, allowed.data]);
          expect(await seen(order.order_id)).toMatchObject({
            takes_reserved: false,
            without_stock: [],
          });
          expect(await order.queued()).toBe(false);
          expect(await audited("order.use_reserved_pieces")).toEqual([
            expect.objectContaining({
              entity_id: order.order_id,
              actor_user_id: allowed.data.use_reserved_pieces.by,
              after: { products: [expect.objectContaining({ short: 1 })] },
            }),
          ]);
          expect((await order.pack()).status).toBe(200);
          expect(await level()).toEqual([0, 1]);
          expect(await seen(other)).toMatchObject({
            takes_reserved: false,
            without_stock: [expect.stringMatching(/^Test camera/)],
          });
          expect(await order.queued(other)).toBe(true);
          expect(await order.queued()).toBe(false);
        });

        it("staff: the piece is there and packed, so the notice goes by itself, once", async () => {
          const order = await shortOrder();
          await order.setStock(1);
          expect((await order.pack()).status).toBe(200);
          await settled();
          expect(await order.queued()).toBe(false);
          expect(await order.listed()).toBe(false);
          expect((await order.solve()).status).toBe(200);
          expect(await audited("order.stock_short_solved")).toEqual([
            expect.objectContaining({ after: expect.objectContaining({ how: "packed" }) }),
          ]);
        });

        it("staff: two lines of one product in the same order are not in each other's way", async () => {
          const order = await shortOrder([1, 1]);
          await order.setStock(1);
          expect(await level()).toEqual([1, 2]);
          expect((await order.pack([0, 1])).status).toBe(200);
          expect(await level()).toEqual([0, 1]);
          // The second line's piece came in, and one more that is another order's.
          await order.setStock(2);
          await sellTo(order.variantId);
          expect((await order.pack([1, 1])).status).toBe(200);
          expect(await level()).toEqual([1, 1]);
        });

        it("staff: both lines packed at once count together, one alone is fine", async () => {
          const order = await shortOrder([1, 1]);
          await order.setStock(3);
          await sellTo(order.variantId);
          await order.setStock(2);
          const both = await order.pack([0, 1], [1, 1]);
          expect([both.status, both.data.code]).toEqual([409, "takes_reserved"]);
          expect(both.data.message).toContain("Use reserved pieces");
          expect(await level()).toEqual([2, 3]);
          expect((await order.pack([0, 1])).status).toBe(200);
          expect(await level()).toEqual([1, 2]);
        });

        it("staff: a product that is there is packed while another one of the order is missing", async () => {
          const there = await openCart();
          await trackStock(there, 5, "THERE");
          const order = await shortOrder([1, there.variantId]);
          await order.setStock(2);
          await sellTo(order.variantId);
          await order.setStock(0);
          const [missing, good] = [order.lineOf(order.variantId), order.lineOf(there.variantId)];
          expect((await order.pack([missing, 1])).status).toBe(409);
          expect((await order.pack([missing, 1], [good, 1])).status).toBe(409);
          expect((await order.pack([good, 1])).status).toBe(200);
          expect(await level()).toEqual([0, 2]);
        });

        it("staff: too few pieces for the whole order: no button is named; a line sent twice is refused", async () => {
          const order = await shortOrder([2]);
          await order.setStock(3);
          await sellTo(order.variantId);
          await order.setStock(1);
          const part = await order.pack([0, 1]);
          expect([part.status, part.data.code]).toEqual([409, "takes_reserved"]);
          expect(part.data.message).not.toContain("Use reserved pieces");
          expect((await order.use()).status).toBe(400);
          await order.setStock(2);
          expect((await order.pack([0, 2])).status).toBe(409);
          const twice = await order.pack([0, 1], [0, 1]);
          expect([twice.status, twice.data.type]).toEqual([400, "invalid_data"]);
          expect(await level()).toEqual([2, 3]);
        });

        it("nothing was missing: there is nothing to solve, and packing asks nothing", async () => {
          const cart = await startSsl();
          await cart.setStock(1);
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          const { order } = await cart.complete();
          const res = await api.post(
            `/admin/orders/${order!.id}/stock-short/solved`,
            {},
            { headers: owner, validateStatus: () => true },
          );
          expect(res.status).toBe(400);
          expect(await audited("order.stock_short_solved")).toEqual([]);
        });

        it("SSLCOMMERZ, not paid or no answer: no order, nothing held; paid later it is one", async () => {
          const cart = await startSsl();
          gw.down = true;
          expect((await cart.complete()).type).toBe("refused");
          gw.down = false;
          // Not paid is said as always, not as "sold out": the shop asks again.
          expect((await cart.complete()).error?.message).toMatch(
            /was not authorized with the provider/,
          );
          expect(await orders()).toHaveLength(0);
          expect(await level()).toEqual([0, 0]);
          expect((await cart.session()).status).toBe("pending");
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          expect((await cart.complete()).type).toBe("order");
        });

        it("nothing was missing: that stays the answer, also when the stock is gone at the event", async () => {
          const cart = await startSsl();
          await cart.setStock(1);
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          const { order } = await cart.complete();
          const { metadata } = await container.resolve(Modules.ORDER).retrieveOrder(order!.id);
          expect(metadata).toMatchObject({ stock_short: [] });
          await settled();
          await cart.setStock(0);
          await orderPaidWithoutStock({
            event: { name: "x", data: { id: order!.id } },
            container,
          } as never);
          expect(await paidWithoutStock()).toHaveLength(0);
          expect(await staffEmails()).toHaveLength(0);
        });

        it("cash on delivery is refused as before", async () => {
          const cart = await startSsl();
          expect(await cart.cancel()).toBe("cancelled");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("refused");
          expect(await orders()).toHaveLength(0);
        });

        it("bKash, approved but never confirmed: refused before the money is taken", async () => {
          const cart = await startBkash();
          expect(await note()).toBeNull();
          // The shopper is told that no money was taken, without Medusa's internal ids.
          // The storefront knows this case by its text (lib/actions/checkout.ts SOLD_OUT).
          const notCharged = {
            type: "not_allowed",
            code: "sold_out_not_charged",
            message: "Sold out before the payment was confirmed. No money was taken.",
          };
          expect((await cart.complete()).error).toEqual(notCharged);
          // Also when bKash cannot say: we know that no execute was sent.
          gw.down = true;
          expect((await cart.complete()).error).toEqual(notCharged);
          expect(cart.payment.executed).toBe(0);
          expect(await note()).toBeNull();
          expect(await orders()).toHaveLength(0);
          expect(await level()).toEqual([0, 0]);
          // The way on for the shopper: cancel, and order what there is.
          gw.down = false;
          expect(await cart.ask()).toBe("open");
          expect(await cart.cancel()).toBe("cancelled");
          await cart.setStock(1);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
          expect(gw.requests.some((r) => r.url.endsWith("/payment/execute"))).toBe(false);
        });

        it("bKash, two lines of the last piece: refused before the money is taken too", async () => {
          const cart = await startBkash();
          expect(await cart.cancel()).toBe("cancelled");
          await cart.setStock(1);
          await api.post(
            `/store/carts/${cart.cartId}/line-items`,
            { variant_id: cart.variantId, quantity: 1 },
            { headers: cart.headers, validateStatus: () => true },
          );
          await cart.setStock(2);
          const line = { variant_id: cart.variantId, quantity: 1, metadata: { gift: "x" } };
          await api.post(`/store/carts/${cart.cartId}/line-items`, line, { headers: cart.headers });
          expect((await cart.startPayment(BKASH_PROVIDER)).status).toBe(200);
          const payment = [...gw.bkash.values()].at(-1)!;
          payment.approved = true;
          await cart.setStock(1);
          expect((await cart.complete()).type).toBe("refused");
          expect(payment.executed).toBe(0);
          expect(await level()).toEqual([1, 0]);
        });

        // A server that stops there leaves an order without its payment: issue 2119.
        it("bKash takes the money but its answer is lost, then the stock runs out: the order is placed", async () => {
          const cart = await startBkash();
          await cart.setStock(1);
          gw.loseExecute = true;
          expect((await cart.complete()).type).toBe("refused");
          expect([await note(), cart.payment.executed]).toEqual([expect.any(String), 1]);
          expect(await orders()).toHaveLength(0);
          await cart.setStock(0);
          gw.down = false;
          const { type, order } = await cart.complete();
          expect(type).toBe("order");
          expect((await orderPayment(order!.id))[0].data).toMatchObject({ trx_id: "TRX1" });
          await settled();
          expect(await paidWithoutStock()).toHaveLength(1);
        });

        it('bKash, an execute was sent: no second one while it says "not paid" or nothing; paid is an order', async () => {
          const cart = await startBkash();
          await noteExecute(cart.data.ref!);
          // Not "sold out", and no promise that no money was taken: the shop asks again.
          const open = { message: expect.stringMatching(/was not authorized with the provider/) };
          const refused = async () => {
            expect(await refuseShortOrder(container, cart.cartId)).toMatchObject(open);
            expect((await cart.complete()).error).toMatchObject(open);
            // Nor may the shopper take the payment off the cart: the money can still arrive.
            expect([await cart.ask(), await cart.cancel()]).toEqual(["unknown", "unknown"]);
            expect(cart.payment.executed).toBe(0);
          };
          await refused();
          gw.down = true;
          await refused();
          // bKash answers again while the checkout is still going on.
          gw.down = false;
          for (const n of [1, 2, 3]) {
            gw.unanswered = n;
            expect((await cart.complete()).type).toBe("refused");
            expect([n, cart.payment.executed]).toEqual([n, 0]);
            gw.unanswered = 0;
          }
          gw.down = true;
          // A session from before the note.
          await raw("update payment_session set data = data - 'execute_sent_at'");
          await refused();
          expect((await cart.session()).status).toBe("pending");
          expect(await level()).toEqual([0, 0]);
          // bKash took it after all.
          gw.down = false;
          cart.payment.executed = 1;
          expect((await cart.complete()).type).toBe("order");
        });

        it("the note cannot be saved: no execute is sent, the payment stays open", async () => {
          const cart = await startBkash();
          await cart.setStock(1);
          await raw(
            "create function no_note() returns trigger language plpgsql as $$ begin raise 'no'; end $$",
          );
          await raw(
            "create trigger no_note before update on payment_session for each row " +
              "when (new.data->>'execute_sent_at' is not null) execute function no_note()",
          );
          try {
            expect((await cart.complete()).type).toBe("refused");
          } finally {
            await raw("drop trigger no_note on payment_session");
            await raw("drop function no_note()");
          }
          expect((await cart.session()).status).toBe("pending");
          expect(logged().join("\n")).toContain("its note could not be saved");
          expect(cart.payment.executed).toBe(0);
          // Somebody else holds the row: it does not wait long, and nothing is sent.
          const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const trx = await pg.transaction();
          await trx.raw("select 1 from payment_session for update");
          const began = Date.now();
          await expect(noteExecute(cart.data.ref!)).rejects.toThrow(/lock timeout/);
          expect(Date.now() - began).toBeLessThan(6_000);
          await trx.rollback();
          expect(cart.payment.executed).toBe(0);
          expect((await cart.complete()).type).toBe("order");
        });

        // A Medusa upgrade must not break these unnoticed.
        it("the note is still there after a check without an answer and an updated session", async () => {
          const cart = await startBkash();
          await cart.setStock(1);
          gw.downAtExecute = true;
          expect((await cart.complete()).type).toBe("refused");
          const first = await note();
          expect(first).toBeTruthy();
          const payments = container.resolve(Modules.PAYMENT);
          const { id, data } = await cart.session();
          await payments.updatePaymentSession({
            id,
            data,
            currency_code: "bdt",
            amount: Number(cart.total),
          });
          expect(await note()).toBe(first);
          gw.down = gw.downAtExecute = false;
          // Never a second execute: bKash is only asked, until it says that the first one arrived.
          expect((await cart.complete()).type).toBe("refused");
          expect(cart.payment.executed).toBe(0);
          cart.payment.executed = 1;
          expect((await cart.complete()).type).toBe("order");
          // The time of the first one.
          expect(await note()).toBe(first);
        });

        it("a new payment does not inherit the note", async () => {
          const cart = await startBkash();
          await noteExecute(cart.data.ref!);
          await cart.setStock(1);
          // It may still be paid: no other payment, until its bKash id is past its life.
          expect((await cart.startPayment(BKASH_PROVIDER)).status).toBe(409);
          expect(await cart.cancel()).toBe("unknown");
          const dayAgo = new Date(Date.now() - 25 * 3600_000).toISOString();
          await raw(
            `update payment_session set data = data || jsonb_build_object('created_at', '${dayAgo}')`,
          );
          expect(await cart.cancel()).toBe("cancelled");
          expect((await cart.startPayment(BKASH_PROVIDER)).status).toBe(200);
          const { rows } = await raw(
            "select data->>'execute_sent_at' as note from payment_session where deleted_at is null",
          );
          expect(rows).toEqual([{ note: null }]);
        });
      });
    });
  },
});
