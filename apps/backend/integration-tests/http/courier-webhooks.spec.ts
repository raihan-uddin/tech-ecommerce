import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  fakeCouriers,
  PATHAO_CONSIGNMENT,
  PATHAO_VALUES,
  PATHAO_WEBHOOK_VALUES,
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
      async function bookedOrder(code: string) {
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
              metadata: { courier_booking?: { status: string; raw_status: string } } | null;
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
        const booked = await api.post(
          `/admin/orders/${order.id}/fulfillments/${id}/courier-booking`,
          { courier: code },
          opts(manager.headers),
        );
        expect(booked.status).toBe(200);
        return { container, order, parcel: async () => (await read()).fulfillments[0]! };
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
    });
  },
});
