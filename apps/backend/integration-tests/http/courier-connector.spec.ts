import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { syncCourierStatuses } from "../../src/lib/courier-api/booking";
import {
  FAKE_COURIER,
  FAKE_VALUES,
  installFakeCourier,
} from "../../src/lib/courier-api/__tests__/fake-connector";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { INTEGRATIONS_MODULE } from "../../src/modules/integrations";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import type IntegrationsModuleService from "../../src/modules/integrations/service";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// The shared courier code (#438, #856): status callback, cancel, bulk booking, lookups and
// "Test connection", against a made-up courier that has every optional call. No courier is
// contacted; each real courier has its own tests against a fake of its documented API.

async function configure(container: MedusaContainer, values: Record<string, string>) {
  const { settings, secrets, errors } = prepareValues(
    FAKE_COURIER,
    CONNECTORS[FAKE_COURIER]!,
    values,
  );
  expect(errors).toEqual([]);
  await updateConnectorWorkflow(container).run({
    input: { slug: FAKE_COURIER, actor: { user_id: null, role: null }, settings, secrets },
  });
}

type FulfilmentView = {
  id: string;
  shipped_at: string | null;
  delivered_at: string | null;
  metadata: Record<string, unknown> | null;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("courier connector: callback, cancel, bulk, lookups, test connection", () => {
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      let courier: ReturnType<typeof installFakeCourier>;

      beforeEach(async () => {
        await seedRoles(getContainer());
        courier = installFakeCourier();
      });
      afterEach(() => courier.remove());

      /** A Cash on Delivery order with one packed fulfilment, and the staff who handle it. */
      async function packedOrder() {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const { data } = await query.graph({
          entity: "order",
          fields: ["items.id", "items.quantity"],
          filters: { id: order.id },
        });
        const lines = (
          data[0] as unknown as { items: { id: string; quantity: number }[] }
        ).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        const manager = await staffUser(container, "order_manager");
        const packed = await api.post(
          `/admin/orders/${order.id}/fulfillments`,
          { items: lines },
          opts(manager.headers),
        );
        expect(packed.status).toBe(200);
        const fulfilment = async () => {
          const { data: rows } = await query.graph({
            entity: "order",
            fields: [
              "fulfillments.id",
              "fulfillments.shipped_at",
              "fulfillments.delivered_at",
              "fulfillments.metadata",
            ],
            filters: { id: order.id },
          });
          return (rows[0] as unknown as { fulfillments: FulfilmentView[] }).fulfillments[0]!;
        };
        const id = (await fulfilment()).id;
        const base = `/admin/orders/${order.id}/fulfillments/${id}/courier-booking`;
        const booking = async () =>
          (await fulfilment()).metadata?.courier_booking as
            { consignment_id: string; status: string } | undefined;
        return { container, order, manager, fulfilment, booking, id, base };
      }

      const events = (container: MedusaContainer) =>
        container
          .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
          .listCourierWebhookEvents({});

      /** Waits for the work a callback does after its answer. */
      async function handled(container: MedusaContainer, count: number) {
        for (let i = 0; i < 100; i++) {
          const rows = await events(container);
          if (rows.length === count && rows.every((r) => r.outcome)) return rows;
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error("the callback was not handled in time");
      }

      it("switched off: no callback route, no cancel, no bulk booking, nothing asked", async () => {
        const o = await packedOrder();
        const hook = () =>
          api.post(
            `/hooks/couriers/${FAKE_COURIER}`,
            { consignment: "TC1-1", reference: "1" },
            opts({ "x-test-secret": FAKE_VALUES.webhook_secret }),
          );
        // No keys at all, then every key but mode "off", then on without a callback secret.
        expect((await hook()).status).toBe(404);
        await configure(o.container, { ...FAKE_VALUES, mode: "off" });
        expect((await hook()).status).toBe(404);
        expect((await api.post("/hooks/couriers/nobody", {}, opts({}))).status).toBe(404);

        const list = await api.get("/admin/couriers", opts(o.manager.headers));
        expect(list.data.couriers.every((c: { api: boolean }) => c.api === false)).toBe(true);
        expect(
          (await api.post(`${o.base}/cancel`, { reason: "test" }, opts(o.manager.headers))).status,
        ).toBe(400);
        const bulk = await api.post(
          "/admin/courier-bookings",
          { courier: FAKE_COURIER, parcels: [{ order_id: o.order.id, fulfillment_id: o.id }] },
          opts(o.manager.headers),
        );
        expect(bulk.status).toBe(200);
        expect(bulk.data.results).toEqual([
          { fulfillment_id: o.id, ok: false, message: expect.stringMatching(/not set up/) },
        ]);
        const owner = await staffUser(o.container, "owner");
        expect(
          (await api.post(`/admin/integrations/${FAKE_COURIER}/test`, {}, opts(owner.headers)))
            .status,
        ).toBe(400);
        expect(
          (await api.get(`/admin/couriers/${FAKE_COURIER}/quote`, opts(o.manager.headers))).status,
        ).toBe(400);
        expect(courier.calls).toEqual([]);
        expect(await events(o.container)).toEqual([]);
        expect((await o.fulfilment()).shipped_at).toBeNull();
      });

      it("callback: the secret is the way in, the same one counts once, the status comes from the API", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        expect(
          (await api.post(o.base, { courier: FAKE_COURIER }, opts(o.manager.headers))).status,
        ).toBe(200);
        const consignment = (await o.booking())!.consignment_id;
        const reference = String(o.order.display_id);
        // The callback claims "delivered"; the courier's API says the parcel is on its way.
        const body = { consignment, reference, status: "delivered", time: "2026-12-24T10:00:00Z" };
        const hook = (payload: object, secret?: string) =>
          api.post(
            `/hooks/couriers/${FAKE_COURIER}`,
            payload,
            opts(secret ? { "x-test-secret": secret } : {}),
          );

        expect((await hook(body)).status).toBe(401);
        expect((await hook(body, "test-wrong-value")).status).toBe(401);
        expect(await events(o.container)).toEqual([]);

        courier.state.status = "in_transit";
        courier.calls.length = 0;
        const accepted = await hook(body, FAKE_VALUES.webhook_secret);
        expect(accepted.status).toBe(202);
        expect(accepted.headers["x-test-ack"]).toBe("yes");
        const [stored] = await handled(o.container, 1);
        expect(stored).toMatchObject({ courier: FAKE_COURIER, payload: body, outcome: "updated" });
        expect(await o.booking()).toMatchObject({ status: "in_transit" });
        expect((await o.fulfilment()).delivered_at).toBeNull();
        expect(courier.calls).toEqual([`track ${consignment}`]);

        // The same callback again (a replay, or the courier's retry): answered, not acted on.
        expect((await hook(body, FAKE_VALUES.webhook_secret)).status).toBe(202);
        expect((await hook({ ...body }, FAKE_VALUES.webhook_secret)).status).toBe(202);
        await handled(o.container, 1);
        expect(courier.calls).toEqual([`track ${consignment}`]);

        // A callback that is not about a parcel is answered and not stored.
        expect((await hook({ event: "hello" }, FAKE_VALUES.webhook_secret)).status).toBe(202);
        // A parcel the store did not book with this courier under that reference: stored, unused.
        const stranger = { consignment: "TC999-1", reference, status: "delivered" };
        expect((await hook(stranger, FAKE_VALUES.webhook_secret)).status).toBe(202);
        const other = { consignment, reference: "999999", status: "delivered" };
        expect((await hook(other, FAKE_VALUES.webhook_secret)).status).toBe(202);
        const rows = await handled(o.container, 3);
        expect(rows.map((r) => r.outcome).sort()).toEqual([
          "unknown_parcel",
          "unknown_parcel",
          "updated",
        ]);
        expect(courier.calls).toEqual([`track ${consignment}`]);

        // A later, different callback: delivered now, marked delivered once, audited once.
        courier.state.status = "delivered";
        const later = { ...body, time: "2026-12-25T10:00:00Z" };
        expect((await hook(later, FAKE_VALUES.webhook_secret)).status).toBe(202);
        await handled(o.container, 4);
        expect((await o.fulfilment()).delivered_at).toBeTruthy();
        expect(await o.booking()).toMatchObject({ status: "delivered" });
        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        expect(
          await audit.listAuditEntries({ action: "courier.delivered", entity_id: o.id }),
        ).toHaveLength(1);
        // Delivered is final: neither a callback nor the status job asks again.
        const before = courier.calls.length;
        expect(
          (await hook({ ...body, time: "2026-12-26T10:00:00Z" }, FAKE_VALUES.webhook_secret))
            .status,
        ).toBe(202);
        const all = await handled(o.container, 5);
        expect(all.filter((r) => r.outcome === "unchanged")).toHaveLength(1);
        expect(await syncCourierStatuses(o.container)).toBe(0);
        expect(courier.calls).toHaveLength(before);
        // Nothing of the secret is stored with the callbacks or the audit log.
        const kept = JSON.stringify([all, await audit.listAuditEntries({})]);
        expect(kept).not.toContain(FAKE_VALUES.webhook_secret);
        expect(kept).not.toContain(FAKE_VALUES.api_key);
      });

      it("cancel: staff who may fulfil, the courier's refusal is shown, a cancelled parcel is final", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const cancel = (headers: object, body: object = { reason: "Customer changed mind" }) =>
          api.post(`${o.base}/cancel`, body, opts(headers));

        // Not booked from here yet.
        expect((await cancel(o.manager.headers)).status).toBe(400);
        expect(
          (await api.post(o.base, { courier: FAKE_COURIER }, opts(o.manager.headers))).status,
        ).toBe(200);
        const consignment = (await o.booking())!.consignment_id;
        const list = await api.get("/admin/couriers", opts(o.manager.headers));
        expect(
          list.data.couriers.find((c: { code: string }) => c.code === FAKE_COURIER) ?? null,
        ).toBeNull(); // not one of the shop's couriers: only the fixed list is shown

        const sales = await staffUser(o.container, "sales_showroom");
        expect((await cancel(sales.headers)).status).toBe(403);
        expect((await cancel(o.manager.headers, {})).status).toBe(400);
        courier.calls.length = 0;

        courier.state.refuse.cancel = "The parcel is already with the rider.";
        const refused = await cancel(o.manager.headers);
        expect(refused.status).toBe(422);
        expect(refused.data.message).toBe("The parcel is already with the rider.");
        expect(await o.booking()).toMatchObject({ status: "packed" });

        courier.state.refuse = {};
        const done = await cancel(o.manager.headers);
        expect(done.status).toBe(200);
        expect(done.data.booking).toMatchObject({ status: "cancelled" });
        expect(courier.calls.at(-1)).toBe(`cancel ${consignment} Customer changed mind`);
        expect(await o.booking()).toMatchObject({ status: "cancelled" });

        // Final: a second cancel is refused before the courier is asked, and the job stops asking.
        const before = courier.calls.length;
        expect((await cancel(o.manager.headers)).status).toBe(400);
        expect(await syncCourierStatuses(o.container)).toBe(0);
        expect(courier.calls).toHaveLength(before);

        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({ action: "courier.cancel" });
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          entity_id: o.id,
          actor_user_id: o.manager.user.id,
          before: { status: "packed" },
          after: { order_id: o.order.id, courier: FAKE_COURIER, consignment_id: consignment },
        });
        expect(JSON.stringify(entries)).not.toContain("Customer changed mind");
      });

      it("bulk booking: one result per parcel, a refusal stops nothing, a second run books nothing twice", async () => {
        const a = await packedOrder();
        const b = await packedOrder();
        await configure(a.container, FAKE_VALUES);
        const parcels = [
          { order_id: a.order.id, fulfillment_id: a.id },
          { order_id: b.order.id, fulfillment_id: "ful_missing" },
          { order_id: b.order.id, fulfillment_id: b.id },
        ];
        const bulk = (headers: object, body: object = { courier: FAKE_COURIER, parcels }) =>
          api.post("/admin/courier-bookings", body, opts(headers));

        const sales = await staffUser(a.container, "sales_showroom");
        expect((await bulk(sales.headers)).status).toBe(403);
        expect((await bulk(a.manager.headers, { courier: FAKE_COURIER, parcels: [] })).status).toBe(
          400,
        );
        expect(
          (
            await bulk(a.manager.headers, {
              courier: FAKE_COURIER,
              parcels: [parcels[0], parcels[0]],
            })
          ).status,
        ).toBe(400);
        expect(courier.calls).toEqual([]);

        const first = await bulk(a.manager.headers);
        expect(first.status).toBe(200);
        expect(first.data.results).toEqual([
          {
            fulfillment_id: a.id,
            ok: true,
            booking: expect.objectContaining({ status: "packed" }),
          },
          { fulfillment_id: "ful_missing", ok: false, message: "Fulfilment not found" },
          {
            fulfillment_id: b.id,
            ok: true,
            booking: expect.objectContaining({ status: "packed" }),
          },
        ]);
        expect((await a.fulfilment()).shipped_at).toBeTruthy();
        expect((await b.fulfilment()).shipped_at).toBeTruthy();
        expect(courier.calls.filter((c) => c.startsWith("book "))).toHaveLength(2);

        // The same request again: every parcel is already shipped, the courier is not asked.
        const again = await bulk(a.manager.headers);
        expect(again.data.results.map((r: { ok: boolean }) => r.ok)).toEqual([false, false, false]);
        expect(courier.calls.filter((c) => c.startsWith("book "))).toHaveLength(2);
        const audit = a.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        expect(await audit.listAuditEntries({ action: "courier.book" })).toHaveLength(2);
      });

      it("lookups and Test connection: asked from the courier, the result saved without keys", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const quote = await api.get(
          `/admin/couriers/${FAKE_COURIER}/quote?weight=500&area=1`,
          opts(o.manager.headers),
        );
        expect(quote.status).toBe(200);
        expect(quote.data.quote).toEqual({ delivery_fee: 60, cod_fee: 10 });
        const areas = await api.get(
          `/admin/couriers/${FAKE_COURIER}/areas?post_code=1209`,
          opts(o.manager.headers),
        );
        expect(areas.data.areas).toEqual([{ id: "1", name: "Dhanmondi" }]);
        expect(courier.calls).toEqual([
          'quote {"weight":"500","area":"1"}',
          'areas {"post_code":"1209"}',
        ]);
        expect((await api.get(`/admin/couriers/${FAKE_COURIER}/areas`, opts({}))).status).toBe(401);

        // Only staff who may edit keys may test them.
        const test = (headers: object) =>
          api.post(`/admin/integrations/${FAKE_COURIER}/test`, {}, opts(headers));
        expect((await test(o.manager.headers)).status).toBe(403);
        const owner = await staffUser(o.container, "owner");
        const ok = await test(owner.headers);
        expect(ok.status).toBe(200);
        expect(ok.data.integration).toMatchObject({
          last_test_ok: true,
          last_test_message: null,
          last_test_at: expect.any(String),
        });
        courier.state.refuse.check = "Test courier did not accept the saved keys.";
        const failed = await test(owner.headers);
        expect(failed.status).toBe(200);
        expect(failed.data.integration).toMatchObject({
          last_test_ok: false,
          last_test_message: "Test courier did not accept the saved keys.",
        });
        expect(JSON.stringify(failed.data)).not.toContain(FAKE_VALUES.api_key);
        expect(JSON.stringify(failed.data)).not.toContain(FAKE_VALUES.webhook_secret);
        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({ action: "integration.test" });
        expect(entries.map((e) => e.after)).toEqual([{ ok: true }, { ok: false }]);
        // Saving a key again makes the last result stale.
        await configure(o.container, { api_key: "test-courier-value-0003" });
        const view = await api.get(`/admin/integrations/${FAKE_COURIER}`, opts(owner.headers));
        expect(view.data.integration.last_test_ok).toBeNull();
      });
    });
  },
});
