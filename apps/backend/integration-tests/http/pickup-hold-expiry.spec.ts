import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  confirmOrderEditRequestWorkflow,
  createInventoryLevelsWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { expirePickupHolds, failedHolds } from "../../src/jobs/expire-pickup-holds";
import { pickupHold } from "../../src/lib/pickup-hold";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  seedStore,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import orderCanceledEmail from "../../src/subscribers/order-canceled-email";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const [client, secondClient] = loadAllClients();
const opts = (headers: object) => ({ headers, validateStatus: () => true });
const HOUR = 60 * 60 * 1000;

type Collection = {
  id: string;
  status: string;
  amount: number;
  authorized_amount: number;
  captured_amount: number;
  refunded_amount: number;
  payments: {
    id: string;
    provider_id: string;
    amount: number;
    canceled_at: string | null;
    captured_at: string | null;
    refunds: unknown[];
  }[];
};

// Pickup hold time (issue 524): unpaid "Pay at showroom" pickup orders are cancelled once the
// hold time of Admin → Payments has passed, and Medusa's cancel-order workflow releases their
// stock. Paid, packed, cash-on-delivery and newer orders are never touched.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("pickup hold expiry (issue 524)", () => {
      beforeEach(async () => {
        failedHolds.clear();
        await seedRoles(getContainer());
      });

      /** A stocked product (20 at every location) and helpers on the orders placed for it. */
      async function setup(seed = client!) {
        const container = getContainer();
        const seeded = await seedStore(container, seed);
        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: `Stocked camera ${Date.now()}`,
                status: ProductStatus.PUBLISHED,
                shipping_profile_id: profile!.id,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 3500 }],
                  },
                ],
              },
            ],
          },
        });
        const variantId = result[0]!.variants[0]!.id;
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const { data } = await query.graph({
          entity: "product_variant",
          fields: ["inventory_items.inventory_item_id"],
          filters: { id: variantId },
        });
        const inventoryItemId = (data[0] as { inventory_items: { inventory_item_id: string }[] })
          .inventory_items[0]!.inventory_item_id;
        await createInventoryLevelsWorkflow(container).run({
          input: {
            inventory_levels: seeded.locationIds.map((location_id) => ({
              inventory_item_id: inventoryItemId,
              location_id,
              stocked_quantity: 20,
            })),
          },
        });
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw(sql: string, bindings: unknown[]): Promise<unknown>;
        };
        const owner = await staffUser(container, "owner");
        /** An order of 2, placed `hoursAgo` hours ago. */
        const place = async (pickup: boolean, hoursAgo: number) => {
          const { order } = await placeOrder(api, container, {
            option: pickup ? STORE_PICKUP : DELIVERY_DHAKA,
            provider: pickup ? SHOWROOM_PROVIDER : COD_PROVIDER,
            variantId,
            quantity: 2,
            seed,
          }).catch((err: { response?: { data?: unknown } }) => {
            throw new Error(`checkout: ${JSON.stringify(err.response?.data)}`);
          });
          await pg.raw(`update "order" set created_at = ? where id = ?`, [
            new Date(Date.now() - hoursAgo * HOUR).toISOString(),
            order.id,
          ]);
          return order.id;
        };
        return {
          container,
          owner,
          pg,
          place,
          /** The order's payments and their collections, as the admin's order page reads them. */
          payments: async (id: string) => {
            const { data: rows } = await query.graph({
              entity: "order",
              fields: [
                "payment_collections.id",
                "payment_collections.status",
                "payment_collections.amount",
                "payment_collections.authorized_amount",
                "payment_collections.captured_amount",
                "payment_collections.refunded_amount",
                "payment_collections.payments.*",
                "payment_collections.payments.refunds.id",
              ],
              filters: { id },
            });
            const [collection, ...more] = (
              rows[0] as unknown as { payment_collections: (Collection | undefined)[] }
            ).payment_collections;
            expect(more).toHaveLength(0);
            return collection!;
          },
          /**
           * The orders with an "order cancelled" email, once these have theirs: it is queued shortly
           * after the cancel. An email of the test before may still arrive here too.
           */
          cancelEmails: async (...ids: string[]) => {
            for (let i = 0; ; i++) {
              const sent = await container
                .resolve(Modules.NOTIFICATION)
                .listNotifications({ resource_type: "order" });
              const of = sent
                .filter((n) => n.template === "order-canceled")
                .map((n) => n.resource_id as string);
              if (i === 100 || ids.every((id) => of.includes(id))) return of;
              await new Promise((r) => setTimeout(r, 100));
            }
          },
          setHold: (hours: unknown, headers: object = owner.headers) =>
            api.post(
              "/admin/settings/payments",
              { value: { methods: [], pickup_hold_hours: hours } },
              opts(headers),
            ),
          /** Moves the moment the hold time was switched on back, as if set that long ago. */
          switchedOn: (hoursAgo: number) =>
            pg.raw(
              `update shop_setting set value = jsonb_set(value, '{pickup_hold_since}', to_jsonb(?::text))
                where key = 'payments'`,
              [new Date(Date.now() - hoursAgo * HOUR).toISOString()],
            ),
          reserved: async () => {
            const levels = await container
              .resolve(Modules.INVENTORY)
              .listInventoryLevels({ inventory_item_id: inventoryItemId });
            return levels.reduce((n, l) => n + Number(l.reserved_quantity), 0);
          },
          statusOf: async (id: string) =>
            (await container.resolve(Modules.ORDER).retrieveOrder(id, { select: ["status"] }))
              .status,
          detail: async (id: string) => {
            const { data: rows } = await query.graph({
              entity: "order",
              fields: ["items.id", "items.quantity", "payment_collections.payments.id"],
              filters: { id },
            });
            return rows[0] as unknown as {
              items: { id: string; quantity: number }[];
              payment_collections: { payments: { id: string }[] }[];
            };
          },
          audits: (id: string) =>
            container
              .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
              .listAuditEntries({ action: "order.pickup_hold_expired", entity_id: id }),
        };
      }

      it("no hold time set: an unpaid pickup order is never cancelled", async () => {
        const { container, place, reserved, statusOf, setHold } = await setup();
        const old = await place(true, 24 * 365);
        expect(await pickupHold(container)).toBeNull();
        expect(await expirePickupHolds(container)).toBe(0);
        // Saved without a hold time, and with an empty one: the same.
        expect((await setHold(undefined)).status).toBe(200);
        expect(await expirePickupHolds(container)).toBe(0);
        expect((await setHold(null)).status).toBe(200);
        expect(await pickupHold(container)).toBeNull();
        expect(await expirePickupHolds(container)).toBe(0);
        expect(await statusOf(old)).toBe("pending");
        expect(await reserved()).toBe(2);
      });

      it("the hold time is a whole number of hours, saved by a role with settings.edit", async () => {
        const { container, setHold } = await setup();
        for (const bad of [0, -1, 1.5, 721, "24"]) {
          expect((await setHold(bad)).status).toBe(400);
        }
        const support = await staffUser(container, "support_readonly");
        expect((await setHold(24, support.headers)).status).toBe(403);
        expect(await pickupHold(container)).toBeNull();
        expect((await setHold(24)).status).toBe(200);
        expect(await pickupHold(container)).toMatchObject({ hours: 24 });
      });

      it("cancels the expired unpaid pickup order and releases its stock; nothing else", async () => {
        const { container, owner, place, setHold, switchedOn, reserved, statusOf, detail, audits } =
          await setup();
        const expired = await place(true, 25);
        const fresh = await place(true, 23);
        const paid = await place(true, 25);
        const packed = await place(true, 25);
        const cod = await place(false, 25);
        // Paid at the counter.
        const payment = (await detail(paid)).payment_collections[0]!.payments[0]!.id;
        expect(
          (await api.post(`/admin/payments/${payment}/capture`, {}, opts(owner.headers))).status,
        ).toBe(200);
        // Packed: the stock leaves the shelf, so there is no reservation to release.
        const items = (await detail(packed)).items.map((i) => ({
          id: i.id,
          quantity: Number(i.quantity),
        }));
        expect(
          (await api.post(`/admin/orders/${packed}/fulfillments`, { items }, opts(owner.headers)))
            .status,
        ).toBe(200);
        const before = await reserved();
        expect(before).toBeGreaterThanOrEqual(8);

        expect((await setHold(24)).status).toBe(200);
        await switchedOn(100);
        expect(await expirePickupHolds(container)).toBe(1);

        expect(await statusOf(expired)).toBe("canceled");
        expect(await reserved()).toBe(before - 2);
        for (const id of [fresh, paid, packed, cod]) {
          expect(await statusOf(id)).toBe("pending");
          expect(await audits(id)).toHaveLength(0);
        }
        // Audited as the system, with the hold time that applied.
        const [entry, ...more] = await audits(expired);
        expect(more).toHaveLength(0);
        expect(entry).toMatchObject({
          actor_user_id: null,
          actor_role: null,
          source: "system",
          entity_type: "order",
          after: { status: "canceled", hold_hours: 24, placed_at: expect.any(String) },
        });
        // The customer's "order cancelled" email is queued (by the `order.canceled` subscriber,
        // shortly after), once, for this order only.
        const cancelEmails = async () =>
          (
            (await container.resolve(Modules.NOTIFICATION).listNotifications({
              resource_id: [expired, fresh, paid, packed, cod],
            })) as unknown as { template: string; idempotency_key: string }[]
          )
            .filter((n) => n.template === "order-canceled")
            .map((n) => n.idempotency_key);
        for (let i = 0; i < 50 && !(await cancelEmails()).length; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(await cancelEmails()).toEqual([`order-canceled:${expired}`]);

        // A second run, and two runs at once, change nothing more.
        expect(await expirePickupHolds(container)).toBe(0);
        expect(
          await Promise.all([expirePickupHolds(container), expirePickupHolds(container)]),
        ).toEqual([0, 0]);
        expect(await reserved()).toBe(before - 2);
        expect(await audits(expired)).toHaveLength(1);
        expect(await cancelEmails()).toHaveLength(1);
      });

      it("two runs at once cancel an order once", async () => {
        const { container, place, setHold, switchedOn, reserved, statusOf, audits } = await setup();
        const first = await place(true, 30);
        const second = await place(true, 30);
        expect((await setHold(24)).status).toBe(200);
        await switchedOn(100);
        const counts = await Promise.all([
          expirePickupHolds(container),
          expirePickupHolds(container),
        ]);
        expect(counts[0]! + counts[1]!).toBe(2);
        for (const id of [first, second]) {
          expect(await statusOf(id)).toBe("canceled");
          expect(await audits(id)).toHaveLength(1);
        }
        expect(await reserved()).toBe(0);
      });

      it("an order staff have a change open on is skipped, also when it opens during the run, then cancelled by a later run", async () => {
        const { container, owner, place, setHold, switchedOn, reserved, statusOf, audits } =
          await setup();
        const editing = await place(true, 30);
        expect((await setHold(24)).status).toBe(200);
        await switchedOn(100);
        const payments = async () =>
          (
            await container.resolve(ContainerRegistrationKeys.QUERY).graph({
              entity: "order",
              fields: ["payment_collections.payments.canceled_at"],
              filters: { id: editing },
            })
          ).data[0];
        const before = await payments();
        const warn = jest.spyOn(container.resolve(ContainerRegistrationKeys.LOGGER), "warn");
        // Staff begin an edit after the job has listed the order, before it takes the lock.
        const locking = container.resolve(Modules.LOCKING);
        const execute = locking.execute.bind(locking);
        const lock = jest.spyOn(locking, "execute").mockImplementationOnce(async (...args) => {
          const body = { order_id: editing };
          const res = await api.post("/admin/order-edits", body, opts(owner.headers));
          expect(res.status).toBe(200);
          return execute(...args);
        });
        expect(await expirePickupHolds(container)).toBe(0);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(`order ${editing} skipped`));
        warn.mockRestore();
        // The next run does not even read it.
        lock.mockClear();
        expect(await expirePickupHolds(container)).toBe(0);
        expect(lock).not.toHaveBeenCalled();
        lock.mockRestore();
        expect(await statusOf(editing)).toBe("pending");
        expect(await payments()).toEqual(before);
        expect(JSON.stringify(before)).toContain('"canceled_at":null');
        expect(await reserved()).toBe(2);
        expect(await audits(editing)).toHaveLength(0);
        expect(failedHolds.size).toBe(0);

        expect(
          (await api.delete(`/admin/order-edits/${editing}`, opts(owner.headers))).status,
        ).toBe(200);
        expect(await expirePickupHolds(container)).toBe(1);
        expect(await statusOf(editing)).toBe("canceled");
      });

      it("the hold counts from when the order was placed, at the time of the run", async () => {
        const { container, place, setHold, switchedOn, statusOf } = await setup();
        const order = await place(true, 10);
        expect((await setHold(12)).status).toBe(200);
        await switchedOn(100);
        expect(await expirePickupHolds(container)).toBe(0);
        expect(await expirePickupHolds(container, new Date(Date.now() + 3 * HOUR))).toBe(1);
        expect(await statusOf(order)).toBe("canceled");
      });

      it("switching the hold on never cancels old orders at once: they count from the switch-on", async () => {
        const { container, place, setHold, statusOf } = await setup();
        const old = await place(true, 24 * 30);
        const at = (hours: number) => new Date(Date.now() + hours * HOUR);
        // A switch-on time in the request is ignored: the server stamps its own.
        const sent = await api.post(
          "/admin/settings/payments",
          {
            value: {
              methods: [],
              pickup_hold_hours: 24,
              pickup_hold_since: "2000-01-01T00:00:00.000Z",
            },
          },
          opts((await staffUser(container, "owner")).headers),
        );
        expect(sent.status).toBe(200);
        const on = (await pickupHold(container))!.since.getTime();
        expect(Math.abs(on - Date.now())).toBeLessThan(60 * 1000);

        expect(await expirePickupHolds(container)).toBe(0);
        expect(await expirePickupHolds(container, at(23))).toBe(0);
        expect(await statusOf(old)).toBe("pending");
        // Other hours keep the switch-on time; off and on again starts it anew.
        expect((await setHold(48)).status).toBe(200);
        expect((await pickupHold(container))!.since.getTime()).toBe(on);
        expect((await setHold(null)).status).toBe(200);
        expect(await pickupHold(container)).toBeNull();
        await new Promise((r) => setTimeout(r, 20));
        expect((await setHold(24)).status).toBe(200);
        expect((await pickupHold(container))!.since.getTime()).toBeGreaterThan(on);

        expect(await expirePickupHolds(container, at(25))).toBe(1);
        expect(await statusOf(old)).toBe("canceled");
      });

      it("an order whose cancel fails is undone, left out for a day, then tried again", async () => {
        const { container, place, setHold, switchedOn, reserved, statusOf, ...rest } =
          await setup();
        const { audits, cancelEmails } = rest;
        const failing = await place(true, 40);
        const fine = await place(true, 30);
        expect((await setHold(24)).status).toBe(200);
        await switchedOn(100);
        // The audit entry of the first (oldest) order cannot be written: its cancel is undone.
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const write = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("audit is down"));
        expect(await expirePickupHolds(container)).toBe(1);
        write.mockRestore();
        expect(await statusOf(failing)).toBe("pending");
        expect(await statusOf(fine)).toBe("canceled");
        expect(await reserved()).toBe(2);
        expect(await audits(failing)).toHaveLength(0);
        expect([...failedHolds.keys()]).toEqual([failing]);

        // It takes no place in the next runs, until a day has passed.
        expect(await expirePickupHolds(container)).toBe(0);
        expect(await expirePickupHolds(container, new Date(Date.now() + 23 * HOUR))).toBe(0);
        expect(await statusOf(failing)).toBe("pending");
        expect(await expirePickupHolds(container, new Date(Date.now() + 25 * HOUR))).toBe(1);
        expect(await statusOf(failing)).toBe("canceled");
        expect(await reserved()).toBe(0);
        expect(await audits(failing)).toHaveLength(1);
        expect(failedHolds.size).toBe(0);
        // Both emails now, so none of them ends up in the next test.
        expect(await cancelEmails(fine, failing)).toEqual(expect.arrayContaining([fine, failing]));
      });

      /** Fails this order's cancel at its last step: the audit entry cannot be written. */
      const failCancel = (container: ReturnType<typeof getContainer>, id: string) => {
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const create = audit.createAuditEntries.bind(audit) as (e: unknown) => Promise<never>;
        return jest.spyOn(audit, "createAuditEntries").mockImplementation(((entry: unknown) => {
          const text = JSON.stringify(entry);
          return text.includes("order.pickup_hold_expired") && text.includes(id)
            ? Promise.reject(new Error("audit is down"))
            : create(entry);
        }) as never);
      };

      it("an undone cancel leaves the order payable at the counter, with no refund and no email", async () => {
        const { container, owner, place, setHold, switchedOn, reserved, statusOf, ...rest } =
          await setup();
        const { payments, cancelEmails } = rest;
        const undone = await place(true, 40);
        const fine = await place(true, 30);
        expect((await setHold(24)).status).toBe(200);
        await switchedOn(100);
        const old = await payments(undone);
        const spy = failCancel(container, undone);
        expect(await expirePickupHolds(container)).toBe(1);
        spy.mockRestore();
        expect(await statusOf(undone)).toBe("pending");
        expect(await reserved()).toBe(2);

        // Medusa leaves the payment cancelled; a new one of the same method and amount takes over.
        const now = await payments(undone);
        expect(now).toMatchObject({
          id: old.id,
          status: "authorized",
          amount: 7000,
          authorized_amount: 7000,
          captured_amount: 0,
        });
        expect(now.payments).toHaveLength(2);
        const closed = now.payments.find((p) => p.id === old.payments[0]!.id)!;
        const open = now.payments.find((p) => p.id !== closed.id)!;
        expect(closed.canceled_at).not.toBeNull();
        expect(open).toMatchObject({
          provider_id: SHOWROOM_PROVIDER,
          amount: 7000,
          canceled_at: null,
          captured_at: null,
        });

        // The other order's email comes later than the undone one's would have.
        const emailed = await cancelEmails(fine);
        expect(emailed).toContain(fine);
        expect(emailed).not.toContain(undone);
        // Even if the event did go out: the order is open, so the customer is told nothing.
        await orderCanceledEmail({
          event: { name: "order.canceled", data: { id: undone } },
          container,
        } as never);
        expect(await cancelEmails()).not.toContain(undone);

        // Paid at the counter, the full amount once; then the hold never touches it again.
        const pay = (id: string) =>
          api.post(`/admin/payments/${id}/capture`, {}, opts(owner.headers));
        expect((await pay(closed.id)).status).toBe(400);
        expect((await pay(open.id)).status).toBe(200);
        failedHolds.clear();
        expect(await expirePickupHolds(container)).toBe(0);
        const paid = await payments(undone);
        expect(paid).toMatchObject({ status: "completed", captured_amount: 7000 });
        expect(paid.refunded_amount).toBe(0);
        expect(paid.payments.flatMap((p) => p.refunds)).toHaveLength(0);
        expect(await statusOf(undone)).toBe("pending");
      });

      it("a repair that fails half-way is tried again; the next expiry cancels the new payment", async () => {
        const { container, place, setHold, switchedOn, payments, statusOf } = await setup();
        const order = await place(true, 40);
        expect((await setHold(24)).status).toBe(200);
        await switchedOn(100);
        const authorize = jest
          .spyOn(container.resolve(Modules.PAYMENT), "authorizePaymentSession")
          .mockRejectedValueOnce(new Error("database is away"));
        for (let run = 1; run <= 2; run++) {
          const spy = failCancel(container, order);
          failedHolds.clear();
          expect(await expirePickupHolds(container)).toBe(0);
          spy.mockRestore();
          const { payments: all, ...collection } = await payments(order);
          expect(collection).toMatchObject({ status: "authorized", authorized_amount: 7000 });
          expect(all).toHaveLength(run + 1);
          expect(all.filter((p) => !p.canceled_at)).toHaveLength(1);
        }
        expect(authorize).toHaveBeenCalledTimes(3); // the failed one, its retry, the second run
        authorize.mockRestore();

        failedHolds.clear();
        expect(await expirePickupHolds(container)).toBe(1);
        expect(await statusOf(order)).toBe("canceled");
        expect((await payments(order)).payments.filter((p) => !p.canceled_at)).toHaveLength(0);
      });

      it("payment recorded on an edited order while the hold cancels it: never a refund, never money on a cancelled order", async () => {
        const { container, owner, pg, place, setHold, switchedOn, detail, statusOf } =
          await setup();
        expect((await setHold(24)).status).toBe(200);
        await switchedOn(100);
        const post = (path: string, body: object = {}) => api.post(path, body, opts(owner.headers));
        const refund = jest.spyOn(container.resolve(Modules.PAYMENT), "refundPayment");
        const orders = container.resolve(Modules.ORDER);
        for (const [during, earlierRelease] of [
          [true, true],
          [false, true],
          [true, false],
          [false, false],
        ]) {
          const id = await place(true, 40);
          const edit = `/admin/order-edits/${id}`;
          const item = (await detail(id)).items[0]!.id;
          for (const [path, body] of [
            ["/admin/order-edits", { order_id: id }],
            [`${edit}/items/item/${item}`, { quantity: 1 }],
            [`${edit}/request`, {}],
          ] as const) {
            expect((await post(path, body)).status).toBe(200);
          }
          // Our route opens the payment again (issue 1845); an earlier release left none.
          if (earlierRelease) {
            await confirmOrderEditRequestWorkflow(container).run({
              input: { order_id: id, confirmed_by: "" },
            });
          } else {
            expect((await post(`${edit}/confirm`)).status).toBe(200);
          }
          const rows = async (query: string) =>
            ((await pg.raw(query, [id])) as { rows: Record<string, unknown>[] }).rows;
          const due = await rows(
            earlierRelease
              ? `select pc.id from order_payment_collection opc
                   join payment_collection pc on pc.id = opc.payment_collection_id
                  where opc.order_id = ? and pc.status = 'not_paid'`
              : `select p.id from order_payment_collection opc
                   join payment p on p.payment_collection_id = opc.payment_collection_id
                  where opc.order_id = ? and p.canceled_at is null`,
          );
          expect(due).toHaveLength(1);
          const pay = () =>
            earlierRelease
              ? post(`/admin/payment-collections/${due[0]!.id}/mark-as-paid`, { order_id: id })
              : post(`/admin/payments/${due[0]!.id}/capture`);

          let paid!: ReturnType<typeof pay>;
          if (during) {
            // Staff press it in the middle of the cancel; it has to wait for the order's lock.
            const cancel = orders.cancel.bind(orders) as (...a: unknown[]) => Promise<never>;
            const spy = jest.spyOn(orders, "cancel").mockImplementationOnce((async (
              ...args: unknown[]
            ) => {
              paid = pay();
              await new Promise((r) => setTimeout(r, 1000));
              return cancel(...args);
            }) as never);
            expect(await expirePickupHolds(container)).toBe(1);
            spy.mockRestore();
            expect((await paid).status).toBeGreaterThanOrEqual(400);
          } else {
            paid = pay();
            await expirePickupHolds(container);
          }
          const taken = await rows(
            `select p.id from order_payment_collection opc
               join payment p on p.payment_collection_id = opc.payment_collection_id
              where opc.order_id = ? and p.captured_at is not null`,
          );
          const status = await statusOf(id);
          expect(taken).toHaveLength((await paid).status === 200 ? 1 : 0);
          expect(status).toBe(taken.length ? "pending" : "canceled");
        }
        expect(refund).not.toHaveBeenCalled();
        refund.mockRestore();
      });

      it("orders that can never expire are not read, so they cannot fill a batch", async () => {
        const { container, pg, place, setHold, switchedOn, payments, statusOf } = await setup();
        const delivery = await place(true, 60);
        const noShipping = await place(true, 55);
        const mixed = await place(true, 50);
        const edited = await place(true, 40);
        const due = await place(true, 30);
        const [option] = (
          await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] })
        ).filter((o) => o.type.code === DELIVERY_DHAKA);
        const methodsOf = `(select shipping_method_id from order_shipping where order_id = ?)`;
        // Showroom payment on an order that is not a pickup.
        await pg.raw(
          `update order_shipping_method set shipping_option_id = ? where id in ${methodsOf}`,
          [option!.id, delivery],
        );
        await pg.raw(`update order_shipping set deleted_at = now() where order_id = ?`, [
          noShipping,
        ]);
        // A second, uncaptured payment by another method.
        const module = container.resolve(Modules.PAYMENT);
        const session = await module.createPaymentSession((await payments(mixed)).id, {
          provider_id: COD_PROVIDER,
          amount: 100,
          currency_code: "bdt",
          data: {},
        });
        await module.authorizePaymentSession(session.id, {});
        // Changed by staff: an older version of the order had home delivery. Only the current counts.
        await pg.raw(
          `insert into order_shipping_method (id, name, amount, raw_amount, shipping_option_id)
           values ('ordsm_old', 'Old', 60, '{"value": "60"}', ?)`,
          [option!.id],
        );
        await pg.raw(
          `insert into order_shipping (id, order_id, version, shipping_method_id)
           values ('ordspmv_old', ?, 0, 'ordsm_old')`,
          [edited],
        );

        expect((await setHold(24)).status).toBe(200);
        await switchedOn(100);
        // The job takes an order's lock before it reads the order, so the locks show what it picked.
        const lock = jest.spyOn(container.resolve(Modules.LOCKING), "execute");
        expect(await expirePickupHolds(container)).toBe(2);
        const locked = JSON.stringify(lock.mock.calls.map(([keys]) => keys));
        lock.mockRestore();
        for (const id of [delivery, noShipping, mixed]) expect(locked).not.toContain(id);
        for (const id of [edited, due]) expect(locked).toContain(id);
        for (const id of [delivery, noShipping, mixed]) expect(await statusOf(id)).toBe("pending");
        for (const id of [edited, due]) expect(await statusOf(id)).toBe("canceled");
      });

      it("a hold time without its switch-on moment expires nothing", async () => {
        const { container, pg, place, setHold, switchedOn, statusOf } = await setup();
        const old = await place(true, 24 * 30);
        expect((await setHold(24)).status).toBe(200);
        await pg.raw(
          `update shop_setting set value = value - 'pickup_hold_since' where key = 'payments'`,
          [],
        );
        expect(await expirePickupHolds(container)).toBe(0);
        expect(await statusOf(old)).toBe("pending");
        // The same order is due as soon as the moment is there.
        await switchedOn(100);
        expect(await expirePickupHolds(container)).toBe(1);
      });

      it("works the same for a shop seeded from the second client", async () => {
        expect(secondClient).toBeDefined();
        const { container, place, setHold, switchedOn, reserved, statusOf } =
          await setup(secondClient);
        const pickup = await place(true, 30);
        const cod = await place(false, 30);
        expect((await setHold(24)).status).toBe(200);
        await switchedOn(100);
        expect(await expirePickupHolds(container)).toBe(1);
        expect(await statusOf(pickup)).toBe("canceled");
        expect(await statusOf(cod)).toBe("pending");
        expect(await reserved()).toBe(2);
      });
    });
  },
});
