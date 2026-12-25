import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { placeOrder } from "../helpers/checkout";

jest.setTimeout(240 * 1000);

const PHONE = "01700000000"; // the helper's shopper

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    // The answer to "Place order" was lost on its way (issue 1847).
    describe("POST /store/orders/placed: the order of a cart, for whoever placed it", () => {
      beforeEach(() => resetRateLimits());

      let phoneSeq = 0;
      async function customer(pk: string, email: string) {
        const phone = `0171${String(3000000 + ++phoneSeq)}`;
        const password = ["order", "placed", "1847"].join("-");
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

      it("a guest's order opens with its phone; every other try gets the same 404", async () => {
        const container = getContainer();
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const cartOf = async (orderId: string) => {
          const { data } = await query.graph({
            entity: "order_cart",
            fields: ["cart_id"],
            filters: { order_id: orderId },
          });
          return (data[0] as unknown as { cart_id: string }).cart_id;
        };
        const guest = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const pk = guest.seeded.publishableKey;
        const ask = (body: object, headers: Record<string, string> = {}) =>
          api.post("/store/orders/placed", body, {
            headers: { "x-publishable-api-key": pk, ...headers },
            validateStatus: () => true,
          });
        const guestCart = await cartOf(guest.order.id);

        const found = await ask({ cart_id: guestCart, phone: "+880 1700-000000" });
        expect(found.status).toBe(200);
        // The same token as completing the cart gave, and nothing about the order itself.
        expect(found.data).toEqual({
          order_id: guest.order.id,
          order_token: guest.orderToken,
          pickup: false,
        });
        expect(found.headers["cache-control"]).toBe("no-store");

        // A cart nobody ordered from.
        const open = await api.post(
          "/store/carts",
          { region_id: guest.seeded.regionId },
          { headers: { "x-publishable-api-key": pk } },
        );
        const misses = [
          await ask({ cart_id: guestCart, phone: "01700000001" }),
          await ask({ cart_id: guestCart, phone: "" }),
          await ask({ cart_id: "cart_missing", phone: PHONE }),
          await ask({ cart_id: "", phone: PHONE }),
          await ask({ cart_id: open.data.cart.id, phone: PHONE }),
        ];
        resetRateLimits();

        // A registered customer's order: only that customer, signed in, whatever phone is typed.
        const owner = await customer(pk, "owner@example.test");
        const stranger = await customer(pk, "stranger@example.test");
        const own = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          authorization: owner,
        });
        const ownCart = await cartOf(own.order.id);
        const mine = await ask({ cart_id: ownCart, phone: "" }, { authorization: owner });
        expect([mine.status, mine.data.order_id]).toEqual([200, own.order.id]);
        misses.push(
          await ask({ cart_id: ownCart, phone: PHONE }),
          await ask({ cart_id: ownCart, phone: PHONE }, { authorization: stranger }),
        );
        // Asking placed nothing.
        expect(await container.resolve(Modules.ORDER).listOrders()).toHaveLength(2);

        // Older than a day: closed for the right phone too.
        const now = Date.now();
        const clock = jest.spyOn(Date, "now").mockReturnValue(now + 25 * 3_600_000);
        try {
          misses.push(await ask({ cart_id: guestCart, phone: PHONE }));
        } finally {
          clock.mockRestore();
        }

        for (const miss of misses) {
          expect([miss.status, miss.data]).toEqual([
            404,
            { type: "not_found", code: "no_placed_order", message: "Order not found" },
          ]);
        }
      });

      it("five wrong phones close the cart for a while, for the right phone too", async () => {
        const guest = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const ask = (phone: string) =>
          api.post(
            "/store/orders/placed",
            { cart_id: "cart_limit", phone },
            {
              headers: { "x-publishable-api-key": guest.seeded.publishableKey },
              validateStatus: () => true,
            },
          );
        for (let i = 1; i <= 5; i++) expect((await ask(`0170000000${i}`)).status).toBe(404);
        const closed = await ask(PHONE);
        expect(closed.status).toBe(429);
        expect(closed.headers["retry-after"]).toBeDefined();
      });
    });
  },
});
