import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { createApiKeysWorkflow } from "@medusajs/medusa/core-flows";
import { fakeCouriers, STEADFAST_VALUES } from "../../src/lib/courier-api/__tests__/fixtures";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { gatewayCart, orderPayments } from "../helpers/gateway-cart";
import { pdfText } from "../helpers/pdf-text";
import { mockSslcommerz, SSL_KEYS } from "../helpers/sslcommerz-mock";
import { staffUser } from "../helpers/staff";

/* eslint-disable @typescript-eslint/no-explicit-any */
jest.setTimeout(300 * 1000);

// Online money that no order counts (issue 518): the box on the order queue page, with the mock
// SSLCOMMERZ and fake couriers on this machine. No request leaves the test.

const PROVIDER = "pp_sslcommerz_default";
const [client] = loadAllClients();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const realFetch = global.fetch;

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("online payments that no order counts", () => {
      let ssl: Awaited<ReturnType<typeof mockSslcommerz>>;
      let container: MedusaContainer;
      let owner: { authorization: string };

      beforeEach(async () => {
        container = getContainer();
        ssl = await mockSslcommerz();
        resetRateLimits();
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        await seedStore(container, client!);
        // Refunds through the API are on: the box must still never use it.
        await api.post(
          "/admin/integrations/sslcommerz",
          { values: { enabled: "on", mode: "sandbox", ...SSL_KEYS, refund_api: "on" } },
          { headers: owner },
        );
      });
      afterEach(async () => {
        await ssl.close();
        jest.restoreAllMocks();
      });

      const sql = async (query: string, bindings: unknown[] = []) => {
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw: (q: string, b: unknown[]) => Promise<{ rows: Record<string, any>[] }>;
        };
        return (await pg.raw(query, bindings)).rows;
      };
      const post = (path: string, body: object = {}, headers: object = owner) =>
        api.post(path, body, { headers, validateStatus: () => true });
      const setQuantity = async (cartId: string, quantity: number) => {
        const [line] = await sql(
          `select id from cart_line_item where cart_id = ? and deleted_at is null`,
          [cartId],
        );
        const [key] = await sql(`select token from api_key where type = 'publishable' limit 1`);
        const res = await post(
          `/store/carts/${cartId}/line-items/${line!.id}`,
          { quantity },
          { "x-publishable-api-key": key!.token },
        );
        expect([res.status, res.data.message]).toEqual([200, undefined]);
      };
      const age = (id: string, minutes: number) =>
        sql(`update payment set captured_at = now() - make_interval(mins => ?::int) where id = ?`, [
          minutes,
          id,
        ]);
      /** What is left when the server stops after the money is taken: a payment, no order. */
      const taken = async (minutes = 20, quantity = 1) => {
        const cart = await gatewayCart(api, container);
        if (quantity > 1) await setQuantity(cart.cartId, quantity);
        await cart.startPayment(PROVIDER);
        const { ref, amount } = (await cart.session()).data as { ref: string; amount: string };
        ssl.attempt(ref, { status: "VALID", amount });
        const payment = await container
          .resolve(Modules.PAYMENT)
          .authorizePaymentSession(`payses_${ref}`, {});
        await age(payment!.id, minutes);
        return { cart, ref, id: payment!.id, total: Number(amount) };
      };
      /**
       * Paid online, no order (say, out of stock); the shopper changes the cart, which makes Medusa
       * forget the payment, and orders it with cash on delivery.
       */
      const paidTwice = async ({ paid = 1, ordered = 1 } = {}) => {
        const first = await taken(20, paid);
        await setQuantity(first.cart.cartId, 3);
        await setQuantity(first.cart.cartId, ordered);
        const cod = await first.cart.startPayment(COD_PROVIDER);
        expect([cod.status, cod.data.message]).toEqual([200, undefined]);
        const { order } = await first.cart.complete();
        expect(order).toBeTruthy();
        return { ...first, orderId: order!.id };
      };
      const list = async (headers: object = owner) =>
        (await api.get("/admin/unsettled-payments", { headers })).data.payments;
      const sent = (id: string, amount: number, headers: object = owner, reference = "RF-123") =>
        post(
          `/admin/unsettled-payments/${id}/refund-sent`,
          { amount, refund_reference: reference },
          headers,
        );
      const count = (id: string, headers: object = owner) =>
        post(`/admin/unsettled-payments/${id}/count`, {}, headers);
      const refunds = (id: string) =>
        sql(
          `select round(amount, 2)::text as amount, status, note, created_by from refund
            where payment_id = ? and deleted_at is null order by created_at`,
          [id],
        );
      const audits = (action: string) =>
        sql(`select entity_id, actor_user_id, after from audit_entry where action = ?`, [action]);
      const orderOf = async (cartId: string) =>
        (await sql(`select order_id from order_cart where cart_id = ?`, [cartId]))[0]?.order_id;
      const notify = (ref: string) =>
        api.post("/hooks/payment/sslcommerz_default", ssl.ipn(ref, "VALID"), {
          headers: { "content-type": "application/x-www-form-urlencoded" },
        });
      const due = async (orderId: string) => {
        const { data } = await container
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({ entity: "order", fields: ["summary.*"], filters: { id: orderId } });
        return Number((data[0] as any).summary.pending_difference);
      };
      const pack = async (orderId: string) => {
        const { data } = await api.get(`/admin/orders/${orderId}?fields=*items`, {
          headers: owner,
        });
        const items = data.order.items.map((i: any) => ({ id: i.id, quantity: i.quantity }));
        expect((await post(`/admin/orders/${orderId}/fulfillments`, { items })).status).toBe(200);
        const [f] = await sql(
          `select fulfillment_id as id from order_fulfillment where order_id = ?`,
          [orderId],
        );
        return f!.id as string;
      };
      const label = async (orderId: string) =>
        pdfText(
          (
            await api.get(`/admin/parcel-labels?order_ids=${orderId}`, {
              headers: owner,
              responseType: "arraybuffer",
            })
          ).data,
        ).replace(/\s+/g, " ");

      it("no order: listed after 15 minutes, until all of it is recorded as refunded", async () => {
        const { ref, id, total } = await taken(14);
        for (const provider of [PROVIDER, COD_PROVIDER]) {
          const other = await gatewayCart(api, container);
          await other.startPayment(provider);
          if (provider === PROVIDER) {
            const otherRef = (await other.session()).data.ref as string;
            ssl.attempt(otherRef, { status: "VALID", amount: other.total });
          }
          const { order } = await other.complete();
          const [payment] = await orderPayments(container, order!.id);
          await age(payment.id, 60);
          await sql(`update payment set captured_at = null where id = ? and provider_id = ?`, [
            payment.id,
            COD_PROVIDER,
          ]);
        }
        expect(await list()).toEqual([]);
        await age(id, 16);
        expect(await list()).toEqual([
          {
            id,
            gateway: "SSLCOMMERZ",
            reference: ref,
            amount: total,
            paid_at: expect.any(String),
            customer: "Test Shopper",
            phone: "01700000000",
            order: null,
          },
        ]);

        const asked = ssl.requests.length;
        expect((await count(id)).data.code).toBe("no_order");
        expect((await sent(id, total + 1)).data.code).toBe("too_much");
        expect((await sent(id, 100)).status).toBe(200);
        expect(await list()).toMatchObject([{ amount: total - 100 }]);
        // The same panel reference is the same refund, whatever its amount.
        expect((await sent(id, 100, owner, "rf-123")).data.code).toBe("repeated");
        expect((await sent(id, total - 100, owner, "RF-124")).status).toBe(200);
        expect(await list()).toEqual([]);
        expect((await sent(id, 1, owner, "RF-125")).data.code).toBe("gone");
        expect(await refunds(id)).toMatchObject([
          { amount: "100.00", status: "succeeded", note: "RF-123" },
          { amount: (total - 100).toFixed(2), status: "succeeded", note: "RF-124" },
        ]);
        expect(ssl.requests).toHaveLength(asked);
      });

      it("a late notification places the order: the payment leaves the list", async () => {
        const { cart, ref, id, total } = await taken();
        expect(await list()).toHaveLength(1);
        expect((await notify(ref)).status).toBe(200);
        for (let i = 0; i < 60 && (await list()).length; i++) await sleep(500);
        expect(await list()).toEqual([]);
        expect(await orderOf(cart.cartId)).toBeTruthy();
        expect((await sent(id, total)).data.code).toBe("gone");
        expect(await refunds(id)).toEqual([]);
      });

      it("once refunded, neither a notification nor the shopper's return places an order", async () => {
        const { cart, ref, id, total } = await taken();
        expect((await sent(id, total)).status).toBe(200);
        expect((await notify(ref)).status).toBe(200);
        expect((await cart.complete()).type).toBe("refused");
        await sleep(8_000);
        expect(await orderOf(cart.cartId)).toBeUndefined();
        expect(await refunds(id)).toHaveLength(1);
        // The shopper can still order the cart in another way.
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
        expect((await cart.complete()).type).toBe("order");
        expect(await list()).toEqual([]);
      });

      it("the refund is recorded while the shopper comes back: an order or a refund, never both", async () => {
        const { cart, id, total } = await taken();
        const [recorded, completed] = await Promise.all([sent(id, total), cart.complete()]);
        expect(recorded.status === 200).toBe(completed.type === "refused");
        expect(await refunds(id)).toHaveLength(recorded.status === 200 ? 1 : 0);
        expect(await list()).toEqual([]);
      });

      it("who may do what: seeing needs orders.view; settling needs its right and a person", async () => {
        const { id, total, orderId } = await paidTwice();
        const manager = (await staffUser(container, "order_manager")).headers;
        const nobody = (await staffUser(container)).headers;
        const { result: keys } = await createApiKeysWorkflow(container).run({
          input: { api_keys: [{ title: "Test", type: "secret", created_by: "test" }] },
        });
        const key = {
          authorization: "Basic " + Buffer.from(`${keys[0]!.token}:`).toString("base64"),
        };
        expect(await list(manager)).toHaveLength(1);
        const refused = await api.get("/admin/unsettled-payments", {
          headers: nobody,
          validateStatus: () => true,
        });
        expect(refused.status).toBe(403);
        for (const headers of [manager, nobody, key]) {
          expect((await sent(id, total, headers)).status).toBe(403);
        }
        for (const headers of [nobody, key]) expect((await count(id, headers)).status).toBe(403);
        expect((await sent(id, total, owner, " ")).status).toBe(400);
        expect((await sent(id, 0)).status).toBe(400);
        expect(await refunds(id)).toEqual([]);
        expect(await due(orderId)).toBe(total);
      });

      it("ordered with cash on delivery: a warning everywhere until it is counted for the order", async () => {
        await api.post(
          "/admin/integrations/steadfast",
          { values: { ...STEADFAST_VALUES } },
          { headers: owner },
        );
        const { id, ref, total, orderId } = await paidTwice();
        fakeCouriers(realFetch);
        const parcel = await pack(orderId);
        const book = () =>
          post(`/admin/orders/${orderId}/fulfillments/${parcel}/courier-booking`, {
            courier: "steadfast",
          });
        const page = async () =>
          (await api.get(`/admin/orders/${orderId}/refunds-by-hand`, { headers: owner })).data
            .unsettled;

        expect(await list()).toMatchObject([
          { id, amount: total, order: { id: orderId, display_id: expect.any(Number) } },
        ]);
        expect(await page()).toBe(total);
        expect(await label(orderId)).toContain("Settle it before you send the parcel.");
        const refused = await book();
        expect(refused.status).toBe(400);
        expect(refused.data.message).toContain("also has an online payment");
        // Medusa's own refund would take money off an order that never had it.
        const onOrder = await post(`/admin/payments/${id}/refund`, { amount: total });
        expect(onOrder.data.code).toBe("payment_unsettled");
        expect((await post(`/admin/orders/${orderId}/cancel`)).status).toBe(409);

        const asked = ssl.requests.length;
        const both = await Promise.all([count(id), count(id)]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(await list()).toEqual([]);
        expect(await page()).toBe(0);
        expect(await due(orderId)).toBe(0);
        expect(await audits("payment.counted_for_order")).toEqual([
          {
            entity_id: `payses_${ref}`,
            actor_user_id: expect.any(String),
            after: {
              gateway: "sslcommerz",
              reference: ref,
              amount: total.toFixed(2),
              order_id: orderId,
            },
          },
        ]);
        const payments = await orderPayments(container, orderId);
        expect(payments.find((p) => p.provider_id === COD_PROVIDER).canceled_at).toBeTruthy();
        const printed = await label(orderId);
        expect(printed).not.toContain("Settle it");
        expect(printed).toContain("Collect no cash");
        expect((await book()).status).toBe(200);
        const [{ body }] = (global.fetch as jest.Mock).mock.calls
          .filter(([url]) => String(url).includes("create_order"))
          .map(([, init]) => ({ body: String(init.body) }));
        expect(JSON.parse(body).cod_amount).toBe(0);
        expect(ssl.requests).toHaveLength(asked);
      });

      it("counted for the order, more than what is due: the rest stays as a refund to send", async () => {
        const { id, total, orderId } = await paidTwice({ paid: 2, ordered: 1 });
        const left = total - (await due(orderId));
        expect(left).toBeGreaterThan(0);
        expect((await count(id)).status).toBe(200);
        expect(await due(orderId)).toBe(0);
        expect(await list()).toMatchObject([{ id, amount: left, order: { id: orderId } }]);
        expect((await count(id)).data.code).toBe("does_not_fit");
        expect((await sent(id, left + 1)).data.code).toBe("too_much");
        expect((await sent(id, left)).status).toBe(200);
        expect(await list()).toEqual([]);
        expect(await due(orderId)).toBe(0);
        // What the order counts is refunded on the order page as usual, and no more than that.
        expect(
          (await post(`/admin/payments/${id}/refund`, { amount: total - left + 1 })).status,
        ).toBe(400);
      });

      it("sent back instead: two clicks record it once, the cash stays due, and the order can be cancelled", async () => {
        const { id, ref, total, orderId } = await paidTwice();
        const second = (await staffUser(container, "owner")).headers;
        const asked = ssl.requests.length;
        const both = await Promise.all([sent(id, total), sent(id, total, second, "RF-124")]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(await refunds(id)).toHaveLength(1);
        expect(await audits("payment.refund_sent_by_hand")).toEqual([
          {
            entity_id: `payses_${ref}`,
            actor_user_id: expect.any(String),
            after: {
              gateway: "sslcommerz",
              reference: ref,
              amount: total.toFixed(2),
              refund_reference: expect.stringMatching(/^RF-12[34]$/),
            },
          },
        ]);
        expect(await list()).toEqual([]);
        expect(await due(orderId)).toBe(total);
        await pack(orderId);
        expect(await label(orderId)).toContain("Cash to collect");
        const [f] = await sql(
          `select fulfillment_id as id from order_fulfillment where order_id = ?`,
          [orderId],
        );
        await post(`/admin/orders/${orderId}/fulfillments/${f!.id}/cancel`);
        expect((await post(`/admin/orders/${orderId}/cancel`)).status).toBe(200);
        expect(ssl.requests).toHaveLength(asked);
      });

      it("the order needs more than the online payment: refund only", async () => {
        const { id, total, orderId } = await paidTwice({ paid: 1, ordered: 2 });
        const before = await due(orderId);
        expect((await count(id)).data.code).toBe("does_not_fit");
        expect(await due(orderId)).toBe(before);
        expect(await list()).toMatchObject([{ id, amount: total }]);
      });

      it("a parcel already shipped with the cash to collect: refund only", async () => {
        const { id, total, orderId } = await paidTwice();
        const parcel = await pack(orderId);
        const { data } = await api.get(`/admin/orders/${orderId}?fields=*items`, {
          headers: owner,
        });
        const shipped = await post(`/admin/orders/${orderId}/fulfillments/${parcel}/shipments`, {
          items: data.order.items.map((i: any) => ({ id: i.id, quantity: i.quantity })),
          labels: [{ tracking_number: "PA123456", tracking_url: "", label_url: "" }],
          additional_data: { courier: "Pathao" },
        });
        expect(shipped.status).toBe(200);
        expect((await count(id)).data.code).toBe("sent_out");
        expect(await due(orderId)).toBe(total);
        expect((await sent(id, total)).status).toBe(200);
      });
    });
  },
});
