import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import Redis from "ioredis";
import { TRY_AGAIN } from "../../src/lib/redis-outage";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { mockGateway } from "../helpers/gateway-mock";
import { redisProxy } from "../helpers/redis-proxy";
import { staffUser } from "../helpers/staff";

/**
 * Cart and checkout while Redis is not reachable (issue 1797), on the Redis modules production
 * runs. Needs a real Redis (CI's service container; locally REDIS_URL=redis://localhost:6379);
 * uses database 13, which nothing else uses.
 */
jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const realUrl = process.env.TEST_REDIS_URL;
const target = new URL(realUrl ?? "redis://localhost:6379");
target.pathname = "/13";
const proxy = redisProxy(target, 21_000 + (process.pid % 20_000));

const STOCK = 5;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

if (!realUrl) {
  describe.skip("cart and checkout without Redis (needs Redis)", () => {
    it("skipped", () => undefined);
  });
} else {
  // Read when the runner loads medusa-config.ts (its `env` option is applied after that).
  const before = process.env.REDIS_URL;
  process.env.REDIS_URL = proxy.url;
  const redis = new Redis(target.toString(), { lazyConnect: true });

  beforeAll(async () => {
    await redis.flushdb();
    await proxy.up();
  });
  medusaIntegrationTestRunner({
    testSuite: ({ api, getContainer }) => {
      describe("cart and checkout without Redis", () => {
        let container: MedusaContainer;
        let seeded: Awaited<ReturnType<typeof seedStore>>;
        let headers: Record<string, string>;
        const any = { validateStatus: () => true };

        const ready = async () => {
          for (let i = 0; i < 200; i++) {
            if ((await api.get("/ready", any)).status === 200) return sleep(2500);
            await sleep(100);
          }
          throw new Error("Redis did not come back");
        };
        const back = async () => {
          await proxy.up();
          await ready();
        };

        beforeEach(async () => {
          await redis.flushdb();
          container = getContainer();
          seeded = await seedStore(container, client!);
          headers = { "x-publishable-api-key": seeded.publishableKey };
        });
        afterEach(async () => {
          jest.restoreAllMocks();
          if (!proxy.isUp()) await back();
        });

        const call = async (method: "get" | "post" | "delete", path: string, body: object = {}) => {
          const at = Date.now();
          const res =
            method === "post"
              ? await api.post(path, body, { ...any, headers })
              : await api[method](path, { ...any, headers });
          return { status: res.status as number, data: res.data, ms: Date.now() - at };
        };
        const ok = async (path: string, body: object = {}) => {
          const res = await call("post", path, body);
          expect([path, res.status, res.data.message]).toEqual([path, 200, undefined]);
          return res.data;
        };

        /** A cart one step from an order: one unit of a product with STOCK in stock, cash. */
        async function readyCart() {
          const [profile] = await container.resolve(Modules.FULFILLMENT).listShippingProfiles({});
          const {
            result: [product],
          } = await createProductsWorkflow(container).run({
            input: {
              products: [
                {
                  title: "Test camera",
                  status: ProductStatus.PUBLISHED,
                  options: [{ title: "Default", values: ["Default"] }],
                  shipping_profile_id: profile!.id,
                  sales_channels: [{ id: seeded.salesChannelId }],
                  variants: [
                    {
                      title: "Default",
                      sku: "OUTAGE-1",
                      options: { Default: "Default" },
                      prices: [{ currency_code: "bdt", amount: 5000 }],
                    },
                  ],
                },
              ],
            },
          });
          const inventory = container.resolve(Modules.INVENTORY);
          const [item] = await inventory.listInventoryItems({ sku: "OUTAGE-1" });
          const [location] = await container.resolve(Modules.STOCK_LOCATION).listStockLocations({});
          await inventory.createInventoryLevels({
            inventory_item_id: item!.id,
            location_id: location!.id,
            stocked_quantity: STOCK,
          });
          const variantId = product!.variants[0]!.id;
          const { cart } = await ok("/store/carts", {
            region_id: seeded.regionId,
            email: "shopper@example.test",
            shipping_address: {
              first_name: "Test",
              last_name: "Shopper",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items: [{ variant_id: variantId, quantity: 1 }],
          });
          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          const optionId = options.find((o) => o.type.code === DELIVERY_DHAKA)!.id;
          await ok(`/store/carts/${cart.id}/shipping-methods`, { option_id: optionId });
          const { payment_collection } = await ok("/store/payment-collections", {
            cart_id: cart.id,
          });
          await ok(`/store/payment-collections/${payment_collection.id}/payment-sessions`, {
            provider_id: COD_PROVIDER,
          });
          return {
            path: `/store/carts/${cart.id}`,
            variantId,
            optionId,
            lineId: cart.items[0].id as string,
            collectionId: payment_collection.id as string,
            complete: () => call("post", `/store/carts/${cart.id}/complete`),
          };
        }

        /** What is in the database and in Redis: orders, reserved units, locks. */
        const state = async () => {
          const inventory = container.resolve(Modules.INVENTORY);
          const [level] = await inventory.listInventoryLevels({});
          return {
            orders: (await container.resolve(Modules.ORDER).listOrders({})).length,
            reservations: (await inventory.listReservationItems({})).length,
            reserved: Number(level!.reserved_quantity),
            locks: await redis.keys("medusa_lock:*"),
          };
        };
        const NOTHING = { orders: 0, reservations: 0, reserved: 0, locks: [] };
        const ONE_ORDER = { orders: 1, reservations: 1, reserved: 1, locks: [] };

        /** Runs `then` once, right after (or before) a module's method. */
        const once = (
          key: string,
          method: string,
          when: "before" | "after",
          then: () => Promise<unknown>,
        ) => {
          const service = container.resolve(key) as Record<string, (...a: unknown[]) => unknown>;
          const original = service[method]!.bind(service);
          let done = false;
          jest.spyOn(service, method).mockImplementation(async (...args: unknown[]) => {
            const first = !done;
            done = true;
            if (first && when === "before") await then();
            const result = await original(...args);
            if (first && when === "after") await then();
            return result;
          });
        };

        /** Longest wait a shopper may have, with a margin for a busy CI machine. */
        const QUICK = 8000;
        const refused = (res: Awaited<ReturnType<typeof call>>) => {
          expect([res.status, res.data]).toEqual([503, TRY_AGAIN]);
          expect(res.ms).toBeLessThan(QUICK);
        };
        /** The same cart becomes exactly one order; asking again shows that order. */
        const orderedOnce = async (cart: Awaited<ReturnType<typeof readyCart>>) => {
          const placed = await cart.complete();
          expect([placed.status, placed.data.type]).toEqual([200, "order"]);
          const again = await cart.complete();
          expect(again.data.order.id).toBe(placed.data.order.id);
          expect(await state()).toEqual(ONE_ORDER);
        };

        it("an outage of 3 seconds ends in exactly one order", async () => {
          const cart = await readyCart();
          await proxy.down();
          const placing = cart.complete();
          await sleep(3000);
          await proxy.up();
          const placed = await placing;
          expect([placed.status, placed.data.type]).toEqual([200, "order"]);
          await ready();
          await orderedOnce(cart);
        });

        it.each([
          ["cannot be reached", () => proxy.down()],
          ["does not answer", async () => proxy.freeze()],
        ])("Redis %s: every cart change is refused quickly, pages go on", async (_, cut) => {
          const cart = await readyCart();
          const shown = (await call("get", cart.path)).data;
          await cut();
          for (const res of await Promise.all([
            call("post", "/store/carts", { region_id: seeded.regionId }),
            call("post", cart.path, { email: "other@example.test" }),
            call("post", `${cart.path}/line-items`, { variant_id: cart.variantId, quantity: 1 }),
            call("post", `${cart.path}/line-items/${cart.lineId}`, { quantity: 3 }),
            call("delete", `${cart.path}/line-items/${cart.lineId}`),
            call("post", `${cart.path}/shipping-methods`, { option_id: cart.optionId }),
            call("post", `${cart.path}/coupon`, { code: "SAVE10" }),
            call("post", `${cart.path}/prices`, {}),
            call("post", "/store/payment-collections", { cart_id: "cart_other" }),
            call("post", `/store/payment-collections/${cart.collectionId}/payment-sessions`, {
              provider_id: COD_PROVIDER,
            }),
            cart.complete(),
          ])) {
            refused(res);
          }
          const page = await call("get", cart.path);
          expect([page.status, page.data]).toEqual([200, shown]);
          expect((await call("get", "/store/products?limit=1")).status).toBe(200);

          await back();
          await sleep(3000); // nothing that was refused goes on now
          expect(await state()).toEqual(NOTHING);
          expect((await call("get", cart.path)).data).toEqual(shown);
          await orderedOnce(cart);
        });

        it("lost just before the order's turn: refused, and the order is not made later", async () => {
          const cart = await readyCart();
          once(Modules.LOCKING, "execute", "before", proxy.down);
          refused(await cart.complete());
          await sleep(7000);
          await back();
          await sleep(3000);
          expect(await state()).toEqual(NOTHING);
          await orderedOnce(cart);
        });

        it("lost just before the cart's lock: refused, and the order is not made later", async () => {
          const cart = await readyCart();
          once(Modules.LOCKING, "acquire", "before", proxy.down);
          refused(await cart.complete());
          await sleep(7000);
          await back();
          await sleep(3000);
          expect(await state()).toEqual(NOTHING);
          await orderedOnce(cart);
        });

        it("lost before the stock lock: the order is undone, and refused", async () => {
          const cart = await readyCart();
          once(Modules.ORDER, "createOrders", "after", proxy.down);
          refused(await cart.complete());
          expect(await state()).toMatchObject({ orders: 0, reservations: 0, reserved: 0 });
          await sleep(12_000); // longer than Medusa's connections try one command
          await back();
          await sleep(3000);
          expect(await state()).toEqual(NOTHING);
          await orderedOnce(cart);
        });

        it("lost after the stock was reserved: the order is placed at once, its events follow", async () => {
          const cart = await readyCart();
          const heard: string[] = [];
          const hear = async ({ data }: { data: unknown }) => {
            heard.push((data as { id: string }).id);
          };
          const bus = container.resolve(Modules.EVENT_BUS);
          bus.subscribe("order.placed", hear as never, { subscriberId: "outage-test" });
          try {
            once(Modules.INVENTORY, "createReservationItems", "after", proxy.down);
            const placed = await cart.complete();
            expect([placed.status, placed.data.type]).toEqual([200, "order"]);
            expect(placed.ms).toBeLessThan(QUICK);
            await sleep(12_000);
            expect(heard).toEqual([]);
            await back();
            await sleep(3000);
            expect(heard).toEqual([placed.data.order.id]);
            await orderedOnce(cart);
            expect(await redis.keys("*complete-cart*")).toEqual([]);
            expect(await redis.keys("staging:*")).toEqual([]);
          } finally {
            bus.unsubscribe("order.placed", hear as never, { subscriberId: "outage-test" });
          }
        });

        it("lost after the stock was reserved, and the payment fails: order and reservation are undone", async () => {
          const cart = await readyCart();
          once(Modules.INVENTORY, "createReservationItems", "after", proxy.down);
          const payment = container.resolve(Modules.PAYMENT);
          const authorize = jest
            .spyOn(payment, "authorizePaymentSession")
            .mockRejectedValue(new Error("the provider said no"));
          // Medusa's usual answer for a payment that was not accepted: the cart, not an order.
          const res = await cart.complete();
          expect([res.status, res.data.type]).toEqual([200, "cart"]);
          expect(res.ms).toBeLessThan(QUICK);
          expect(await state()).toMatchObject({ orders: 0, reservations: 0, reserved: 0 });
          authorize.mockRestore();
          await back();
          await sleep(3000);
          expect(await state()).toEqual(NOTHING);
          await orderedOnce(cart);
        });

        it("Redis back before the stock is given back: waits for whoever has the stock lock now", async () => {
          const cart = await readyCart();
          once(Modules.INVENTORY, "createReservationItems", "after", proxy.down);
          const inventory = container.resolve(Modules.INVENTORY);
          const [item] = await inventory.listInventoryItems({ sku: "OUTAGE-1" });
          const lock = `medusa_lock:${item!.id}`;
          let held: string | null | undefined;
          const giveBack = inventory.deleteReservationItems.bind(inventory);
          jest.spyOn(inventory, "deleteReservationItems").mockImplementation((async (
            ...args: Parameters<typeof giveBack>
          ) => {
            held = await redis.get(lock);
            return giveBack(...args);
          }) as never);
          const authorize = jest
            .spyOn(container.resolve(Modules.PAYMENT), "authorizePaymentSession")
            .mockImplementation(async () => {
              await sleep(2000); // the outage is noticed
              await back();
              // Another shopper is reserving the same product.
              await redis.set(lock, "another-shopper", "PX", 2500);
              throw new Error("the provider said no");
            });
          const res = await cart.complete();
          expect([res.status, res.data.type]).toEqual([200, "cart"]);
          expect(held).toMatch(/^execute:/); // the lock was free again, and is this request's
          authorize.mockRestore();
          await sleep(1000); // the cart's turn is given back just after the answer
          expect(await state()).toEqual(NOTHING);
          await orderedOnce(cart);
        });

        it("lost while another customer's cart is copied: refused, and the next try copies what can be sold", async () => {
          const cart = await readyCart();
          const inventory = container.resolve(Modules.INVENTORY);
          // A second product, sold out since: the copy goes line by line.
          const [level] = await inventory.listInventoryLevels({});
          const [profile] = await container.resolve(Modules.FULFILLMENT).listShippingProfiles({});
          const {
            result: [soldOut],
          } = await createProductsWorkflow(container).run({
            input: {
              products: [
                {
                  title: "Sold out camera",
                  status: ProductStatus.PUBLISHED,
                  options: [{ title: "Default", values: ["Default"] }],
                  shipping_profile_id: profile!.id,
                  sales_channels: [{ id: seeded.salesChannelId }],
                  variants: [
                    {
                      title: "Default",
                      sku: "OUTAGE-2",
                      options: { Default: "Default" },
                      prices: [{ currency_code: "bdt", amount: 100 }],
                    },
                  ],
                },
              ],
            },
          });
          const [second] = await inventory.listInventoryItems({ sku: "OUTAGE-2" });
          const { id: levelId } = await inventory.createInventoryLevels({
            inventory_item_id: second!.id,
            location_id: level!.location_id,
            stocked_quantity: 1,
          });
          await ok(`${cart.path}/line-items`, {
            variant_id: soldOut!.variants[0]!.id,
            quantity: 1,
          });
          await inventory.updateInventoryLevels({
            id: levelId,
            inventory_item_id: second!.id,
            location_id: level!.location_id,
            stocked_quantity: 0,
          });
          const owner = await container
            .resolve(Modules.CUSTOMER)
            .createCustomers({ email: "owner@example.test", has_account: true });
          await container
            .resolve(Modules.CART)
            .updateCarts([{ id: cart.path.split("/").pop()!, customer_id: owner.id }]);

          once(Modules.CART, "createCarts", "after", proxy.down);
          refused(await call("post", `${cart.path}/renew`));
          await back();
          const { cart_id, skipped } = await ok(`${cart.path}/renew`);
          expect(skipped).toBe(1);
          const copy = await call("get", `/store/carts/${cart_id}`);
          expect(copy.data.cart.items.map((l: { variant_id: string }) => l.variant_id)).toEqual([
            cart.variantId,
          ]);
        });

        it("lost while an old paid cart becomes an order: no false alarm for staff, and one order", async () => {
          const cart = await readyCart();
          const cartId = cart.path.split("/").pop()!;
          const total = Number((await call("get", cart.path)).data.cart.total).toFixed(2);
          // SSLCOMMERZ, from its documents: the payment starts, and later its query says "paid".
          const origin = "https://sandbox.sslcommerz.com";
          const gateway = await mockGateway([origin], ({ path, query }) => ({
            json: path.includes("merchantTransID")
              ? {
                  APIConnect: "DONE",
                  no_of_trans_found: 1,
                  element: [
                    {
                      tran_id: query.get("tran_id"),
                      val_id: "val-1",
                      bank_tran_id: "bank-1",
                      status: "VALID",
                      amount: total,
                      currency: "BDT",
                      currency_amount: total,
                      currency_type: "BDT",
                      risk_level: "0",
                    },
                  ],
                }
              : {
                  status: "SUCCESS",
                  sessionkey: "S",
                  GatewayPageURL: `${origin}/EasyCheckOut/test`,
                },
          }));
          const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
          const error = jest.spyOn(logger, "error");
          const warn = jest.spyOn(logger, "warn");
          const alarms = () => error.mock.calls.map(String).filter((l) => l.includes("[payments]"));
          try {
            await seedRoles(container);
            const { headers: staff } = await staffUser(container, "owner");
            // Obviously fake keys: no real one is ever used in tests.
            const values = {
              enabled: "on",
              mode: "sandbox",
              store_id: "test-store",
              store_password: ["test", "pw"].join("-"),
            };
            await api.post("/admin/integrations/sslcommerz", { values }, { headers: staff });
            await ok(`/store/payment-collections/${cart.collectionId}/payment-sessions`, {
              provider_id: "pp_sslcommerz_default",
            });
            const owner = await container
              .resolve(Modules.CUSTOMER)
              .createCustomers({ email: "owner@example.test", has_account: true });
            await container
              .resolve(Modules.CART)
              .updateCarts([{ id: cartId, customer_id: owner.id }]);
            await container
              .resolve(ContainerRegistrationKeys.PG_CONNECTION)
              .raw("update payment_session set created_at = now() - interval '61 minutes'");

            once(Modules.ORDER, "createOrders", "after", proxy.down);
            refused(await call("post", `${cart.path}/renew`));
            expect(alarms()).toEqual([]);
            const [session] = await container.resolve(Modules.PAYMENT).listPaymentSessions({});
            const note = warn.mock.calls.map(String).filter((l) => l.includes("not settled"));
            expect(note).toEqual([expect.stringContaining(String(session!.data!.ref))]);
            await back();
            await sleep(3000);
            expect(await state()).toEqual(NOTHING);

            const settled = await call("post", `${cart.path}/renew`);
            expect([settled.status, settled.data.code]).toEqual([409, "cart_paid"]);
            await call("post", `${cart.path}/renew`);
            expect(await state()).toEqual(ONE_ORDER);
            expect(alarms()).toEqual([]);
          } finally {
            await gateway.close();
          }
        });
      });
    },
  });

  // After the runner's own: the app shuts down while Redis is still there.
  afterAll(async () => {
    if (before === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = before;
    await redis.flushdb();
    redis.disconnect();
    await proxy.down();
  });
}
