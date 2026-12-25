import { createHash } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { META_GRAPH_HOST, purchaseEventId } from "../../src/lib/meta-capi";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";

jest.setTimeout(180 * 1000);

// Meta Conversions API relay (issue 558): POST /store/meta/events. Meta is a fake on `fetch`
// (the answer shape is from Meta's document); no request leaves the test. Test data only.

const PIXEL = "123456789012345";
const TOKEN = `EAAB${"t".repeat(120)}`;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const realFetch = global.fetch;

async function configure(container: MedusaContainer, values: Record<string, string>) {
  const { settings, secrets, errors } = prepareValues("meta", CONNECTORS.meta!, values);
  expect(errors).toEqual([]);
  await updateConnectorWorkflow(container).run({
    input: { slug: "meta", actor: { user_id: null, role: null }, settings, secrets },
  });
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Meta Conversions API relay", () => {
      let sent: { url: string; form: URLSearchParams }[];
      let answer: () => Response;
      let n = 0;

      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
        sent = [];
        process.env.STOREFRONT_URL = "https://shop.example.test";
        answer = () => new Response(JSON.stringify({ events_received: 1, fbtrace_id: "A1" }));
        jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
          const url = String(input);
          if (!url.startsWith(META_GRAPH_HOST)) return realFetch(input, init);
          sent.push({ url, form: init!.body as URLSearchParams });
          return answer();
        });
      });
      afterEach(() => jest.restoreAllMocks());

      const base = () => ({
        consent: "granted",
        event_id: `AddToCart.test-${n}`,
        // Another site's address with a query: only the path may survive.
        event_source_url: "https://other.example.test/camera?email=shopper@example.test",
        user_agent: "Mozilla/5.0 (test)",
      });
      const post = (store: Record<string, string>, body: unknown, ip?: string) =>
        api.post("/store/meta/events", body, {
          headers: { ...store, "x-forwarded-for": ip ?? `198.51.100.${(n++ % 250) + 1}` },
          validateStatus: () => true,
        });
      const events = () => sent.flatMap((s) => JSON.parse(s.form.get("data")!));

      it("sends nothing until a pixel id and a token are saved", async () => {
        const container = getContainer();
        const { order, seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const store = { "x-publishable-api-key": seeded.publishableKey };
        const purchase = {
          ...base(),
          event_name: "Purchase",
          event_id: purchaseEventId(order.display_id),
          order_id: order.id,
        };
        expect((await post(store, purchase)).status).toBe(204);
        await configure(container, { pixel_id: PIXEL });
        expect((await post(store, purchase)).status).toBe(204);
        expect(sent).toEqual([]);
      });

      it("a purchase: the real order's email and phone as SHA-256, under the order's event id", async () => {
        const container = getContainer();
        await configure(container, { pixel_id: PIXEL, access_token: TOKEN });
        const { order, seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          email: "Shopper@Example.test",
        });
        const store = { "x-publishable-api-key": seeded.publishableKey };
        const res = await post(
          store,
          {
            ...base(),
            event_name: "Purchase",
            event_id: purchaseEventId(order.display_id),
            order_id: order.id,
            fbp: "fb.1.1596403881668.1116446470",
          },
          "203.0.113.7",
        );
        expect(res.status).toBe(204);
        expect(res.data).toBeFalsy();
        expect(sent).toHaveLength(1);
        expect(sent[0]!.url).toMatch(new RegExp(`/${PIXEL}/events$`));
        expect(sent[0]!.url).not.toContain(TOKEN);
        expect(sent[0]!.form.get("access_token")).toBe(TOKEN);
        expect(sent[0]!.form.has("test_event_code")).toBe(false);
        const [event] = events();
        expect(event).toMatchObject({
          event_name: "Purchase",
          event_id: `purchase.${order.display_id}`,
          action_source: "website",
          event_source_url: "https://shop.example.test/camera",
          user_data: {
            client_user_agent: "Mozilla/5.0 (test)",
            client_ip_address: "203.0.113.7",
            fbp: "fb.1.1596403881668.1116446470",
            em: [hash("shopper@example.test")],
            ph: [hash("8801700000000")],
          },
        });
        // Value and products are read from the order, not from the caller.
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["item_total", "items.product_id", "items.quantity"],
          filters: { id: order.id },
        });
        const placed = data[0] as unknown as {
          item_total: number;
          items: { product_id: string; quantity: number }[];
        };
        expect(Number(placed.item_total)).toBeGreaterThan(0);
        expect(event.custom_data).toEqual({
          currency: "BDT",
          value: Number(placed.item_total),
          content_type: "product",
          content_ids: placed.items.map((i) => i.product_id),
          contents: placed.items.map((i) => ({ id: i.product_id, quantity: Number(i.quantity) })),
          num_items: placed.items.reduce((n, i) => n + Number(i.quantity), 0),
        });
        expect(Math.abs(event.event_time - Date.now() / 1000)).toBeLessThan(600);
        const raw = sent[0]!.form.get("data")!.toLowerCase();
        expect(raw).not.toContain("shopper@");
        expect(raw).not.toContain("1700000000");
      });

      it("a purchase that is not that order's is not sent", async () => {
        const container = getContainer();
        await configure(container, { pixel_id: PIXEL, access_token: TOKEN });
        const { order, seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const store = { "x-publishable-api-key": seeded.publishableKey };
        const purchase = { ...base(), event_name: "Purchase" };
        // Another order's event id, an order that does not exist, and no order at all.
        for (const body of [
          { ...purchase, event_id: purchaseEventId(order.display_id + 1), order_id: order.id },
          { ...purchase, event_id: purchaseEventId(order.display_id), order_id: "order_missing" },
          { ...purchase, event_id: purchaseEventId(order.display_id) },
        ]) {
          expect((await post(store, body)).status).toBe(204);
        }
        expect(sent).toEqual([]);
      });

      it("a purchase is sent for an order of the last 7 days, and not for an older one", async () => {
        const container = getContainer();
        await configure(container, { pixel_id: PIXEL, access_token: TOKEN });
        const { order, seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const store = { "x-publishable-api-key": seeded.publishableKey };
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const placedAgo = async (hours: number) => {
          const placed = new Date(Date.now() - hours * 3600 * 1000);
          await pg("order").where({ id: order.id }).update({ created_at: placed });
          const res = await post(store, {
            ...base(),
            event_name: "Purchase",
            event_id: purchaseEventId(order.display_id),
            order_id: order.id,
          });
          expect(res.status).toBe(204);
          return Math.floor(placed.getTime() / 1000);
        };
        // Meta refuses a whole request with an event older than 7 days.
        await placedAgo(7 * 24 + 1);
        expect(sent).toEqual([]);
        // The same order one hour inside the limit, under the time it was placed.
        const placed = await placedAgo(7 * 24 - 1);
        expect(events().map((e) => e.event_time)).toEqual([placed]);
      });

      it("fails closed: no consent, a caller's own purchase amounts, or no shop address send nothing", async () => {
        const container = getContainer();
        await configure(container, { pixel_id: PIXEL, access_token: TOKEN });
        const { order, seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const store = { "x-publishable-api-key": seeded.publishableKey };
        const noConsent: Record<string, unknown> = { ...base() };
        delete noConsent.consent;
        const purchase = {
          ...base(),
          event_name: "Purchase",
          event_id: purchaseEventId(order.display_id),
          order_id: order.id,
        };
        for (const body of [
          { ...noConsent, event_name: "Lead" },
          { ...base(), consent: "denied", event_name: "Lead" },
          { ...noConsent, ...purchase, consent: undefined },
          { ...purchase, consent: "yes" },
          { ...purchase, value: 1 },
          { ...purchase, contents: [{ id: "prod_01FAKE", quantity: 9 }] },
        ]) {
          expect((await post(store, body)).status).toBe(204);
        }
        delete process.env.STOREFRONT_URL;
        expect((await post(store, { ...base(), event_name: "Lead" })).status).toBe(204);
        expect(sent).toEqual([]);
      });

      it("an add to cart goes without any email or phone; the test code rides along when saved", async () => {
        const container = getContainer();
        await configure(container, {
          pixel_id: PIXEL,
          access_token: TOKEN,
          test_event_code: "TEST12345",
        });
        const { seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const store = { "x-publishable-api-key": seeded.publishableKey };
        const body = {
          ...base(),
          event_name: "AddToCart",
          value: 4500,
          contents: [{ id: "prod_01TEST", quantity: 2 }],
        };
        expect((await post(store, body)).status).toBe(204);
        expect(sent[0]!.form.get("test_event_code")).toBe("TEST12345");
        const [event] = events();
        expect(event.event_id).toBe(body.event_id);
        expect(Object.keys(event.user_data).sort()).toEqual([
          "client_ip_address",
          "client_user_agent",
        ]);
        expect(event.custom_data).toEqual({
          currency: "BDT",
          value: 4500,
          content_type: "product",
          content_ids: ["prod_01TEST"],
          contents: [{ id: "prod_01TEST", quantity: 2 }],
        });
      });

      it("a wrong body, a refusal by Meta and an outage all get the same empty answer", async () => {
        const container = getContainer();
        await configure(container, { pixel_id: PIXEL, access_token: TOKEN });
        const { seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const store = { "x-publishable-api-key": seeded.publishableKey };
        for (const body of [
          {},
          { ...base(), event_name: "PageView" },
          { ...base(), event_name: "Lead", email: "shopper@example.test" },
        ]) {
          const res = await post(store, body);
          expect(res.status).toBe(204);
        }
        expect(sent).toEqual([]);

        answer = () =>
          new Response(JSON.stringify({ error: { message: "Invalid parameter", code: 100 } }), {
            status: 400,
          });
        expect((await post(store, { ...base(), event_name: "Lead" })).status).toBe(204);
        answer = () => {
          throw new TypeError("fetch failed");
        };
        expect((await post(store, { ...base(), event_name: "Lead" })).status).toBe(204);
        expect(sent).toHaveLength(2);
      });

      it("is rate limited per visitor address", async () => {
        const container = getContainer();
        const { seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const store = { "x-publishable-api-key": seeded.publishableKey };
        const statuses: number[] = [];
        for (let i = 0; i < 31; i++) {
          statuses.push(
            (await post(store, { ...base(), event_name: "Lead" }, "203.0.113.9")).status,
          );
        }
        expect(statuses.slice(0, 30).every((s) => s === 204)).toBe(true);
        expect(statuses[30]).toBe(429);
      });
    });
  },
});
