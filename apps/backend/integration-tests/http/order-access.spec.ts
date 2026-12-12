import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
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
