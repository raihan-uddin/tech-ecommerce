import { createHmac } from "node:crypto";
import type { EventEmitter } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createInventoryLevelsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { flushRevalidation } from "../../src/lib/storefront-revalidate";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

// Out-of-stock settings (issue 817): the listing order, the public waiting count and a product's
// own low-stock level. Each is an admin setting with a server-side permission and an audit row.

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const SECRET = "test-revalidate-secret-817-0123456789";

/** A stand-in storefront `/api/revalidate`: checks the signature and records the tags. */
const received: string[][] = [];
const storefront = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const ts = String(req.headers["x-revalidate-timestamp"]);
    const sig = "sha256=" + createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex");
    if (req.url !== "/api/revalidate" || req.headers["x-revalidate-signature"] !== sig) {
      res.writeHead(401).end();
      return;
    }
    received.push((JSON.parse(body) as { tags: string[] }).tags);
    res.writeHead(200).end("{}");
  });
});

async function waitForCall(match: (tags: string[]) => boolean, timeoutMs = 8000) {
  for (const end = Date.now() + timeoutMs; Date.now() < end;) {
    const hit = received.find(match);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no matching revalidation: ${JSON.stringify(received)}`);
}

/** Subscriber runs that have not finished: the in-memory event bus does not wait for them. */
const running = new Set<Promise<unknown>>();
function trackSubscribers(bus: EventEmitter) {
  for (const name of bus.eventNames()) {
    for (const listener of bus.listeners(name)) {
      bus.off(name, listener as () => void);
      bus.on(name, (...args) => {
        const run = Promise.resolve(listener(...args)).finally(() => running.delete(run));
        running.add(run);
      });
    }
  }
}

let fetches: jest.SpyInstance;
/**
 * Lets the revalidations of earlier product and stock writes arrive, then forgets them. Such a write
 * queues its call for REVALIDATE_DELAY_MS, so without this it lands in the middle of a later step.
 * Not covered: the refresh a stock settings save starts by itself (`void refreshStockStates`).
 */
async function forgetRevalidations() {
  await new Promise((r) => setImmediate(r)); // the bus emits a released event on the next tick
  while (running.size) await Promise.all(running);
  await flushRevalidation(); // still queued
  await Promise.allSettled(fetches.mock.results.map((r) => r.value)); // sent, not answered yet
  received.length = 0;
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("out-of-stock settings (issue 817)", () => {
      let store: Record<string, string>;
      let productId: string;
      let variantId: string;
      let handle: string;
      let itemId: string;
      let locationId: string;
      const saved = { url: process.env.STOREFRONT_URL, secret: process.env.REVALIDATE_SECRET };

      beforeAll(async () => {
        await new Promise<void>((r) => storefront.listen(0, "127.0.0.1", r));
        process.env.STOREFRONT_URL = `http://127.0.0.1:${(storefront.address() as AddressInfo).port}`;
        process.env.REVALIDATE_SECRET = SECRET;
        fetches = jest.spyOn(globalThis, "fetch");
        const bus = getContainer().resolve(Modules.EVENT_BUS) as unknown as {
          eventEmitter_: EventEmitter;
        };
        trackSubscribers(bus.eventEmitter_);
      });
      afterAll(async () => {
        fetches.mockRestore();
        await new Promise((r) => storefront.close(r));
        if (saved.url === undefined) delete process.env.STOREFRONT_URL;
        else process.env.STOREFRONT_URL = saved.url;
        if (saved.secret === undefined) delete process.env.REVALIDATE_SECRET;
        else process.env.REVALIDATE_SECRET = saved.secret;
      });

      beforeEach(async () => {
        await forgetRevalidations(); // of the test before
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        store = { "x-publishable-api-key": seeded.publishableKey };
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Turret camera 5MP",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: "TURRET-5MP",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 4200 }],
                  },
                ],
              },
            ],
          },
        });
        productId = result[0]!.id;
        variantId = result[0]!.variants[0]!.id;
        handle = result[0]!.handle;
        const { data } = await container.resolve("query").graph({
          entity: "product_variant",
          fields: ["inventory_items.inventory_item_id"],
          filters: { id: variantId },
        });
        itemId = (data[0] as { inventory_items: { inventory_item_id: string }[] })
          .inventory_items[0]!.inventory_item_id;
        locationId = seeded.locationIds[0]!;
        await createInventoryLevelsWorkflow(container).run({
          input: {
            inventory_levels: [
              {
                inventory_item_id: itemId,
                location_id: locationId,
                stocked_quantity: 5,
              },
            ],
          },
        });
      });

      const audit = () => getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
      const storefrontSettings = async () =>
        (await api.get("/store/settings/storefront", { headers: store })).data.storefront;

      it("listing order: settings.edit only, validated, audited; storefront settings and listings follow", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager"); // stock.edit, no settings.edit
        const post = (value: object, headers: object) =>
          api.post("/admin/settings/stock", { value }, { headers, ...ok });

        expect((await storefrontSettings()).listing).toEqual({ out_of_stock: "last" });
        expect(
          (await post({ in_stock_min: 4, out_of_stock_listing: "hide" }, manager.headers)).status,
        ).toBe(403);
        expect(
          (await post({ in_stock_min: 4, out_of_stock_listing: "sideways" }, owner.headers)).status,
        ).toBe(400);
        // A value saved before issue 817 (no listing order) is still valid: it means `last`.
        expect((await post({ in_stock_min: 4 }, owner.headers)).status).toBe(200);
        expect((await storefrontSettings()).listing).toEqual({ out_of_stock: "last" });

        await forgetRevalidations();
        const res = await post({ in_stock_min: 4, out_of_stock_listing: "hide" }, owner.headers);
        expect(res.status).toBe(200);
        expect((await storefrontSettings()).listing).toEqual({ out_of_stock: "hide" });
        // Cached listings drop (the search ranking is updated first when search is configured).
        await waitForCall((tags) => tags.includes("listing"));
        const [entry] = await audit().listAuditEntries(
          { action: "settings.stock.update" },
          { order: { created_at: "DESC" }, take: 1 },
        );
        expect(entry).toMatchObject({ actor_user_id: owner.user.id });
        expect(entry!.after).toMatchObject({ out_of_stock_listing: "hide" });

        expect(
          (await post({ in_stock_min: 4, out_of_stock_listing: "natural" }, owner.headers)).status,
        ).toBe(200);
        expect((await storefrontSettings()).listing).toEqual({ out_of_stock: "natural" });
      });

      it("waiting count: off by default; from the minimum; people, not rows; a number only", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        const waiting = async () => {
          const res = await api.get(`/store/demand/waiting/${productId}`, { headers: store });
          expect(Object.keys(res.data)).toEqual(["count"]); // no addresses, no ids
          return res.data.count as number | null;
        };
        const signUp = (email: string) =>
          api.post(
            "/store/demand/alerts",
            { variant_id: variantId, email },
            { headers: store, ...ok },
          );
        const setDemand = (value: object) =>
          api.post("/admin/settings/demand", { value }, { headers: owner.headers, ...ok });

        const setStock = (stocked_quantity: number) =>
          container
            .resolve(Modules.INVENTORY)
            .updateInventoryLevels([
              { inventory_item_id: itemId, location_id: locationId, stocked_quantity },
            ]);
        await setStock(0); // the count is for a sold-out product only

        expect((await signUp("one@example.com")).status).toBe(201);
        expect((await signUp("two@example.com")).status).toBe(201);
        expect(await waiting()).toBeNull(); // off until the shop turns it on

        const on = { notify_me: true, product_requests: true, waiting_count: true };
        // Never "1 person": the minimum is at least 2.
        expect((await setDemand({ ...on, waiting_count_min: 1 })).status).toBe(400);
        expect((await setDemand({ ...on, waiting_count_min: 3 })).status).toBe(200);
        expect(await waiting()).toBeNull(); // 2 people, below 3

        // A sign-up revalidates the product page only: listings and search stay cached.
        await forgetRevalidations();
        expect((await signUp("three@example.com")).status).toBe(201);
        const call = await waitForCall((tags) => tags.includes(`product:${handle}`));
        expect(call).toEqual([`product:${handle}`]);
        expect(await waiting()).toBe(3);

        // A cancelled alert does not wait; the same address on two rows counts once.
        const [three] = await demand.listStockAlerts({ email: "three@example.com" });
        await demand.updateStockAlerts({ id: three!.id, status: "cancelled" });
        expect(await waiting()).toBeNull();
        await demand.createStockAlerts({
          variant_id: variantId,
          product_id: productId,
          customer_id: "cus_someone",
          email: "two@example.com",
        });
        expect(await waiting()).toBeNull(); // still two people
        expect((await signUp("four@example.com")).status).toBe(201);
        expect(await waiting()).toBe(3);

        // Only waiting alerts count: sending, notified and failed do not; a re-arm counts again.
        const [four] = await demand.listStockAlerts({ email: "four@example.com" });
        for (const status of ["sending", "notified", "failed"] as const) {
          await demand.updateStockAlerts({ id: four!.id, status });
          expect([status, await waiting()]).toEqual([status, null]);
        }
        const rearm = await api.post(
          `/admin/demand/alerts/${four!.id}`,
          { status: "active" },
          { headers: owner.headers, ...ok },
        );
        expect(rearm.status).toBe(200);
        expect(await waiting()).toBe(3);

        // Only for a published product that is sold out: nothing about any other product.
        await setStock(5);
        expect(await waiting()).toBeNull();
        await setStock(0);
        expect(await waiting()).toBe(3);
        await container.resolve(Modules.PRODUCT).updateProducts(productId, { status: "draft" });
        expect(await waiting()).toBeNull();
        await container.resolve(Modules.PRODUCT).updateProducts(productId, { status: "published" });
        expect(await waiting()).toBe(3);

        // Notify me off: no count either.
        expect((await setDemand({ ...on, notify_me: false, waiting_count_min: 3 })).status).toBe(
          200,
        );
        expect(await waiting()).toBeNull();
        expect(
          await (async () => {
            const res = await api.get("/store/demand/waiting/prod_missing", { headers: store });
            return res.data.count;
          })(),
        ).toBeNull();
      });

      it("a product's own low-stock level: stock.edit only, validated, audited; overrides the shop's", async () => {
        const container = getContainer();
        const warehouse = await staffUser(container, "warehouse_stock"); // stock.edit
        const sales = await staffUser(container, "sales_showroom"); // no stock.edit
        const owner = await staffUser(container, "owner");
        const set = (body: object, headers: object) =>
          api.post(`/admin/products/${productId}/stock-threshold`, body, { headers, ...ok });
        const state = async () => {
          const res = await api.get(`/store/products/${productId}`, { headers: store });
          const { stock_state, low_stock_qty } = res.data.product;
          return { stock_state, low_stock_qty };
        };

        expect(await state()).toEqual({ stock_state: "in", low_stock_qty: undefined }); // 5 ≥ 4
        expect((await set({ in_stock_min: 10 }, sales.headers)).status).toBe(403);
        for (const bad of [0, 1001, 2.5, "10", undefined]) {
          expect((await set({ in_stock_min: bad }, warehouse.headers)).status).toBe(400);
        }
        expect((await set({ in_stock_min: 10, extra: 1 }, warehouse.headers)).status).toBe(400);

        const res = await set({ in_stock_min: 10 }, warehouse.headers);
        expect(res.status).toBe(200);
        expect(res.data).toEqual({ in_stock_min: 10 });
        expect(await state()).toEqual({ stock_state: "low", low_stock_qty: 5 }); // 5 < 10

        const [entry] = await audit().listAuditEntries({
          action: "product.stock_threshold.update",
        });
        expect(entry).toMatchObject({
          actor_user_id: warehouse.user.id,
          entity_type: "product",
          entity_id: productId,
          before: { in_stock_min: null },
          after: { in_stock_min: 10 },
        });

        // The core product route cannot set it around the audit.
        expect(
          (
            await api.post(
              `/admin/products/${productId}`,
              { metadata: { in_stock_min: 2 } },
              { headers: owner.headers, ...ok },
            )
          ).status,
        ).toBe(200);
        expect(await state()).toEqual({ stock_state: "low", low_stock_qty: 5 });
        // With another key, that key is saved and the level stays (metadata is merged).
        await api.post(
          `/admin/products/${productId}`,
          { metadata: { in_stock_min: 2, note: "kept" } },
          { headers: owner.headers, ...ok },
        );
        const meta = (await container.resolve("product").retrieveProduct(productId)).metadata;
        expect(meta).toMatchObject({ in_stock_min: 10, note: "kept" });

        // null goes back to the shop's level.
        expect((await set({ in_stock_min: null }, warehouse.headers)).data).toEqual({
          in_stock_min: null,
        });
        expect(await state()).toEqual({ stock_state: "in", low_stock_qty: undefined });
        expect(
          await audit().listAuditEntries({ action: "product.stock_threshold.update" }),
        ).toHaveLength(2);
      });
    });
  },
});
