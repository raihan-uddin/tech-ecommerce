import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createInventoryLevelsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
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
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();
const opts = (headers: object) => ({ headers, validateStatus: () => true });
const HOUR = 60 * 60 * 1000;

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
      async function setup() {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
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
          place,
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

      it("an order staff have a change open on is skipped and logged, then cancelled by the next run", async () => {
        const { container, owner, place, setHold, switchedOn, reserved, statusOf, audits } =
          await setup();
        const editing = await place(true, 30);
        expect((await setHold(24)).status).toBe(200);
        await switchedOn(100);
        expect(
          (await api.post("/admin/order-edits", { order_id: editing }, opts(owner.headers))).status,
        ).toBe(200);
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
        expect(await expirePickupHolds(container)).toBe(0);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(`order ${editing} skipped`));
        warn.mockRestore();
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
        const { container, place, setHold, switchedOn, reserved, statusOf, audits } = await setup();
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
      });
    });
  },
});
