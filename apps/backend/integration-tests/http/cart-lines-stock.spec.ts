import { Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import {
  createProductsWorkflow,
  createStockLocationsWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
} from "@medusajs/medusa/core-flows";
import { assertStockBeforePayment } from "../../src/lib/cart-stock";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

// One product on several cart lines (issue 1775). Medusa checks and reserves stock one line at a
// time: before, two lines of 2 with 3 in stock became an order with 4 reserved.
const [client] = loadAllClients();
const ok = { validateStatus: () => true };

type Line = { id: string; variant_id: string; quantity: number };
type Item = { variant_id: string; quantity: number; metadata?: Record<string, unknown> };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("stock of a product on several cart lines (issue 1775)", () => {
      let headers: Record<string, string>;
      let seeded: Awaited<ReturnType<typeof seedStore>>;
      let cam: string, cable: string, item: string, cableItem: string;
      /** A set of 2 cameras and 1 cable. */
      let set: string;

      const inventory = () => getContainer().resolve(Modules.INVENTORY);
      const setStock = (stocked_quantity: number) =>
        inventory().updateInventoryLevels([
          { inventory_item_id: item, location_id: seeded.locationIds[0]!, stocked_quantity },
        ]);
      const camera = async () => {
        const [level] = await inventory().listInventoryLevels({ inventory_item_id: item });
        return {
          stocked: Number(level!.stocked_quantity),
          reserved: Number(level!.reserved_quantity),
        };
      };
      const sellAnyway = (data: { manage_inventory?: boolean; allow_backorder?: boolean }) =>
        getContainer().resolve(Modules.PRODUCT).updateProductVariants(cam, data);

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        const items = await inventory().createInventoryItems([{ sku: "CAM" }, { sku: "CABLE" }]);
        const camItem = items[0]!.id;
        cableItem = items[1]!.id;
        item = camItem;
        await inventory().createInventoryLevels(
          [camItem, cableItem].map((inventory_item_id, i) => ({
            inventory_item_id,
            location_id: seeded.locationIds[0]!,
            stocked_quantity: i ? 50 : 3,
          })),
        );
        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({}, { take: 1 });
        const product = (handle: string, parts: [string, number][]) => ({
          title: handle,
          handle,
          status: "published" as const,
          shipping_profile_id: profile!.id,
          sales_channels: [{ id: seeded.salesChannelId }],
          options: [{ title: "Size", values: ["One"] }],
          variants: [
            {
              title: "One",
              options: { Size: "One" },
              manage_inventory: true,
              prices: [{ currency_code: "bdt", amount: 1000 }],
              inventory_items: parts.map(([inventory_item_id, required_quantity]) => ({
                inventory_item_id,
                required_quantity,
              })),
            },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("cam", [[camItem, 1]]),
              product("cable", [[cableItem, 1]]),
              product("set", [
                [camItem, 2],
                [cableItem, 1],
              ]),
            ],
          },
        });
        [cam, cable, set] = ["cam", "cable", "set"].map(
          (h) => result.find((p) => p.handle === h)!.variants[0]!.id,
        ) as [string, string, string];
      });

      const newCart = (items: Item[]) =>
        api.post(
          "/store/carts",
          {
            region_id: seeded.regionId,
            email: "stock@example.test",
            shipping_address: {
              first_name: "Test",
              last_name: "Shopper",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items,
          },
          { headers, ...ok },
        );
      const cartOf = async (items: Item[]) => {
        const res = await newCart(items);
        expect(res.status).toBe(200);
        return res.data.cart.id as string;
      };
      /** Metadata makes it a line of its own, as a builder package's part is. */
      const add = (cart: string, variant_id: string, quantity: number, metadata?: object) =>
        api.post(
          `/store/carts/${cart}/line-items`,
          { variant_id, quantity, ...(metadata && { metadata }) },
          { headers, ...ok },
        );
      const lines = async (cart: string) =>
        (await api.get(`/store/carts/${cart}`, { headers })).data.cart.items as Line[];
      const quantities = async (cart: string) =>
        (await lines(cart)).map((l) => l.quantity).sort((a, b) => a - b);
      const change = (cart: string, line: string, quantity: number) =>
        api.post(`/store/carts/${cart}/line-items/${line}`, { quantity }, { headers, ...ok });
      const refused = (res: { status: number; data: { message?: string } }) => {
        // The storefront shows "Not enough stock" for a 400 that names the inventory.
        expect([res.status, res.data.message]).toEqual([
          400,
          expect.stringContaining("required inventory"),
        ]);
      };
      const gift = { gift: "x" };

      let second: string;
      /** `[cameras, cables]` at the shop's location and at a second one. */
      const stockAt = (first: number[], other: number[]) =>
        inventory().updateInventoryLevels(
          [first, other].flatMap((stock, l) =>
            [item, cableItem].map((inventory_item_id, i) => ({
              inventory_item_id,
              location_id: l ? second : seeded.locationIds[0]!,
              stocked_quantity: stock[i]!,
            })),
          ),
        );
      async function twoLocations(first: number[], other: number[]) {
        const container = getContainer();
        const { result } = await createStockLocationsWorkflow(container).run({
          input: { locations: [{ name: "Second shop" }] },
        });
        second = result[0]!.id;
        await linkSalesChannelsToStockLocationWorkflow(container).run({
          input: { id: second, add: [seeded.salesChannelId] },
        });
        await inventory().createInventoryLevels(
          [item, cableItem].map((inventory_item_id) => ({
            inventory_item_id,
            location_id: second,
          })),
        );
        await stockAt(first, other);
      }

      async function checkout(cart: string) {
        const options = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        const option_id = options.find((o) => o.type.code === DELIVERY_DHAKA)!.id;
        await api.post(`/store/carts/${cart}/shipping-methods`, { option_id }, { headers });
        const {
          data: { payment_collection },
        } = await api.post("/store/payment-collections", { cart_id: cart }, { headers });
        await api.post(
          `/store/payment-collections/${payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          { headers },
        );
        return Object.assign(
          () => api.post(`/store/carts/${cart}/complete`, {}, { headers, ...ok }),
          { collection: payment_collection.id as string },
        );
      }

      it("adds the lines up before the cart takes more: new cart, added line, higher quantity", async () => {
        refused(
          await newCart([
            { variant_id: cam, quantity: 2 },
            { variant_id: cam, quantity: 2, metadata: gift },
          ]),
        );
        const cart = await cartOf([{ variant_id: cam, quantity: 2 }]);
        refused(await add(cart, cam, 2, gift));
        expect(await quantities(cart)).toEqual([2]);
        // Exactly what there is fits.
        expect((await add(cart, cam, 1, gift)).status).toBe(200);
        expect(await quantities(cart)).toEqual([1, 2]);
        refused(await add(cart, cam, 1));
        for (const l of await lines(cart)) refused(await change(cart, l.id, l.quantity + 1));
        expect(await quantities(cart)).toEqual([1, 2]);
        const complete = await checkout(cart);
        expect((await complete()).data.type).toBe("order");
        expect(await camera()).toEqual({ stocked: 3, reserved: 3 });
      });

      it("a set counts its parts, each with its required quantity", async () => {
        const cart = await cartOf([{ variant_id: set, quantity: 1 }]);
        refused(await add(cart, cam, 2));
        expect((await add(cart, cam, 1)).status).toBe(200);
        refused(
          await newCart([
            { variant_id: cam, quantity: 2 },
            { variant_id: set, quantity: 1 },
          ]),
        );
        // The cable is in the set too, and there is plenty of it.
        expect((await add(cart, cable, 49)).status).toBe(200);
        refused(await add(cart, cable, 1));
      });

      it.each([
        ["sold on backorder", { allow_backorder: true }],
        ["without stock tracking", { manage_inventory: false }],
      ])("a product %s is never limited", async (_, data) => {
        await sellAnyway(data);
        const cart = await cartOf([
          { variant_id: cam, quantity: 4 },
          { variant_id: cam, quantity: 4, metadata: gift },
        ]);
        expect((await add(cart, cam, 5)).status).toBe(200);
        // Nor does it take stock from a set that has the same part.
        expect((await add(cart, set, 1)).status).toBe(200);
        const complete = await checkout(cart);
        expect((await complete()).data.type).toBe("order");
      });

      it("stock that fell: checkout refuses, the customer lowers or removes a line, then orders once", async () => {
        await setStock(6);
        const cart = await cartOf([
          { variant_id: cam, quantity: 3 },
          { variant_id: cam, quantity: 3, metadata: gift },
        ]);
        const complete = await checkout(cart);
        await setStock(3);
        // Every line fits on its own: Medusa alone would take the order.
        const res = await complete();
        expect([res.data.type, res.status]).not.toEqual(["order", 200]);
        expect(res.data.message ?? res.data.error?.message).toMatch(/required inventory/);
        expect(await camera()).toEqual({ stocked: 3, reserved: 0 });

        // Something else can still be added, more of this cannot.
        expect((await add(cart, cable, 1)).status).toBe(200);
        refused(await add(cart, cam, 1));
        // Lower is allowed even while it is still too much; so is removing.
        const [first] = (await lines(cart)).filter((l) => l.variant_id === cam);
        expect((await change(cart, first!.id, 2)).status).toBe(200);
        expect(await quantities(cart)).toEqual([1, 2, 3]);
        refused(await change(cart, first!.id, 3));
        const removed = await api.delete(`/store/carts/${cart}/line-items/${first!.id}`, {
          headers,
          ...ok,
        });
        expect(removed.status).toBe(200);

        const again = await checkout(cart);
        const order = await again();
        expect(order.data.type).toBe("order");
        expect(await camera()).toEqual({ stocked: 3, reserved: 3 });
      });

      it("two customers at the same moment never get more than there is", async () => {
        const two = [
          { variant_id: cam, quantity: 1 },
          { variant_id: cam, quantity: 1, metadata: gift },
        ];
        const carts = [await cartOf(two), await cartOf(two)];
        const [first, second] = [await checkout(carts[0]!), await checkout(carts[1]!)];
        // Hold the reservation's own lock until both have passed the first check.
        const locking = getContainer().resolve(Modules.LOCKING);
        const orders = getContainer().resolve(Modules.ORDER);
        await locking.acquire(item, { ownerId: "test" });
        const both = Promise.all([first(), second()]);
        for (let i = 0; i < 40 && (await orders.listOrders({})).length < 2; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(await orders.listOrders({})).toHaveLength(2);
        await locking.release(item, { ownerId: "test" });
        const results = await both;
        // 3 in stock, 4 wanted: Medusa alone reserves all 4.
        const placed = results.filter((r) => r.data.type === "order").length;
        expect(placed).toBeLessThan(2);
        for (const r of results.filter((x) => x.data.type !== "order")) {
          expect(r.data.message ?? r.data.error?.message).toMatch(/required inventory/);
        }
        expect(await camera()).toEqual({ stocked: 3, reserved: placed * 2 });
        expect(await orders.listOrders({})).toHaveLength(placed);
      });

      // Medusa reserves each line at one location. A cart that cannot be reserved must be refused
      // before an online payment, not after it (issue 1795).
      it.each([
        ["one line, no location with enough", [["cam", 2]], [1, 50], [1, 50], false],
        ["one line, enough at the second location", [["cam", 2]], [1, 50], [2, 50], true],
        ["a set of 2 cameras, no location with 2", [["set", 1]], [1, 50], [1, 50], false],
        ["a set, each part at a location of its own", [["set", 1]], [0, 1], [2, 0], false],
        [
          "two lines, enough for both at one location",
          [
            ["cam", 2],
            ["cam", 1],
          ],
          [3, 0],
          [1, 0],
          true,
        ],
      ] as [string, [string, number][], number[], number[], boolean][])(
        "before an online payment: %s",
        async (_, wanted, main, second, fits) => {
          await twoLocations([9, 9], [9, 9]);
          const cart = await cartOf(
            wanted.map(([v, quantity], i) => ({
              variant_id: v === "set" ? set : cam,
              quantity,
              ...(i && { metadata: gift }),
            })),
          );
          const complete = await checkout(cart);
          await stockAt(main, second);
          const allowed = await assertStockBeforePayment(getContainer(), complete.collection).then(
            () => true,
            () => false,
          );
          const ordered = (await complete()).data.type === "order";
          // The check and Medusa agree.
          expect([allowed, ordered]).toEqual([fits, fits]);
        },
      );

      it("before an online payment: two lines, each from a location of its own", async () => {
        await twoLocations([2, 0], [2, 0]);
        const cart = await cartOf([
          { variant_id: cam, quantity: 2 },
          { variant_id: cam, quantity: 2, metadata: gift },
        ]);
        const complete = await checkout(cart);
        await assertStockBeforePayment(getContainer(), complete.collection);
        expect((await complete()).data.type).toBe("order");
        expect(await reserved()).toEqual(["main: 2", "second: 2"]);
      });

      /** Every reservation as "location: quantity". */
      const reserved = async () =>
        (await inventory().listReservationItems({}))
          .map((r) => `${r.location_id === second ? "second" : "main"}: ${Number(r.quantity)}`)
          .sort();

      it("2 at one location and 1 at another: lines of 2 and 1, each from one of them, never one of 3", async () => {
        await twoLocations([2, 0], [1, 0]);
        refused(await newCart([{ variant_id: cam, quantity: 3 }]));
        const cart = await cartOf([
          { variant_id: cam, quantity: 2 },
          { variant_id: cam, quantity: 1, metadata: gift },
        ]);
        refused(await add(cart, cam, 1, { gift: "y" }));
        const complete = await checkout(cart);
        expect((await complete()).data.type).toBe("order");
        // Medusa alone reserves both at the main shop, which has 2.
        expect(await reserved()).toEqual(["main: 2", "second: 1"]);
      });

      it("a set only from a location with all its parts, and reserved there", async () => {
        await twoLocations([1, 50], [3, 0]);
        refused(await newCart([{ variant_id: set, quantity: 1 }]));
        await stockAt([1, 50], [3, 1]);
        const cart = await cartOf([{ variant_id: set, quantity: 1 }]);
        const complete = await checkout(cart);
        expect((await complete()).data.type).toBe("order");
        expect(await reserved()).toEqual(["second: 1", "second: 2"]);
      });

      describe("somebody holds the product's stock lock, from right after the reservation", () => {
        let timer: NodeJS.Timeout | undefined;
        const release = () =>
          getContainer().resolve(Modules.LOCKING).release(item, { ownerId: "staff" });
        const hold = (ms: number, camerasAt?: string) => {
          const locking = getContainer().resolve(Modules.LOCKING);
          const service = inventory();
          const list = service.listReservationItems.bind(service);
          let held: Promise<unknown> | undefined;
          // The first to read reservations is our own check, once Medusa has given its lock back.
          jest.spyOn(service, "listReservationItems").mockImplementation(async (...args) => {
            held ??= (async () => {
              for (const { id } of camerasAt ? await list({ inventory_item_id: item }) : []) {
                await service.updateReservationItems([{ id, location_id: camerasAt! }]);
              }
              await locking.acquire(item, { ownerId: "staff", expire: 60 });
              timer = setTimeout(() => void release(), ms);
            })();
            await held;
            return list(...args);
          });
          return () => held;
        };
        afterEach(() => {
          clearTimeout(timer);
          jest.restoreAllMocks();
        });

        it("nothing to arrange: the order is placed at once", async () => {
          await setStock(20);
          const cart = await cartOf([{ variant_id: cam, quantity: 2 }]);
          const complete = await checkout(cart);
          const held = hold(8_000);
          const start = Date.now();
          expect((await complete()).data.type).toBe("order");
          expect(Date.now() - start).toBeLessThan(5_000);
          expect(held()).toBeDefined();
          expect(await camera()).toEqual({ stocked: 20, reserved: 2 });
        });

        it("sold on backorder: placed at once, with more reserved than there is", async () => {
          await sellAnyway({ allow_backorder: true });
          const cart = await cartOf([{ variant_id: cam, quantity: 5 }]);
          const complete = await checkout(cart);
          const held = hold(4_500);
          expect((await complete()).data.type).toBe("order");
          expect(held()).toBeDefined();
          expect(await camera()).toEqual({ stocked: 3, reserved: 5 });
        });

        it("a set to move to one location: try again (503), nothing reserved, then it is ordered", async () => {
          await twoLocations([2, 0], [2, 1]);
          const cart = await cartOf([{ variant_id: set, quantity: 1 }]);
          const complete = await checkout(cart);
          // Medusa may take the cameras from either location: here from the one without the cable.
          const held = hold(6_000, seeded.locationIds[0]!);
          const res = await complete();
          expect(held()).toBeDefined();
          expect([res.status, res.data.code]).toEqual([503, "try_again"]);
          expect(await getContainer().resolve(Modules.ORDER).listOrders({})).toHaveLength(0);
          jest.restoreAllMocks();
          expect(await inventory().listReservationItems({})).toHaveLength(0);
          await release();
          expect((await complete()).data.type).toBe("order");
        });
      });

      it("GET /store/carts/:id/stock names the lines to change, with a count only for low stock", async () => {
        const short = async (cart: string) => {
          const res = await api.get(`/store/carts/${cart}/stock`, { headers, ...ok });
          expect(res.status).toBe(200);
          return res.data.lines as object[];
        };
        await setStock(10);
        const cart = await cartOf([
          { variant_id: cam, quantity: 8 },
          { variant_id: set, quantity: 1 },
        ]);
        const [own, pack] = [cam, set].map(
          async (v) => (await lines(cart)).find((l) => l.variant_id === v)!.id,
        );
        expect(await short(cart)).toEqual([]);
        // Plenty for the product page, so no number is given.
        await setStock(9);
        expect(await short(cart)).toEqual([{ id: await pack, state: "short", shared: "cart" }]);
        await setStock(3);
        expect(await short(cart)).toEqual([
          { id: await own, state: "short", left: 3, max: 1, shared: "cart" },
        ]);
        await setStock(0);
        expect(await short(cart)).toEqual(
          expect.arrayContaining([
            { id: await own, state: "out" },
            { id: await pack, state: "out" },
          ]),
        );
        const unknown = await api.get("/store/carts/cart_none/stock", { headers, ...ok });
        expect(unknown.status).toBe(404);
        const noKey = await api.get(`/store/carts/${cart}/stock`, ok);
        expect(noKey.status).toBe(400);
      });

      it("a checkout sent twice answers with the same order, though its stock is gone", async () => {
        const cart = await cartOf([
          { variant_id: cam, quantity: 1 },
          { variant_id: cam, quantity: 2, metadata: gift },
        ]);
        const complete = await checkout(cart);
        const first = await complete();
        const second = await complete();
        expect([first.data.type, second.data.type]).toEqual(["order", "order"]);
        expect(second.data.order.id).toBe(first.data.order.id);
        expect(await camera()).toEqual({ stocked: 3, reserved: 3 });
      });
    });
  },
});
