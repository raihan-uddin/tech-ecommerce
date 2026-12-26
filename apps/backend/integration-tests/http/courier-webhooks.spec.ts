import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  fakeCouriers,
  PATHAO_CONSIGNMENT,
  PATHAO_VALUES,
  PATHAO_WEBHOOK_VALUES,
  ECOURIER_DESTINATION_VALUES,
  ECOURIER_ID,
  ECOURIER_VALUES,
  REDX_TRACKING,
  REDX_VALUES,
  REDX_WEBHOOK_VALUES,
} from "../../src/lib/courier-api/__tests__/fixtures";
import { clearPathaoTokens } from "../../src/lib/courier-api/pathao";
import { retry } from "../../src/lib/courier-api/provider";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { INTEGRATIONS_MODULE } from "../../src/modules/integrations";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import type IntegrationsModuleService from "../../src/modules/integrations/service";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// The couriers' own callbacks, as their documents describe them, through the real route. The
// couriers are a fake on `fetch`; test data only.
const realFetch = global.fetch;

async function configure(container: MedusaContainer, slug: string, values: Record<string, string>) {
  const { settings, secrets, errors } = prepareValues(slug, CONNECTORS[slug]!, values);
  expect(errors).toEqual([]);
  await updateConnectorWorkflow(container).run({
    input: { slug, actor: { user_id: null, role: null }, settings, secrets },
  });
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("courier callbacks", () => {
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      let courier: ReturnType<typeof fakeCouriers>;

      beforeEach(async () => {
        await seedRoles(getContainer());
        clearPathaoTokens();
        retry.delaysMs = [0, 0];
        courier = fakeCouriers(realFetch);
      });
      afterEach(() => jest.restoreAllMocks());

      /** A Cash on Delivery order, packed and booked with `code` from the order page. */
      async function bookedOrder(code: string, destination?: Record<string, string>) {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const read = async () => {
          const { data } = await query.graph({
            entity: "order",
            fields: [
              "items.id",
              "items.quantity",
              "fulfillments.id",
              "fulfillments.delivered_at",
              "fulfillments.metadata",
            ],
            filters: { id: order.id },
          });
          return data[0] as unknown as {
            items: { id: string; quantity: number }[];
            fulfillments: {
              id: string;
              delivered_at: string | null;
              metadata: { courier_booking?: Record<string, string> } | null;
            }[];
          };
        };
        const manager = await staffUser(container, "order_manager");
        const lines = (await read()).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        await api.post(
          `/admin/orders/${order.id}/fulfillments`,
          { items: lines },
          opts(manager.headers),
        );
        const id = (await read()).fulfillments[0]!.id;
        const book = (body: object) =>
          api.post(
            `/admin/orders/${order.id}/fulfillments/${id}/courier-booking`,
            { courier: code, ...body },
            opts(manager.headers),
          );
        if (destination) {
          // A courier that asks for the destination books nothing without all of it.
          const partial = Object.fromEntries(
            Object.entries(destination).filter(([k]) => k !== "zip"),
          );
          for (const body of [{}, { destination: partial }]) {
            const refused = await book(body);
            expect(refused.status).toBe(400);
            expect(refused.data.message).toMatch(/needs the parcel's .*zip/);
          }
          expect(courier.calls).toHaveLength(0);
        }
        const booked = await book(destination ? { destination } : {});
        expect(booked.status).toBe(200);
        return {
          container,
          order,
          manager,
          base: `/admin/orders/${order.id}/fulfillments/${id}/courier-booking`,
          parcel: async () => (await read()).fulfillments[0]!,
        };
      }

      /** Waits for the work the callbacks do after their answers. */
      async function handled(container: MedusaContainer, count: number) {
        const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        for (let i = 0; i < 100; i++) {
          const rows = await service.listWebhookEvents({});
          if (rows.length === count && rows.every((r) => r.outcome)) return rows;
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error("the callback was not handled in time");
      }

      it("Pathao: X-PATHAO-Signature lets it in, 202 with the panel's header, status from Pathao's API", async () => {
        const container = getContainer();
        const hook = (body: object, signature?: string) =>
          api.post(
            "/hooks/couriers/pathao",
            body,
            opts(signature ? { "X-PATHAO-Signature": signature } : {}),
          );
        const secret = PATHAO_WEBHOOK_VALUES.webhook_secret;

        // Pathao on, but no webhook secret saved: there is no callback route.
        await configure(container, "pathao", PATHAO_VALUES);
        expect((await hook({ event: "webhook_integration" }, secret)).status).toBe(404);

        await configure(container, "pathao", PATHAO_WEBHOOK_VALUES);
        const o = await bookedOrder("pathao");
        // Pathao's "test" call when the webhook is saved in its panel.
        const test = await hook({ event: "webhook_integration" }, secret);
        expect(test.status).toBe(202);
        expect(test.headers["x-test-webhook-answer"]).toBe(
          PATHAO_WEBHOOK_VALUES.webhook_header_value,
        );
        expect((await hook({ event: "webhook_integration" })).status).toBe(401);
        expect((await hook({ event: "webhook_integration" }, "test-wrong-value")).status).toBe(401);

        // The document's order event. It says "delivered"; Pathao's API says "In Transit".
        const event = {
          consignment_id: PATHAO_CONSIGNMENT,
          merchant_order_id: String(o.order.display_id),
          updated_at: "2026-12-24 15:11:40",
          timestamp: "2026-12-24T09:11:40+00:00",
          store_id: 4321,
          event: "order.delivered",
          collected_amount: 5060,
        };
        courier.state.pathaoStatus = "In_Transit";
        courier.calls.length = 0;
        expect((await hook(event, secret)).status).toBe(202);
        expect((await hook(event, secret)).status).toBe(202); // Pathao's retry
        const rows = await handled(container, 1);
        // Stored: the ids, the event and its times; not the amount or anything else.
        const kept = Object.fromEntries(
          Object.entries(event).filter(([k]) => k !== "collected_amount"),
        );
        expect(rows[0]).toMatchObject({
          source: "courier:pathao",
          reference: String(o.order.display_id),
          outcome: "updated",
          deliveries: 2,
        });
        expect(rows[0]!.payload).toEqual(kept);
        expect(courier.calls.filter((c) => c.url.endsWith("/info"))).toHaveLength(1);
        expect((await o.parcel()).metadata?.courier_booking).toMatchObject({
          status: "in_transit",
          raw_status: "In_Transit",
        });
        expect((await o.parcel()).delivered_at).toBeNull();

        courier.state.pathaoStatus = "Delivered";
        expect(
          (await hook({ ...event, timestamp: "2026-12-25T09:11:40+00:00" }, secret)).status,
        ).toBe(202);
        await handled(container, 2);
        expect((await o.parcel()).delivered_at).toBeTruthy();
        expect(JSON.stringify(await handled(container, 2))).not.toContain(secret);
      });

      it("RedX: booked from the order page, the token in the callback address lets it in, cancelled from the order page", async () => {
        const container = getContainer();
        const hook = (body: object, token?: string) =>
          api.post(`/hooks/couriers/redx${token ? `?token=${token}` : ""}`, body, opts({}));
        const token = REDX_WEBHOOK_VALUES.webhook_token;

        await configure(container, "redx", REDX_VALUES);
        expect((await hook({}, token)).status).toBe(404); // no callback token saved yet
        await configure(container, "redx", REDX_WEBHOOK_VALUES);

        const o = await bookedOrder("redx");
        const created = courier.calls.find(
          (c) => c.method === "POST" && c.url.endsWith("/parcel"),
        )!;
        expect(created.body).toMatchObject({
          merchant_invoice_id: String(o.order.display_id),
          customer_phone: "01700000000",
          value: 5000, // the parcel's items at the order's prices
          pickup_store_id: 7,
        });
        expect(
          Number((created.body as { cash_collection_amount: string }).cash_collection_amount),
        ).toBeGreaterThan(0);
        expect((await o.parcel()).metadata?.courier_booking).toMatchObject({
          courier: "redx",
          consignment_id: REDX_TRACKING,
          status: "packed",
        });
        const list = await api.get("/admin/couriers", opts(o.manager.headers));
        expect(list.data.couriers.find((c: { code: string }) => c.code === "redx")).toMatchObject({
          api: true,
          actions: ["check", "cancel", "quote", "areas"],
          sandbox: true,
        });

        // The document's callback. It says "delivered"; RedX's API says it is with the rider.
        const event = {
          tracking_number: REDX_TRACKING,
          timestamp: "2026-12-24T09:11:40.000Z",
          status: "delivered",
          message_en: "Parcel is delivered",
          message_bn: "পার্সেল ডেলিভারি হয়েছে",
          invoice_number: String(o.order.display_id),
          delivery_type: "regular",
        };
        expect((await hook(event)).status).toBe(401);
        expect((await hook(event, "test-wrong-value")).status).toBe(401);
        expect((await hook(event, REDX_VALUES.api_token)).status).toBe(401);
        courier.state.redxStatus = "delivery-in-progress";
        expect((await hook(event, token)).status).toBe(200);
        expect((await hook(event, token)).status).toBe(200); // sent twice
        const rows = await handled(container, 1);
        // Stored: ids, the status and its time; not the message texts.
        expect(rows[0]).toMatchObject({
          source: "courier:redx",
          reference: String(o.order.display_id),
          outcome: "updated",
          deliveries: 2,
        });
        expect(rows[0]!.payload).toEqual({
          tracking_number: REDX_TRACKING,
          invoice_number: String(o.order.display_id),
          status: "delivered",
          timestamp: "2026-12-24T09:11:40.000Z",
          delivery_type: "regular",
        });
        expect(JSON.stringify(rows)).not.toContain(token);
        expect(courier.calls.filter((c) => c.url.includes("/parcel/info/"))).toHaveLength(1);
        expect((await o.parcel()).metadata?.courier_booking).toMatchObject({
          status: "out_for_delivery",
          raw_status: "delivery-in-progress",
        });
        expect((await o.parcel()).delivered_at).toBeNull();

        // Cancel from the order page: RedX's update call, then the parcel is final.
        const cancelled = await api.post(
          `${o.base}/cancel`,
          { reason: "Customer changed mind" },
          opts(o.manager.headers),
        );
        expect(cancelled.status).toBe(200);
        expect(courier.calls.at(-1)).toMatchObject({
          method: "PATCH",
          body: {
            entity_id: REDX_TRACKING,
            update_details: { new_value: "cancelled", reason: "Customer changed mind" },
          },
        });
        expect((await o.parcel()).metadata?.courier_booking).toMatchObject({ status: "cancelled" });
      });

      it("eCourier: no callback; booked with the destination staff give, and only that", async () => {
        const container = getContainer();
        await configure(container, "ecourier", ECOURIER_VALUES);
        // The document has no webhook: there is no callback address for eCourier.
        expect((await api.post("/hooks/couriers/ecourier", {}, opts({}))).status).toBe(404);

        const o = await bookedOrder("ecourier", { ...ECOURIER_DESTINATION_VALUES, extra: "x" });
        const [placed] = courier.calls;
        expect(placed!.url.endsWith("/order-place")).toBe(true);
        expect(placed!.body).toMatchObject({
          recipient_city: "Dhaka",
          recipient_thana: "Badda",
          recipient_area: "Badda",
          recipient_zip: "1212",
          recipient_mobile: "01700000000",
          package_code: "#2505",
          payment_method: "COD",
          product_id: String(o.order.display_id),
          actual_product_price: 5000,
        });
        expect(JSON.stringify(placed!.body)).not.toContain("extra");
        expect((await o.parcel()).metadata?.courier_booking).toMatchObject({
          courier: "ecourier",
          consignment_id: ECOURIER_ID,
        });
        const list = await api.get("/admin/couriers", opts(o.manager.headers));
        expect(
          list.data.couriers.find((c: { code: string }) => c.code === "ecourier"),
        ).toMatchObject({
          api: true,
          actions: ["check", "cancel", "quote", "areas"],
          destination: ["city", "thana", "area", "zip"],
        });

        const cancelled = await api.post(
          `${o.base}/cancel`,
          { reason: "Customer does not like" },
          opts(o.manager.headers),
        );
        expect(cancelled.status).toBe(200);
        expect(courier.calls.at(-1)).toMatchObject({
          body: { tracking: ECOURIER_ID, comment: "Customer does not like" },
        });
      });
    });
  },
});
