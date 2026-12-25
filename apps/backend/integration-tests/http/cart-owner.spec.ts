import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  addToCartWorkflow,
  createProductsWorkflow,
  createPromotionsWorkflow,
  deleteProductVariantsWorkflow,
} from "@medusajs/medusa/core-flows";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { CUSTOMER_PASSWORD, newCustomer } from "../helpers/customer";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();
type Line = { id: string; variant_id: string; quantity: unknown; metadata: unknown };
const ok = { validateStatus: () => true };
const A_ADDRESS = {
  first_name: "Anika",
  last_name: "Owner",
  address_1: "House 1, Road 1",
  city: "Dhaka",
  country_code: "bd",
  phone: "01711111111",
};
const B_ADDRESS = {
  first_name: "Babul",
  last_name: "Visitor",
  address_1: "House 2, Road 2",
  city: "Dhaka",
  country_code: "bd",
  phone: "01722222222",
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    // A customer's cart on a shared browser after their session ended.
    describe("a registered customer's cart in another shopper's request", () => {
      let container: MedusaContainer;
      let store: Record<string, string>;
      let regionId: string;
      let salesChannelId: string;
      let variantId: string;

      beforeEach(async () => {
        resetRateLimits();
        container = getContainer();
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        salesChannelId = seeded.salesChannelId;
        variantId = await product();
      });

      /** A new product with one variant at ৳5,000; the variant's id. */
      async function product() {
        const {
          result: [made],
        } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: `Test camera ${Date.now()}`,
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 5000 }],
                  },
                ],
              },
            ],
          },
        });
        return made!.variants[0]!.id;
      }

      const customer = (email: string) => newCustomer(api, store, email);

      /** A's cart: two cameras, A's email and address. */
      async function cartOf(a: { headers: Record<string, string> }) {
        const { data } = await api.post(
          "/store/carts",
          {
            region_id: regionId,
            shipping_address: A_ADDRESS,
            metadata: { locale: "en", note: "Call Anika first" },
            items: [{ variant_id: variantId, quantity: 2, metadata: { note: "gate code 4" } }],
          },
          { headers: a.headers },
        );
        return data.cart.id as string;
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const row = async (cartId: string): Promise<any> => {
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "cart",
          fields: ["id", "customer_id", "email", "metadata", "shipping_address.*", "items.*"],
          filters: { id: cartId },
        });
        return data[0]!;
      };

      const send = (
        method: "get" | "post" | "delete",
        path: string,
        headers: Record<string, string>,
        body: object = {},
      ) =>
        method === "post"
          ? api.post(path, body, { headers, ...ok })
          : api[method](path, { headers, ...ok });

      /** Checkout as the storefront does it; the order's id, or the first refusal. */
      async function checkout(cartId: string, headers: Record<string, string>, address: object) {
        const options = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        const steps = [
          () => send("post", `/store/carts/${cartId}`, headers, { shipping_address: address }),
          () =>
            send("post", `/store/carts/${cartId}/shipping-methods`, headers, {
              option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id,
            }),
          () => send("post", "/store/payment-collections", headers, { cart_id: cartId }),
        ];
        let last;
        for (const step of steps) {
          last = await step();
          if (last.status !== 200) return { status: last.status, data: last.data };
        }
        const paid = await send(
          "post",
          `/store/payment-collections/${last!.data.payment_collection.id}/payment-sessions`,
          headers,
          { provider_id: COD_PROVIDER },
        );
        if (paid.status !== 200) return { status: paid.status, data: paid.data };
        return send("post", `/store/carts/${cartId}/complete`, headers);
      }

      it("no route reads, changes, pays for, takes over or completes it for a guest or another customer", async () => {
        const a = await customer("a@example.test");
        const b = await customer("b@example.test");
        const cartId = await cartOf(a);
        // A left the checkout with cash on delivery chosen: no money is involved.
        const pc = await send("post", "/store/payment-collections", a.headers, { cart_id: cartId });
        const collection = pc.data.payment_collection.id as string;
        const session = await send(
          "post",
          `/store/payment-collections/${collection}/payment-sessions`,
          a.headers,
          { provider_id: COD_PROVIDER },
        );
        const sessionId = session.data.payment_collection.payment_sessions[0].id as string;
        const before = await row(cartId);
        const line = before.items[0].id;
        const cart = `/store/carts/${cartId}`;
        const routes: ["get" | "post" | "delete", string, object?][] = [
          ["get", cart],
          ["get", `${cart}/`],
          ["get", cart.replace("cart_", "cart%5F")],
          ["get", cart.replace("/store/carts", "/store/CARTS")],
          ["get", `${cart}?fields=*customer,*shipping_address`],
          ["post", cart, { email: "b@example.test" }],
          ["post", `${cart}/customer`],
          ["post", `${cart}/line-items`, { variant_id: variantId, quantity: 1 }],
          ["post", `${cart}/line-items/${line}`, { quantity: 1 }],
          ["delete", `${cart}/line-items/${line}`],
          ["post", `${cart}/shipping-methods`, { option_id: "so_x" }],
          ["post", `${cart}/taxes`],
          ["post", `${cart}/complete`],
          ["get", `${cart}/payment-methods`],
          ["get", `${cart}/stock`],
          ["post", `${cart}/coupon`, { code: "X" }],
          ["delete", `${cart}/coupon`],
          ["delete", `${cart}/packages/pkg_0123456789abcdef`],
          ["post", "/store/payment-collections", { cart_id: cartId }],
          ["post", "/store/payment-collections?cart_id=cart_mine", { cart_id: cartId }],
          [
            "post",
            `/store/payment-collections/${collection}/payment-sessions`,
            { provider_id: COD_PROVIDER },
          ],
          [
            "post",
            `/store/payment-collections/${collection}/payment-sessions/${sessionId}`,
            { client_data: {} },
          ],
          ["get", `/store/shipping-options?cart_id=${cartId}`],
          ["post", "/store/shipping-options/so_x/calculate", { cart_id: cartId }],
        ];
        for (const headers of [store, b.headers]) {
          for (const [method, path, body] of routes) {
            const res = await send(method, path, headers, body);
            expect([path, res.status, res.data.code]).toEqual([path, 409, "cart_not_yours"]);
            expect(JSON.stringify(res.data)).not.toMatch(/Anika|01711111111|a@example/);
          }
        }
        expect(await row(cartId)).toEqual(before);
        // Still A's own, as before.
        expect((await send("get", cart, a.headers)).data.cart.email).toBe("a@example.test");
        expect((await send("post", `${cart}/customer`, a.headers)).status).toBe(200);
      });

      it("a guest goes on with the same products in a new cart, and the order is not the customer's", async () => {
        const a = await customer("a@example.test");
        const cartId = await cartOf(a);
        const before = await row(cartId);
        const res = await send("post", `/store/carts/${cartId}/renew`, store);
        expect(res.status).toBe(200);
        expect(res.data).toMatchObject({ skipped: 0, total_changed: false });
        const mine = await row(res.data.cart_id);
        expect(mine).toMatchObject({ customer_id: null, email: null, metadata: null });
        expect(JSON.stringify(mine)).not.toMatch(/Anika|House 1|01711111111|Call|gate code/);
        expect(mine.items.map((i: Line) => [i.variant_id, Number(i.quantity)])).toEqual([
          [variantId, 2],
        ]);
        // The page opened before still names the old line.
        expect(res.data.lines).toEqual({ [before.items[0].id]: mine.items[0].id });
        expect(await row(cartId)).toEqual(before);

        const done = await checkout(res.data.cart_id, store, B_ADDRESS);
        expect(done.data.type).toBe("order");
        const orders = await send("get", "/store/orders", a.headers);
        expect(orders.data.orders).toEqual([]);
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["customer_id", "email"],
          filters: { id: done.data.order.id },
        });
        expect(data[0]).toMatchObject({ customer_id: null, email: null });
      });

      it("another customer gets it under their own name; the owner keeps the same cart", async () => {
        const a = await customer("a@example.test");
        const b = await customer("b@example.test");
        const cartId = await cartOf(a);
        const other = await send("post", `/store/carts/${cartId}/renew`, b.headers);
        const theirs = await row(other.data.cart_id);
        expect(theirs).toMatchObject({ customer_id: b.id, email: "b@example.test" });
        expect(theirs.shipping_address?.address_1 ?? null).toBeNull();

        const own = await send("post", `/store/carts/${cartId}/renew`, a.headers);
        expect(own.data).toMatchObject({ cart_id: cartId, lines: {}, total_changed: false });
        // For a minute after a copy it cannot be ordered (issue 2156).
        const now = Date.now;
        const later = jest.spyOn(Date, "now").mockImplementation(() => now() + 61_000);
        const done = await checkout(cartId, a.headers, A_ADDRESS);
        expect(done.data.type).toBe("order");
        later.mockRestore();
        expect((await send("get", "/store/orders", a.headers)).data.orders).toHaveLength(1);
        expect((await send("get", "/store/orders", b.headers)).data.orders).toHaveLength(0);
        // An ordered cart holds the order: nothing for anyone else, not even its products.
        for (const path of ["", "/complete", "/renew"]) {
          const res = await send(path ? "post" : "get", `/store/carts/${cartId}${path}`, store);
          expect([path, res.status]).toEqual([path, 404]);
          expect(JSON.stringify(res.data)).not.toMatch(/Anika|01711111111/);
        }
      });

      // The storefront starts a new cart only on this text (src/lib/cart.ts cartGone, issue 2060).
      it("a cart that does not exist: 404 in the words the storefront knows", async () => {
        const gone = "/store/carts/cart_gone";
        const answers = [
          await send("get", gone, store),
          await send("post", `${gone}/renew`, store),
          await send("post", `${gone}/line-items`, store, { variant_id: variantId, quantity: 1 }),
        ];
        for (const res of answers) {
          expect(res.status).toBe(404);
          expect(res.data.message).toMatch(/^cart (with )?id\b.*not found/i);
        }
      });

      it("the owner, signed out, goes on as a guest and signs in again: one cart, theirs", async () => {
        const a = await customer("a@example.test");
        const cartId = await cartOf(a);
        const { data } = await send("post", `/store/carts/${cartId}/renew`, store);
        const moved = await send("post", `/store/carts/${data.cart_id}/customer`, a.headers);
        expect(moved.data.cart).toMatchObject({ id: data.cart_id, email: "a@example.test" });
        expect((await row(data.cart_id)).customer_id).toBe(a.id);
      });

      it("a session signed out everywhere is a guest here too", async () => {
        const a = await customer("a@example.test");
        const cartId = await cartOf(a);
        await new Promise((r) => setTimeout(r, 1100));
        const changed = await send("post", "/store/customers/me/password", a.headers, {
          current_password: CUSTOMER_PASSWORD,
          new_password: `${CUSTOMER_PASSWORD}2`,
        });
        expect(changed.status).toBe(200);
        const old = await send("get", `/store/carts/${cartId}`, a.headers);
        expect([old.status, old.data.code]).toEqual([409, "cart_not_yours"]);
        const made = await send("post", "/store/carts", a.headers, { region_id: regionId });
        expect((await row(made.data.cart.id)).customer_id).toBeNull();
      });

      it("two requests at once give one new cart", async () => {
        const a = await customer("a@example.test");
        const cartId = await cartOf(a);
        const all = await Promise.all(
          [1, 2, 3].map(() => send("post", `/store/carts/${cartId}/renew`, store)),
        );
        expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
        expect(new Set(all.map((r) => r.data.cart_id)).size).toBe(1);
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "cart",
          fields: ["id"],
        });
        expect(data).toHaveLength(2);
      });

      it("copies a package as one group; a product that cannot be sold now is left out", async () => {
        const a = await customer("a@example.test");
        const cartId = await cartOf(a);
        const pkg = {
          id: "pkg_0123456789abcdef",
          label: { en: "CCTV package", bn: "CCTV package" },
          edit: "x",
          install: "none",
        };
        const gone = await product();
        await addToCartWorkflow(container).run({
          input: {
            cart_id: cartId,
            items: [
              { variant_id: variantId, quantity: 1, metadata: { package: { ...pkg, role: "a" } } },
              {
                variant_id: await product(),
                quantity: 3,
                metadata: { package: { ...pkg, role: "b" }, note: "Anika" },
              },
              { variant_id: gone, quantity: 1 },
            ],
          },
        });
        await deleteProductVariantsWorkflow(container).run({ input: { ids: [gone] } });

        const { data } = await send("post", `/store/carts/${cartId}/renew`, store);
        expect(data).toMatchObject({ skipped: 1, total_changed: true });
        const mine: Line[] = (await row(data.cart_id)).items;
        expect(
          mine
            .map((i) => [Number(i.quantity), i.metadata])
            .sort(([x], [y]) => Number(x) - Number(y)),
        ).toEqual([
          [1, { package: { ...pkg, role: "a" } }],
          [2, {}],
          [3, { package: { ...pkg, role: "b" } }],
        ]);
        expect(Object.keys(data.lines)).toHaveLength(3);
      });

      it("a coupon is not passed on, and the new total says so", async () => {
        const a = await customer("a@example.test");
        const cartId = await cartOf(a);
        await createPromotionsWorkflow(container).run({
          input: {
            promotionsData: [
              {
                code: "TENOFF",
                type: "standard",
                status: "active",
                application_method: {
                  type: "percentage",
                  target_type: "items",
                  allocation: "across",
                  value: 10,
                  currency_code: "bdt",
                },
              },
            ],
          },
        });
        const applied = await send("post", `/store/carts/${cartId}/coupon`, a.headers, {
          code: "TENOFF",
        });
        expect(applied.status).toBe(200);
        const { data } = await send("post", `/store/carts/${cartId}/renew`, store);
        expect(data.total_changed).toBe(true);
        const mine = await send("get", `/store/carts/${data.cart_id}`, store);
        expect(mine.data.cart).toMatchObject({ item_total: 10000, promotions: [] });
      });

      it("a guest's cart works as before", async () => {
        const made = await send("post", "/store/carts", store, {
          region_id: regionId,
          email: "guest@example.test",
          items: [{ variant_id: variantId, quantity: 1 }],
        });
        const id = made.data.cart.id as string;
        expect((await send("get", `/store/carts/${id}`, store)).data.cart.email).toBe(
          "guest@example.test",
        );
        expect((await send("post", `/store/carts/${id}/renew`, store)).data.cart_id).toBe(id);
        const a = await customer("a@example.test");
        expect((await send("post", `/store/carts/${id}/customer`, a.headers)).status).toBe(200);
        expect((await row(id)).customer_id).toBe(a.id);
      });
    });
  },
});
