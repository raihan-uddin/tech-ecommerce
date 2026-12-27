import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { placeOrder } from "../helpers/checkout";

jest.setTimeout(240 * 1000);

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    // Security review L3: core GET /store/orders/:id showed the whole order (name, phone,
    // address, email) to anyone with its id.
    describe("GET /store/orders/:id: own order or the order's token only", () => {
      beforeEach(() => resetRateLimits());

      let phoneSeq = 0;
      /** A new phonepass customer with this email; their bearer header. */
      async function customer(pk: string, email: string) {
        const phone = `0171${String(2000000 + ++phoneSeq)}`;
        const password = ["order", "access", "371"].join("-");
        const { data: reg } = await api.post("/auth/customer/phonepass/register", {
          phone,
          password,
        });
        await api.post(
          "/store/customers",
          { email },
          {
            headers: {
              authorization: `Bearer ${reg.token as string}`,
              "x-publishable-api-key": pk,
            },
          },
        );
        const { data } = await api.post("/auth/customer/phonepass", {
          identifier: phone,
          password,
        });
        return `Bearer ${data.token as string}`;
      }

      it("a guest reads the order with its token only; a customer reads only their own", async () => {
        const container = getContainer();
        const guest = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const pk = guest.seeded.publishableKey;
        const read = (id: string, headers: Record<string, string> = {}) =>
          api.get(`/store/orders/${id}`, {
            headers: { "x-publishable-api-key": pk, ...headers },
            validateStatus: () => true,
          });

        expect(guest.orderToken).toMatch(/^[0-9a-f]{32}$/);
        const withToken = await read(guest.order.id, { "x-order-token": guest.orderToken });
        expect(withToken.status).toBe(200);
        expect(withToken.data.order.shipping_address.phone).toBe("01700000000");

        // The id alone, a wrong or malformed token: the same 404, with no order data.
        for (const headers of [
          {} as Record<string, string>,
          { "x-order-token": "0".repeat(32) },
          { "x-order-token": guest.orderToken.toUpperCase() },
          { "x-order-token": `${guest.orderToken}00` },
        ]) {
          const res = await read(guest.order.id, headers);
          expect([res.status, JSON.stringify(res.data)]).toEqual([404, expect.any(String)]);
          expect(JSON.stringify(res.data)).not.toContain("01700000000");
        }

        // Signed-in customers: their own order, not anyone else's (nor the guest's).
        const owner = await customer(pk, "owner@example.test");
        const stranger = await customer(pk, "stranger@example.test");
        const own = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          authorization: owner,
        });
        expect((await read(own.order.id, { authorization: owner })).status).toBe(200);
        expect((await read(own.order.id, { authorization: stranger })).status).toBe(404);
        expect((await read(own.order.id)).status).toBe(404);
        expect((await read(guest.order.id, { authorization: owner })).status).toBe(404);
        // One order's token does not open another.
        expect((await read(own.order.id, { "x-order-token": guest.orderToken })).status).toBe(404);
        expect((await read("order_missing", { "x-order-token": guest.orderToken })).status).toBe(
          404,
        );

        // Completing the cart again gives the same order for 24 hours, then only that there is one;
        // its own customer keeps it.
        const { data: links } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order_cart",
          fields: ["order_id", "cart_id"],
        });
        const cartOf = (id: string) =>
          (links as unknown as { order_id: string; cart_id: string }[]).find(
            (l) => l.order_id === id,
          )!.cart_id;
        const again = (id: string, headers: Record<string, string> = {}) =>
          api.post(
            `/store/carts/${cartOf(id)}/complete`,
            {},
            { headers: { "x-publishable-api-key": pk, ...headers }, validateStatus: () => true },
          );
        const cart = async (id: string, headers: Record<string, string> = {}) =>
          (
            await api.get(`/store/carts/${cartOf(id)}`, {
              headers: { "x-publishable-api-key": pk, ...headers },
            })
          ).data.cart;
        expect((await again(guest.order.id)).data).toMatchObject({
          order: { id: guest.order.id },
          order_token: guest.orderToken,
        });
        expect((await cart(guest.order.id)).shipping_address.phone).toBe("01700000000");

        // A completed cart can't change its customer, right after the order either; each order
        // stays in the account it was placed in.
        const orders = async (authorization: string) =>
          (
            await api.get("/store/orders", {
              headers: { "x-publishable-api-key": pk, authorization },
            })
          ).data.orders.map((o: { id: string }) => o.id);
        for (const id of [guest.order.id, own.order.id]) {
          const res = await api.post(
            `/store/carts/${cartOf(id)}/customer`,
            {},
            {
              headers: { "x-publishable-api-key": pk, authorization: owner },
              validateStatus: () => true,
            },
          );
          expect([res.status, res.data.code]).toEqual([409, "order_placed"]);
        }
        expect(await orders(owner)).toEqual([own.order.id]);
        expect(await orders(stranger)).toEqual([]);

        const completed_at = new Date(Date.now() - 25 * 3_600_000);
        await container.resolve("__pg_connection__")("cart").update({ completed_at });
        const late = await again(guest.order.id);
        expect([late.status, late.data]).toEqual([
          409,
          {
            type: "not_allowed",
            code: "order_placed",
            message: "An order was placed from this cart.",
          },
        ]);
        expect(await cart(guest.order.id)).toEqual({
          id: cartOf(guest.order.id),
          completed_at: completed_at.toISOString(),
          items: [],
          payment_collection: {
            payment_sessions: [{ provider_id: COD_PROVIDER, status: expect.any(String) }],
          },
        });

        // Nothing but reading and renewing it works any more, also with requests side by side.
        const headers = { "x-publishable-api-key": pk, authorization: stranger };
        const takeOver = (id: string) =>
          api.post(
            `/store/carts/${cartOf(id)}/customer`,
            {},
            { headers, validateStatus: () => true },
          );
        const [taken, seen] = await Promise.all([
          Promise.all(Array.from({ length: 10 }, () => takeOver(guest.order.id))),
          Promise.all(
            Array.from({ length: 40 }, () =>
              api.get(`/store/carts/${cartOf(guest.order.id)}`, { headers }),
            ),
          ),
        ]);
        for (const res of taken) expect([res.status, res.data.code]).toEqual([409, "order_placed"]);
        for (const res of seen) {
          expect(res.data.cart.items).toEqual([]);
          expect(res.data.cart).not.toHaveProperty("shipping_address");
          expect(res.data.cart).not.toHaveProperty("email");
        }
        for (const [method, path] of [
          ["post", `/store/carts/${cartOf(guest.order.id)}`],
          ["post", `/store/carts/${cartOf(guest.order.id)}/line-items`],
          ["get", `/store/shipping-options?cart_id=${cartOf(guest.order.id)}`],
        ] as const) {
          const res = await api.request({
            method,
            url: path,
            ...(method === "post" ? { data: {} } : {}),
            headers,
            validateStatus: () => true,
          });
          expect([path, res.status, res.data.code]).toEqual([path, 409, "order_placed"]);
        }

        const mine = { authorization: owner };
        expect((await again(own.order.id, mine)).data.order.id).toBe(own.order.id);
        expect((await cart(own.order.id, mine)).shipping_address.phone).toBe("01700000000");
        // A confirmation opened in time stays open: the browser has the token.
        const kept = await read(guest.order.id, { "x-order-token": guest.orderToken });
        expect(kept.status).toBe(200);

        // The routes under it keep their own rules.
        const tracking = await api.get(`/store/orders/${own.order.id}/tracking`, {
          headers: { "x-publishable-api-key": pk, authorization: owner },
          validateStatus: () => true,
        });
        expect(tracking.status).toBe(200);
      });
    });
  },
});
