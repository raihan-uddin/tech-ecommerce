import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { emailDataFor } from "../../src/lib/email/order-emails";
import { exchangeMoneyOf, orderExchanges } from "../../src/lib/order-exchange";
import { orderMetadataLockKey } from "../../src/lib/order-metadata";
import {
  FAKE_COURIER,
  FAKE_VALUES,
  installFakeCourier,
} from "../../src/lib/courier-api/__tests__/fake-connector";
import { buildLabels } from "../../src/lib/parcel-label/data";
import { loadShipments } from "../../src/lib/shipments-list";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { staffUser } from "../helpers/staff";
import { cashOrderShop, type CashOrderShop } from "../helpers/cod-open-payment";

jest.setTimeout(300 * 1000);

// One correct open cash payment after an order edit, a return or a credit line (issue 1845).
// A second parcel, and bookings that are cancelled, come back or are lost.
// The orders and their money: helpers/cod-open-payment.ts.

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the open payment of a cash order", () => {
      const shop = cashOrderShop({ api, getContainer });
      const {
        opts,
        send,
        post,
        graph,
        newOrder,
        money,
        openPayment,
        advance,
        capture,
        edit,
        pack,
        parcelCash,
        audits,
        collected,
        cashRows,
        bringBack,
        credit,
        received,
        paidLess,
        lessRow,
        later,
        next,
        exchange,
        packLine,
        cashOf,
        paidOrder,
        shipLine,
        refusedAs,
        besideBkash,
      } = shop;
      let owner: ReturnType<CashOrderShop["now"]>["owner"];
      beforeEach(() => {
        ({ owner } = shop.now());
      });

      /** A parcel with 10,080 to collect; one more piece is added on the way, for a second parcel. */
      const twoParcels = async () => {
        const id = await newOrder(2);
        const first = await pack(id, 2);
        await first.ship();
        await edit(id, 3);
        await first.deliver();
        const second = await pack(id, 1);
        return { id, second };
      };

      it.each([0, 1, 5])(
        "the first parcel's cash pressed twice from one page, the order's booking fails %i times: once",
        async (times) => {
          const container = getContainer();
          const id = await newOrder(2);
          expect((await advance(id, 80)).status).toBe(200);
          const first = await pack(id, 2);
          await first.ship();
          await edit(id, 4);
          await first.deliver();
          // Another parcel is packed: both parts are 10,000, so only `open` tells them apart.
          await pack(id, 2);
          const { open, record } = await next(id);
          expect([open, record.amount]).toEqual([20000, 10000]);
          const payment = await openPayment(id);
          const press = () =>
            send(`/admin/orders/${id}/cash-collected`, { amount: record.amount, open });
          const book = jest.spyOn(container.resolve(Modules.ORDER), "addOrderTransactions");
          for (let i = 0; i < times; i++) {
            book.mockRejectedValueOnce(new Error("test failure"));
          }
          expect((await press()).status).toBe(200);
          book.mockRestore();
          const again = await press();
          expect([again.status, again.data.code]).toEqual([409, "cash_changed"]);
          // Nor a part of what is open with Medusa's own route.
          const part = await send(`/admin/payments/${payment}/capture`, { amount: 9999 });
          expect([part.status, part.data.code]).toEqual([409, "not_delivered"]);
          expect(await money(id)).toEqual({
            owed: 10000,
            open: [10000],
            recorded: 10080,
            waiting: 0,
          });
        },
      );

      it("a second parcel left later: its cash stays open until staff say what came in", async () => {
        const { id, second } = await twoParcels();
        expect(await next(id)).toMatchObject({ record: { kind: "first", amount: 10080 } });
        expect((await collected(id, 10080)).status).toBe(200);
        await second.ship();
        expect(await next(id)).toMatchObject({ record: { kind: "ahead", amount: 5000 } });
        // Nothing is owed any more, but the second parcel is out with cash: no choice yet.
        await credit(id, 5000);
        const open = { owed: 0, open: [5000], recorded: 10080, waiting: 0 };
        expect(await money(id)).toEqual(open);
        expect(await next(id)).toMatchObject({ waiting: true });
        for (const amount of [0, 5000]) expect((await collected(id, amount)).status).toBe(409);
        expect((await capture(id)).status).toBe(409);
        await second.deliver();
        expect(await money(id)).toEqual(open);
        expect(await cashRows()).toEqual([[id, null]]);
        expect(await next(id)).toMatchObject({ open: 5000, owed: 0, waiting: false });
        expect((await collected(id, 5000)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: -5000, open: [], recorded: 15080, waiting: 0 });
      });

      it("the first parcel is cancelled: cash is recorded only after the parcel that collects it", async () => {
        const id = await newOrder(2);
        const first = await pack(id, 1);
        const second = await pack(id, 1);
        await second.ship();
        await first.cancel();
        await second.deliver();
        const refused = async () => {
          const { status, data } = await capture(id, 10080);
          return [status, data.code];
        };
        expect(await refused()).toEqual([409, "not_delivered"]);
        expect((await advance(id, 1000)).status).toBe(200);
        const third = await pack(id, 1);
        await third.ship();
        expect(await refused()).toEqual([409, "not_delivered"]);
        await third.deliver();
        expect((await capture(id, 9080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 10080, waiting: 0 });
      });

      it("a second parcel that is lost is closed: what it was to collect is not open any more (#1965, #2100)", async () => {
        const { id, second } = await twoParcels();
        expect((await collected(id, 10080)).status).toBe(200);
        await second.ship();
        await credit(id, 5000);
        expect(await next(id)).toMatchObject({ open: 5000, owed: 0, waiting: true });
        await post(`/admin/orders/${id}/fulfillments/${second.id}/not-arrived`, {
          result: "lost",
          note: "The courier cannot find it",
        });
        // The first parcel's cash is recorded and this one brought nothing: staff have nothing to choose.
        expect(await next(id)).toBeNull();
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 10080, waiting: 0 });
      });

      it("a second parcel sent by hand that never arrives: the Owner chooses in spite of it", async () => {
        const { id, second } = await twoParcels();
        expect((await collected(id, 10080)).status).toBe(200);
        await second.ship();
        await credit(id, 5000);
        // Medusa has no way back for a parcel that was marked as shipped.
        expect((await second.cancel()).status).toBe(400);
        expect(await next(id)).toMatchObject({ open: 5000, owed: 0, waiting: true });
        const lost = (staff: typeof owner, amount: number) =>
          collected(id, amount, staff, { parcel_lost: true });
        for (const role of ["manager", "accounts"]) {
          expect((await lost(await staffUser(getContainer(), role), 0)).status).toBe(403);
        }
        expect((await money(id)).open).toEqual([5000]);
        expect((await lost(owner, 0)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 10080, waiting: 0 });
        expect((await received(id)).map((e) => [e.before, e.after, e.actor_user_id])).toEqual([
          [
            { to_collect: 5000, owed: 0 },
            { customer_paid: 0, parcel_not_delivered: true },
            owner.user.id,
          ],
        ]);
        expect(await paidLess(id)).toEqual([[5000, 0]]);
        expect(await cashRows()).toEqual([]);
        // It arrives after all: nothing is open for it, so it is recorded as later money.
        await second.deliver();
        expect(await next(id)).toBeNull();
        expect((await lost(owner, 5000)).status).toBe(409);
        expect((await later(id, 5000, 5000)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: -5000, open: [], recorded: 15080, waiting: 0 });
        expect(await lessRow(id)).toMatchObject({ to_collect: 5000, paid: 0, late: 5000 });
      });

      it("the first parcel's cash recorded, the second delivered, then a return: 5,000 stays open", async () => {
        const { id, second } = await twoParcels();
        expect((await collected(id, 10080)).status).toBe(200);
        await second.ship();
        await second.deliver();
        await bringBack(id, 1);
        expect(await money(id)).toEqual({ owed: 0, open: [5000], recorded: 10080, waiting: 0 });
        expect(await cashRows()).toEqual([[id, null]]);
        expect(await next(id)).toMatchObject({ open: 5000, owed: 0, waiting: false });
      });

      it("the same after a return, with the first parcel's cash not recorded yet", async () => {
        const { id, second } = await twoParcels();
        await second.ship();
        await second.deliver();
        // Both couriers' cash: 15,080, not only what the first parcel was sent to collect.
        expect(await next(id)).toMatchObject({ record: { kind: "all", amount: 15080 } });
        await bringBack(id, 1);
        expect(await money(id)).toEqual({ owed: 10080, open: [15080], recorded: 0, waiting: 0 });
        expect(await cashRows()).toEqual([[id, null]]);
        expect((await collected(id, 15080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: -5000, open: [], recorded: 15080, waiting: 0 });
      });

      /** Booked with a courier's API to collect 10,080, as the connector saves it. */
      const booking = (parcel: string, status: string) =>
        getContainer()
          .resolve(Modules.FULFILLMENT)
          .updateFulfillment(parcel, {
            metadata: {
              cod_amount: 10080,
              courier_booking: {
                courier: "pathao",
                consignment_id: "C1",
                tracking_number: "C1",
                status,
                status_at: new Date().toISOString(),
              },
            },
          });

      it("a booking cancelled before the parcel left by hand: a credit on the way asks staff", async () => {
        const id = await newOrder(2);
        const parcel = await pack(id, 2);
        await booking(parcel.id, "packed");
        await booking(parcel.id, "cancelled");
        await parcel.ship();
        await credit(id, 5000);
        const down = { owed: 5080, open: [10080], recorded: 0, waiting: 0 };
        expect(await money(id)).toEqual(down);
        await parcel.deliver();
        expect(await cashRows()).toEqual([[id, null]]);
        expect(await next(id)).toMatchObject({ open: 10080, owed: 5080, waiting: false });
        expect((await capture(id, 5080)).status).toBe(409);
        expect(await money(id)).toEqual(down);
        expect((await collected(id, 5080)).status).toBe(200);
        expect(await paidLess(id)).toEqual([[10080, 5080]]);
      });

      it("the same with a higher total on the way: what the parcel collected first", async () => {
        const id = await newOrder(2);
        const parcel = await pack(id, 2);
        await booking(parcel.id, "packed");
        await booking(parcel.id, "cancelled");
        await parcel.ship();
        await edit(id, 3);
        await parcel.deliver();
        expect(await next(id)).toMatchObject({ record: { kind: "first", amount: 10080 } });
        expect((await collected(id, 10080)).status).toBe(200);
        expect(await next(id)).toMatchObject({ record: { kind: "ahead", amount: 5000 } });
      });

      it("a higher total while booked, cancelled there, then sent by hand: it goes out with the new amount", async () => {
        const id = await newOrder(2);
        const parcel = await pack(id, 2);
        await booking(parcel.id, "packed");
        await edit(id, 3);
        await booking(parcel.id, "cancelled");
        await parcel.ship();
        expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: 15080, sent: 15080 }]);
        await parcel.deliver();
        expect(await cashRows()).toEqual([[id, 15080]]);
        expect(await next(id)).toMatchObject({ record: { kind: "all", amount: 15080 } });
        expect((await capture(id, 15080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 15080, waiting: 0 });
      });

      it("a cancelled parcel packed again: all that the new one collected is recorded at once", async () => {
        const id = await newOrder(2);
        const first = await pack(id, 2);
        await booking(first.id, "packed");
        await edit(id, 3);
        await booking(first.id, "cancelled");
        expect((await first.cancel()).status).toBe(200);
        const again = await pack(id, 3);
        await again.ship();
        await again.deliver();
        expect(await next(id)).toMatchObject({ record: { kind: "all", amount: 15080 } });
        expect((await capture(id, 15080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 15080, waiting: 0 });
      });

      describe("a credit while a dearer replacement is out with 2,000 that it never brings (#2100)", () => {
        let courier: ReturnType<typeof installFakeCourier>;
        beforeEach(async () => {
          courier = installFakeCourier();
          const connector = CONNECTORS[FAKE_COURIER]!;
          const { settings, secrets } = prepareValues(FAKE_COURIER, connector, FAKE_VALUES);
          await updateConnectorWorkflow(getContainer()).run({
            input: { slug: FAKE_COURIER, actor: { user_id: null, role: null }, settings, secrets },
          });
        });
        afterEach(() => courier.remove());

        /** The first parcel's cash is recorded; the replacement is booked, and then a credit is added. */
        const start = async (off: number, shipped: boolean) => {
          const id = await paidOrder("after", 1);
          const x = await exchange(id, 1, 7000);
          const parcel = await packLine(id, x.added, 1);
          const save = (status: string) =>
            getContainer()
              .resolve(Modules.FULFILLMENT)
              .updateFulfillment(parcel, {
                metadata: {
                  cod_amount: 2000,
                  courier_booking: {
                    courier: FAKE_COURIER,
                    consignment_id: "C2",
                    tracking_number: "TRACK-002", // as in shipLine
                    status,
                    booked_at: "2026-12-01T05:00:00.000Z",
                    status_at: "2026-12-01T05:00:00.000Z",
                  },
                },
              });
          await save("packed");
          if (shipped) await shipLine(id, parcel, x.added);
          await credit(id, off);
          expect(await next(id)).toMatchObject({ open: 2000, owed: 2000 - off, waiting: true });
          return { id, parcel, added: x.added, save };
        };
        const refusedAll = async (id: string, off: number) => {
          for (const amount of [2000, 2000 - off]) {
            expect(refusedAs(await collected(id, amount))).toEqual([409, "not_delivered"]);
          }
          expect(await money(id)).toMatchObject({ recorded: 5080 });
        };
        /** Only what is owed is open now, and that is what the next parcel collects. */
        const lowered = async (id: string, off: number, list: object[] = []) => {
          const left = 2000 - off;
          expect(await money(id)).toMatchObject({ open: left ? [left] : [], recorded: 5080 });
          expect(await paidLess(id)).toEqual([]);
          expect(await cashRows()).toEqual(list);
          if (left) {
            expect(await next(id)).toMatchObject({
              open: left,
              owed: left,
              record: { kind: "ahead", amount: left },
              waiting: false,
            });
            await refusedAll(id, off);
          } else {
            expect(await next(id)).toBeNull();
            expect(refusedAs(await collected(id, 2000))).toEqual([409, "cash_changed"]);
          }
        };
        const notArrived = (id: string, parcel: string, body: object) =>
          post(`/admin/orders/${id}/fulfillments/${parcel}/not-arrived`, body);

        it.each([500, 2000])(
          "coming back, credit %s: nothing to record; closed, only what is owed is open",
          async (off) => {
            const { id, parcel, added, save } = await start(off, true);
            await save("returning");
            await refusedAll(id, off);
            expect(await next(id)).toMatchObject({
              open: 2000,
              record: { kind: "ahead", amount: 2000 - off },
              waiting: false,
            });
            await notArrived(id, parcel, { result: "came_back", sellable: true });
            await lowered(id, off);
            // The next parcel collects it, and then it can be recorded.
            const again = await packLine(id, added, 1);
            await shipLine(id, again, added);
            await post(`/admin/orders/${id}/fulfillments/${again}/mark-as-delivered`);
            if (off < 2000) expect((await collected(id, 2000 - off)).status).toBe(200);
            expect(await money(id)).toMatchObject({ open: [], recorded: 7080 - off });
          },
        );

        it.each([
          [500, false],
          [2000, false],
          [500, true],
        ] as const)(
          "credit %s, the booking is cancelled at the courier (parcel sent: %s): only what is owed is open",
          async (off, shipped) => {
            const { id, parcel } = await start(off, shipped);
            await post(`/admin/orders/${id}/fulfillments/${parcel}/courier-booking/cancel`, {
              reason: "Customer changed mind",
            });
            // Still in the shop: as never booked. Cancelled after it left: the cash list says "Check".
            await lowered(id, off, shipped ? [[id, null]] : []);
          },
        );

        it("the booking is cancelled, but lowering fails: the answer stands and the owner gets the alert", async () => {
          const { id, parcel } = await start(500, false);
          const locking = getContainer().resolve(Modules.LOCKING);
          const execute = locking.execute.bind(locking);
          jest.spyOn(locking, "execute").mockImplementation((async (...args) => {
            if (args[0] === orderMetadataLockKey(id)) throw new Error("test failure");
            return execute(...args);
          }) as typeof locking.execute);
          const error = jest.spyOn(
            getContainer().resolve(ContainerRegistrationKeys.LOGGER),
            "error",
          );
          await cancelAtCourier(id, parcel);
          expect(jobAlerts(error)).toEqual([
            `[jobs] ALERT cash payment not lowered after a parcel was closed or cancelled: ids=${id}`,
          ]);
          expect(await money(id)).toMatchObject({ open: [2000], recorded: 5080 });
        });

        const dueEntries = async (id: string) =>
          (await audits(id))
            .sort((x, y) => +new Date(x.created_at) - +new Date(y.created_at))
            .map((e) => [e.before, e.after, e.actor_user_id]);
        const jobAlerts = (error: jest.SpyInstance) =>
          error.mock.calls
            .map(([line]) => String(line))
            .filter((line) => line.includes("[jobs] ALERT"));
        const cancelAtCourier = (id: string, parcel: string) =>
          post(`/admin/orders/${id}/fulfillments/${parcel}/courier-booking/cancel`, {
            reason: "Customer changed mind",
          });

        it("coming back, and an advance lowers the open cash: the old amount is in the activity log", async () => {
          const { id, save } = await start(500, true);
          await save("returning");
          const known = (await audits(id)).length;
          const accounts = await staffUser(getContainer(), "accounts");
          expect((await advance(id, 1, accounts)).status).toBe(200);
          expect(await money(id)).toMatchObject({ open: [1499], recorded: 5081 });
          const entries = await dueEntries(id);
          expect(entries).toHaveLength(known + 1);
          // owed: on Medusa's balance less the old product, which is still coming back.
          expect(entries.at(-1)).toEqual([
            { owed: 1500, open: 2000 },
            { owed: 1500, open: 1500 },
            accounts.user.id,
          ]);
          // Nothing else changed the amount: no second entry.
          expect((await advance(id, 1, accounts)).status).toBe(200);
          expect(await audits(id)).toHaveLength(known + 1);
        });

        it.each(["updatePaymentSession", "cancelPayment"] as const)(
          "the advance stops half way at %s: alert, the log keeps the amount of before, and a second try works",
          async (step) => {
            const { id, save } = await start(500, true);
            await save("returning");
            const error = jest.spyOn(
              getContainer().resolve(ContainerRegistrationKeys.LOGGER),
              "error",
            );
            const stop = jest
              .spyOn(getContainer().resolve(Modules.PAYMENT), step)
              .mockRejectedValue(new Error("test failure"));
            expect((await advance(id, 1)).status).toBe(500);
            stop.mockRestore();
            const both = await money(id);
            expect([both.open.sort(), both.recorded]).toEqual([[1500, 2000], 5080]);
            expect(jobAlerts(error)).toEqual([
              `[jobs] ALERT cash payment not opened after an order change: ids=${id}`,
            ]);
            expect((await dueEntries(id)).at(-1)).toEqual([
              { owed: 1500, open: 2000 },
              { owed: 1500, open: 3500, failed: true },
              owner.user.id,
            ]);
            expect((await advance(id, 1)).status).toBe(200);
            expect(await money(id)).toMatchObject({ open: [1499], recorded: 5081 });
          },
        );

        it.each([
          ["as much as the first parcel brought", 10080, 5080],
          ["less than it", 7000, 2000],
        ])(
          "a replacement that is to collect %s, which is recorded: the label and the courier get its amount",
          async (_, price, due) => {
            const id = await paidOrder("after", 1);
            const x = await exchange(id, 1, price);
            const parcel = await packLine(id, x.added, 1);
            expect(await cashOf(id, parcel)).toBe(due);
            await post(`/admin/orders/${id}/fulfillments/${parcel}/courier-booking`, {
              courier: FAKE_COURIER,
            });
            expect(courier.parcels.map((p) => p.cod_amount)).toEqual([due]);
            expect(await cashOf(id, parcel)).toBe(due);
            await post(`/admin/orders/${id}/fulfillments/${parcel}/mark-as-delivered`);
            // Two parcels brought cash: the order's page says how much to record.
            expect(await cashRows()).toEqual([[id, null]]);
            expect((await collected(id, due)).status).toBe(200);
            expect(await money(id)).toMatchObject({ open: [], recorded: 5080 + due });
          },
        );

        /** What the label, the order page and Shipments say about this parcel; the invoice names no sum. */
        const saidOf = async (id: string, parcel: string) => {
          const container = getContainer();
          const { labels } = await buildLabels(container, [id], "en", () => true);
          const { rows } = await loadShipments(container, {});
          const exchanges = await orderExchanges(container, [id]);
          return {
            label: labels.find((l) => l.fulfillment_id === parcel)!.cod_amount,
            page: await cashOf(id, parcel),
            shipments: rows.find((r) => r.id === parcel)!.cod_amount,
            invoice: (await exchangeMoneyOf(container, exchanges)).get(id),
          };
        };
        /** Booked alone, or with others. */
        const bookWith = async (how: "single" | "bulk", order_id: string, parcel: string) => {
          if (how === "single") {
            await post(`/admin/orders/${order_id}/fulfillments/${parcel}/courier-booking`, {
              courier: FAKE_COURIER,
            });
          } else {
            const { results } = await post("/admin/courier-bookings", {
              courier: FAKE_COURIER,
              parcels: [{ order_id, fulfillment_id: parcel }],
            });
            expect(results).toMatchObject([{ fulfillment_id: parcel, ok: true }]);
          }
        };
        /** Delivered with 5,080 to collect; the customer got a credit and paid only `paid`. */
        const paidOnly = async (paid: number) => {
          const id = await newOrder(1);
          const first = await pack(id, 1);
          await first.ship();
          await first.deliver();
          await credit(id, 5080 - paid);
          expect((await collected(id, paid)).status).toBe(200);
          expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: paid });
          return id;
        };

        it.each([
          [4580, "single"],
          [4580, "bulk"],
          [0, "single"],
          [0, "bulk"],
        ] as const)(
          "the customer paid only %s of 5,080, and the replacement is to collect 5,080 (%s booking): it gets that amount",
          async (paid, how) => {
            const id = await paidOnly(paid);
            const x = await exchange(id, 1, 10080);
            expect(await money(id)).toMatchObject({ open: [5080] });
            const parcel = await packLine(id, x.added, 1);
            const all = { label: 5080, page: 5080, shipments: 5080, invoice: null };
            expect(await saidOf(id, parcel)).toEqual(all);
            await bookWith(how, id, parcel);
            expect(courier.parcels.map((p) => p.cod_amount)).toEqual([5080]);
            expect(await saidOf(id, parcel)).toEqual(all);
          },
        );

        it("the same, sent or handed over by our own people: the amount is saved with the parcel", async () => {
          for (const ship of [true, false]) {
            const id = await paidOnly(4580);
            const x = await exchange(id, 1, 10080);
            const parcel = await packLine(id, x.added, 1);
            if (ship) await shipLine(id, parcel, x.added);
            await post(`/admin/orders/${id}/fulfillments/${parcel}/mark-as-delivered`);
            const f = await getContainer().resolve(Modules.FULFILLMENT).retrieveFulfillment(parcel);
            expect(f.metadata).toMatchObject({ cod_amount: 5080 });
          }
        });

        it("the customer paid less, then another unit is added: its parcel collects that, and its email says so", async () => {
          const id = await paidOnly(4580);
          await edit(id, 2);
          const parcel = await pack(id, 1);
          expect(await saidOf(id, parcel.id)).toMatchObject({ label: 5000, page: 5000 });
          const ref = { order_id: id, fulfillment_id: parcel.id };
          const email = await emailDataFor(getContainer(), ref, "order-delivery-failed");
          expect(email.parcel).toMatchObject({ n: 2, count: 2, cod_amount: 5000 });
        });

        it("a booking is cancelled before the parcel left: the order page and Shipments say the same", async () => {
          const { id, parcel } = await start(500, false);
          const both = async () => {
            const { parcels } = (await api.get(`/admin/orders/${id}/parcel-events`, opts())).data;
            const { rows } = await loadShipments(getContainer(), {});
            return [
              parcels.find((p: { id: string }) => p.id === parcel).current?.status ?? null,
              rows.find((r) => r.id === parcel)!.status,
            ];
          };
          expect(await both()).toEqual(["packed", "packed"]);
          await cancelAtCourier(id, parcel);
          expect(await both()).toEqual([null, null]);
        });

        it("a parcel went out with 0 by mistake: the first amount is never offered or recorded again", async () => {
          const id = await paidOrder("after", 1);
          const x = await exchange(id, 1, 10080);
          const parcel = await packLine(id, x.added, 1);
          await getContainer()
            .resolve(Modules.FULFILLMENT)
            .updateFulfillment(parcel, { metadata: { cod_amount: 0 } });
          await shipLine(id, parcel, x.added);
          const batch = async () =>
            (await post("/admin/cod-cash", { orders: [{ order_id: id, amount: 5080 }] })).results;
          const unsure = async () => {
            expect((await parcelCash(id)).uncollected).toBe(5080);
            expect(await cashRows()).toEqual([[id, null]]);
            expect(await batch()).toMatchObject([{ order_id: id, result: "check" }]);
            expect(await money(id)).toMatchObject({ open: [5080], recorded: 5080 });
          };
          await unsure();
          await post(`/admin/orders/${id}/fulfillments/${parcel}/mark-as-delivered`);
          await unsure();
          // Staff who know that this money came in record it on the order's page.
          expect((await collected(id, 5080)).status).toBe(200);
          expect(await money(id)).toMatchObject({ open: [], recorded: 10160 });
          expect((await parcelCash(id)).uncollected).toBe(0);
          expect(await cashRows()).toEqual([]);
        });

        it("the first parcel's cash is recorded and a unit is added: no warning while its parcel is to come", async () => {
          const id = await paidOrder("after", 1);
          await edit(id, 2);
          expect(await money(id)).toMatchObject({ open: [5000] });
          expect((await parcelCash(id)).uncollected).toBe(0);
          const parcel = await pack(id, 1);
          expect((await parcelCash(id)).uncollected).toBe(0);
          await parcel.ship();
          expect((await parcelCash(id)).uncollected).toBe(0);
        });

        it("the design doc's query lists the orders whose replacement went out with 0 by mistake", async () => {
          const doc = readFileSync(
            join(__dirname, "../../../../docs/architecture/cod-open-payment.md"),
            "utf8",
          );
          const query = [...doc.matchAll(/```sql\n([\s\S]*?)```/g)]
            .map((q) => q[1]!)
            .find((q) => q.includes("sent_with_0_at"))!;
          const fulfillments = getContainer().resolve(Modules.FULFILLMENT);
          const replaced = async (id: string, price: number, saved?: number) => {
            const { added } = await exchange(id, 1, price);
            const parcel = await packLine(id, added, 1);
            if (saved === undefined) return;
            await fulfillments.updateFulfillment(parcel, { metadata: { cod_amount: saved } });
            await shipLine(id, parcel, added);
          };
          const open = await paidOrder("after", 1);
          await replaced(open, 10080, 0);
          const less = await paidOnly(4580);
          await replaced(less, 10080, 0);
          const twice = await paidOrder("after", 1);
          await replaced(twice, 10080, 0);
          expect((await collected(twice, 5080)).status).toBe(200);

          // Not listed: one at the same price, one that left with its amount, one still in the shop, and a
          // first parcel whose cash is not recorded or without a saved amount.
          await replaced(await paidOrder("after", 1), 5000, 0);
          await replaced(await paidOrder("after", 1), 10080, 5080);
          await replaced(await paidOrder("after", 1), 10080);
          for (const saved of [true, false]) {
            const id = await newOrder(1);
            const first = await pack(id, 1);
            await first.ship();
            await first.deliver();
            if (!saved) {
              await fulfillments.updateFulfillment(first.id, { metadata: { cod_amount: null } });
              expect((await capture(id)).status).toBe(200);
            }
            await replaced(id, 10080, 0);
          }

          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const { rows } = (await pg.raw(query)) as { rows: Record<string, unknown>[] };
          expect(
            rows.map((r) => [
              Number(r.first_parcel_brought),
              Number(r.still_open),
              Number(r.recorded_after_it_left),
            ]),
          ).toEqual([
            [5080, 5080, 0],
            [5080, 5080, 0],
            [5080, 0, 5080],
          ]);
        });

        it("the first parcel's cash is not recorded yet: the replacement never collects it again", async () => {
          const id = await newOrder(1);
          const first = await pack(id, 1);
          await first.ship();
          await first.deliver();
          const same = await exchange(id, 1, 5000);
          const parcel = await packLine(id, same.added, 1);
          // 5,080 is open, and the first parcel's courier has it.
          expect(await cashOf(id, parcel)).toBe(0);
          expect((await collected(id, 5080)).status).toBe(200);
          expect(await cashOf(id, parcel)).toBe(0);

          const other = await newOrder(1);
          const sent = await pack(other, 1);
          await sent.ship();
          await sent.deliver();
          const dearer = await exchange(other, 1, 10080);
          const next_ = await packLine(other, dearer.added, 1);
          expect(await cashOf(other, next_)).toBeNull();
          const res = await send(`/admin/orders/${other}/fulfillments/${next_}/courier-booking`, {
            courier: FAKE_COURIER,
          });
          expect(res.status).toBe(400);
          expect(courier.parcels).toEqual([]);
        });

        it("the same with the only parcel, before any delivery", async () => {
          const id = await newOrder(2);
          const parcel = await pack(id, 2);
          await parcel.ship();
          await credit(id, 500);
          await booking(parcel.id, "returning");
          expect(await money(id)).toMatchObject({ owed: 9580, open: [10080] });
          expect((await advance(id, 1)).status).toBe(200);
          expect(await money(id)).toMatchObject({ owed: 9579, open: [9579], recorded: 1 });
          expect(await dueEntries(id)).toEqual([
            [{ owed: 9580, open: 10080 }, { owed: 9580, open: 9580 }, owner.user.id],
          ]);
        });

        it("all goods came back while the parcel with the cash is coming back: no delivery charge to give up", async () => {
          const id = await newOrder(2);
          const first = await pack(id, 1);
          const second = await pack(id, 1);
          await second.ship(); // collects nothing
          await second.deliver();
          await first.ship();
          await bringBack(id, 2);
          await booking(first.id, "returning");
          const was = await money(id);
          expect(await next(id)).toMatchObject({ open: 10080, owed: 80, give_up: null });
          const body = { amount: 80, note: "Customer refused it" };
          expect(refusedAs(await send(`/admin/orders/${id}/give-up-delivery`, body))[0]).toBe(409);
          expect(await money(id)).toEqual(was);
          const { credit_lines } = await graph<{ credit_lines: object[] }>(["credit_lines.id"], id);
          expect(credit_lines).toEqual([]);
          const given = await getContainer()
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "payment.delivery_given_up", entity_id: id });
          expect(given).toEqual([]);
        });

        it("the old payment cannot be closed: alert, and the log keeps the amount of before", async () => {
          const { id, parcel } = await start(500, false);
          const error = jest.spyOn(
            getContainer().resolve(ContainerRegistrationKeys.LOGGER),
            "error",
          );
          const close = jest
            .spyOn(getContainer().resolve(Modules.PAYMENT), "updatePaymentSession")
            .mockRejectedValue(new Error("test failure"));
          await cancelAtCourier(id, parcel);
          close.mockRestore();
          expect((await money(id)).open.sort()).toEqual([1500, 2000]);
          expect(jobAlerts(error)).toContain(
            `[jobs] ALERT cash payment not lowered after a parcel was closed or cancelled: ids=${id}`,
          );
          expect((await dueEntries(id)).at(-1)).toMatchObject([
            { owed: 1500, open: 2000 },
            { owed: 1500, open: 3500, failed: true },
            owner.user.id,
          ]);
        });

        it("an online payment has no result yet, so nothing is lowered: the owner gets the alert", async () => {
          const { id, parcel } = await start(500, false);
          await besideBkash(id, "open");
          const error = jest.spyOn(
            getContainer().resolve(ContainerRegistrationKeys.LOGGER),
            "error",
          );
          await cancelAtCourier(id, parcel);
          expect(jobAlerts(error)).toEqual([
            `[jobs] ALERT cash payment not lowered after a parcel was closed or cancelled: ids=${id}`,
          ]);
          expect(await money(id)).toMatchObject({ recorded: 5080 });
        });

        it.each([500, 2000])("lost, credit %s: the same", async (off) => {
          const { id, parcel, save } = await start(off, true);
          await save("returning");
          await notArrived(id, parcel, { result: "lost", note: "The courier cannot find it" });
          await lowered(id, off);
        });
      });
    });
  },
});
