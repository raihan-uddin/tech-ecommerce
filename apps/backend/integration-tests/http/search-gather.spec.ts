import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { IEventBusModuleService } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  EventPriority,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils";
import { createProductsWorkflow, deleteProductsWorkflow } from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import Redis from "ioredis";
import searchFlushJob, { config as flushJobConfig } from "../../src/jobs/search-flush";
import { JOB_ALERT } from "../../src/lib/job-alerts";
import { redisDirtyProducts } from "../../src/lib/search/dirty";
import {
  flushSearch,
  markSearchDirty,
  resetSearchGathering,
  searchGathered,
} from "../../src/lib/search/gather";
import { flushRevalidation } from "../../src/lib/storefront-revalidate";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";

/**
 * A slow search server or a big import must not hold up order events (issue 2105). The app boots
 * with the Redis event bus as in production (the other specs use Medusa's in-memory one) and a
 * stand-in search server that can hang or refuse one product. Needs a real Redis; uses
 * database 14 and EMPTIES it: never give it a Redis that others use.
 *
 * EVENT_LOAD (default 300) product events are sent; with EVENT_LOAD=6000 the first test is the
 * measurement of the issue and prints its times.
 */
jest.setTimeout(30 * 60 * 1000);

const url = process.env.TEST_REDIS_URL;
const redisUrl = (() => {
  const u = new URL(url ?? "redis://localhost:6379");
  u.pathname = "/14";
  return u.toString();
})();
const LOAD = Number(process.env.EVENT_LOAD ?? 300);
const QUEUE = "RedisEventBusService:events-queue";

// The stand-in search server. A task succeeds at once, never ends (`hang`), or fails when its
// documents hold a product of `refused`; `down` answers everything with 503. It also stands in
// for the storefront: the tags of every page refresh are recorded.
const server = {
  hang: false,
  /** Answers everything with this status: 503 (down), 403 (a wrong key). */
  down: 0,
  refreshed: [] as string[],
  refused: new Set<string>(),
  written: [] as string[],
  removed: [] as string[],
  requests: 0,
  /** Document writes asked for (not the questions about a task). */
  writes: 0,
  tasks: new Map<number, { ok: boolean; ids: string[]; removal: boolean; counted?: boolean }>(),
};
const fake: Server = createServer((req, res) => {
  if (req.url !== "/api/revalidate") server.requests++; // requests to the search server
  let text = "";
  req.on("data", (chunk) => (text += chunk));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/revalidate") {
      server.refreshed.push(...(JSON.parse(text) as { tags: string[] }).tags);
      res.end("{}");
      return;
    }
    if (server.down) {
      res.writeHead(server.down).end(JSON.stringify({ code: "down" }));
      return;
    }
    if (req.url === "/health") {
      res.end(JSON.stringify({ status: "available" }));
      return;
    }
    const task = /^\/tasks\/(\d+)/.exec(req.url ?? "");
    if (task) {
      const t = server.tasks.get(Number(task[1]));
      const done = !server.hang && !!t?.ok;
      if (done && !t.counted) {
        t.counted = true;
        (t.removal ? server.removed : server.written).push(...t.ids);
      }
      res.end(
        JSON.stringify({ status: server.hang ? "processing" : done ? "succeeded" : "failed" }),
      );
      return;
    }
    if (req.method === "GET") {
      res.end(JSON.stringify({ results: [], total: 0 }));
      return;
    }
    const uid = server.tasks.size + 1;
    const body: unknown = text ? JSON.parse(text) : null;
    const ids = Array.isArray(body)
      ? body.map((d) => (typeof d === "string" ? d : (d as { id: string }).id))
      : [];
    const removal = !!req.url?.includes("delete-batch");
    if (!removal) server.writes++;
    server.tasks.set(uid, { ok: !ids.some((id) => server.refused.has(id)), ids, removal });
    res.end(JSON.stringify({ taskUid: uid }));
  });
});

const until = async (done: () => boolean | Promise<boolean>, ms = 60_000) => {
  const end = Date.now() + ms;
  while (!(await done())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
};

if (!url) {
  describe.skip("search gathering beside the event queue (needs Redis)", () => {
    it("skipped", () => undefined);
  });
} else {
  process.env.REDIS_URL = redisUrl;
  const saved = { host: process.env.MEILISEARCH_HOST, index: process.env.MEILISEARCH_INDEX };
  const empty = async () => {
    const redis = new Redis(redisUrl);
    await redis.flushdb();
    redis.disconnect();
  };
  medusaIntegrationTestRunner({
    hooks: {
      beforeServerStart: async () => {
        await empty();
        await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
        process.env.MEILISEARCH_HOST = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
        process.env.MEILISEARCH_INDEX = "search_gather_spec";
        process.env.STOREFRONT_URL = process.env.MEILISEARCH_HOST;
        process.env.REVALIDATE_SECRET = randomUUID();
      },
    },
    testSuite: ({ getContainer }) => {
      describe("search gathering beside the event queue (issue 2105)", () => {
        let redis: Redis;
        let productIds: string[];
        const bus = () =>
          getContainer().resolve(Modules.EVENT_BUS) as IEventBusModuleService & {
            emit(message: object | object[], options?: object): Promise<void>;
          };
        const queued = async () =>
          (await redis.zcard(`${QUEUE}:prioritized`)) +
          (await redis.llen(`${QUEUE}:wait`)) +
          (await redis.llen(`${QUEUE}:active`));
        // Waiting or being written (a product marked again while it is written is in both).
        const marked = async () =>
          (await redis.sunion("search:dirty", "search:dirty:working")).length;
        // Every event has run and the gatherer has written what they marked. It only waits:
        // a gatherer that does not run by itself fails here.
        const settle = async () => {
          await until(async () => (await queued()) === 0 && (await searchGathered()), 60_000);
        };
        /** The pages refreshed since the last call. */
        const refreshed = async () => {
          await flushRevalidation();
          return server.refreshed.splice(0);
        };

        beforeAll(() => {
          redis = new Redis(redisUrl);
        });
        beforeEach(async () => {
          const container = getContainer();
          const [client] = loadAllClients();
          const seeded = await seedStore(container, client!);
          const { result } = await createProductsWorkflow(container).run({
            input: {
              products: Array.from({ length: 40 }, (_, i) => ({
                title: `Load product ${i}`,
                handle: `load-${i}`,
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: `LOAD-${i}`,
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 100 + i }],
                  },
                ],
              })),
            },
          });
          productIds = result.map((p) => p.id);
          server.hang = false;
          server.down = 0;
          server.refused.clear();
          resetSearchGathering();
          // The workflow's events reach the queue a moment after it returns: wait until the
          // new products are in the index, and only then for an empty queue.
          await until(() => productIds.every((id) => server.written.includes(id)), 120_000);
          await settle();
          await refreshed();
          server.written.length = 0;
          server.removed.length = 0;
        });
        afterAll(async () => {
          delete process.env.REDIS_URL;
          for (const [key, value] of [
            ["MEILISEARCH_HOST", saved.host],
            ["MEILISEARCH_INDEX", saved.index],
          ] as const) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
          }
          fake.close();
          redis.disconnect();
          await empty();
        });

        it("order events pass a waiting import and keep their order while the search server hangs; no search update is lost", async () => {
          const container = getContainer();
          const seen: string[] = [];
          let firstAt = 0;
          let behind = 0;
          const probe = async (event: { name: string; data: { step?: number } }) => {
            if (!seen.length) {
              firstAt = Date.now();
              behind = await queued();
            }
            seen.push(`${event.name}#${event.data.step}`);
          };
          // Every product event takes a while, as another subscriber's work would.
          const slow = () => new Promise<void>((r) => setTimeout(r, LOAD > 1000 ? 0 : 20));
          const stock = "inventory.inventory-level.updated";
          const sale = "inventory.reservation-item.created";
          const names = ["order.updated", "order.canceled", "delivery.created", stock, sale];
          for (const name of names)
            bus().subscribe(name, probe as never, { subscriberId: "probe" });
          bus().subscribe("product.updated", slow, { subscriberId: "probe-slow" });

          server.hang = true;
          const writesBefore = server.writes;
          let peak = 0;
          const watch = setInterval(() => {
            peak = Math.max(peak, process.memoryUsage().rss);
          }, 250);
          const started = Date.now();
          const events = Array.from({ length: LOAD }, (_, i) => ({
            name: "product.updated",
            data: { id: productIds[i % productIds.length]! },
          }));
          for (let i = 0; i < events.length; i += 500) await bus().emit(events.slice(i, i + 500));
          const emitted = Date.now();
          // One order: edited, cancelled, edited again, then its delivery note.
          const order = ["order.updated", "order.canceled", "order.updated", "delivery.created"];
          for (const [step, name] of order.entries()) {
            await bus().emit({ name, data: { id: "order_probe", step } });
          }
          // A transfer or a delivery by staff (workflows/stock/stock-changed.ts) names its own
          // priority: it does not wait behind the import either.
          await bus().emit({
            name: stock,
            data: { id: "none", step: order.length },
            options: { priority: EventPriority.DEFAULT },
          });
          await until(() => seen.length === order.length + 1);
          const orderWait = firstAt - emitted;
          expect(seen).toEqual([...order, stock].map((name, step) => `${name}#${step}`));
          // A sale reserves stock. The inventory module sends that event as "internal", which
          // Medusa puts behind everything: it must not wait for the import either.
          const inventory = container.resolve(Modules.INVENTORY);
          const location = await container
            .resolve(Modules.STOCK_LOCATION)
            .createStockLocations({ name: `Gather ${Date.now()}` });
          const item = await inventory.createInventoryItems({ sku: `gather-${Date.now()}` });
          await inventory.createInventoryLevels([
            { inventory_item_id: item.id, location_id: location.id, stocked_quantity: 5 },
          ]);
          await inventory.createReservationItems([
            { inventory_item_id: item.id, location_id: location.id, quantity: 1 },
          ]);
          await until(() => seen.at(-1) === `${sale}#undefined`);
          if (LOAD <= 1000) expect(await queued()).toBeGreaterThan(LOAD / 3);
          // They did not wait for the import: most of it was still in the queue.
          if (LOAD <= 1000) expect(behind).toBeGreaterThan(LOAD / 2);
          expect(orderWait).toBeLessThan(10_000);

          // The import's events end although the search server never answers; nothing is in the
          // index yet and every product is still marked.
          await until(async () => (await queued()) === 0, 20 * 60_000);
          const drained = Date.now() - emitted;
          expect(server.written).toEqual([]);
          expect(await marked()).toBe(productIds.length);

          // The server answers again: the next run writes every product, in few requests.
          server.hang = false;
          resetSearchGathering();
          await flushSearch(container, { force: true });
          clearInterval(watch);
          expect([...new Set(server.written)].sort()).toEqual([...productIds].sort());
          expect(await marked()).toBe(0);
          // The whole import became a handful of index writes.
          expect(server.writes - writesBefore).toBeLessThan(8);

          for (const name of names) {
            bus().unsubscribe(name, probe as never, { subscriberId: "probe" });
          }
          bus().unsubscribe("product.updated", slow, { subscriberId: "probe-slow" });
          process.stdout.write(
            `\nMEASURED load=${LOAD} emit=${emitted - started}ms order_wait=${orderWait}ms ` +
              `behind=${behind} drained=${drained}ms peak_rss=${Math.round(peak / 1048576)}MB\n`,
          );
        });

        it("a deleted product leaves the index; a product the server refuses waits on its own and never pauses the others", async () => {
          const container = getContainer();
          const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
          const errors = jest.spyOn(logger, "error");
          const warnings = jest.spyOn(logger, "warn");
          const said = (spy: jest.SpyInstance) => spy.mock.calls.map((c) => String(c[0]));
          const [gone, bad, healthy, ...rest] = productIds;
          await deleteProductsWorkflow(container).run({ input: { ids: [gone!] } });
          await until(() => server.removed.includes(gone!));
          await settle();
          expect(await marked()).toBe(0);

          server.refused.add(bad!);
          server.written.length = 0;
          await refreshed();
          await markSearchDirty(container, [bad!, ...rest.slice(0, 6)]);
          await settle();
          expect([...new Set(server.written)].sort()).toEqual(rest.slice(0, 6).sort());
          expect(await marked()).toBe(0);
          expect(await redis.zrange("search:dirty:refused", 0, -1)).toEqual([bad]);
          expect(said(warnings).join("\n")).toContain(`(try 1): ${bad}`);
          expect(said(errors).filter((m) => m.includes(JOB_ALERT))).toEqual([]);
          // Its page is refreshed although the search has not taken it.
          expect(await refreshed()).toContain("product:load-1");

          // No pause: a healthy product changed right afterwards is written by the gatherer's
          // own next run, and its page refreshed.
          server.written.length = 0;
          await markSearchDirty(container, [healthy!]);
          await settle();
          expect(server.written).toEqual([healthy]);
          expect(await refreshed()).toContain("product:load-2");

          // The minute job right after: the refused product is not asked again before its time.
          const asked = server.requests;
          await searchFlushJob(container);
          expect(server.requests).toBe(asked);
          expect(flushJobConfig.schedule).toBe("* * * * *");
          // A new change of it is tried at once (and refused again, with a longer wait).
          const [, firstTry] = await redis.zrange("search:dirty:refused", 0, -1, "WITHSCORES");
          await markSearchDirty(container, [bad!]);
          await settle();
          expect(server.requests).toBeGreaterThan(asked);
          const [, secondTry] = await redis.zrange("search:dirty:refused", 0, -1, "WITHSCORES");
          expect(Number(secondTry)).toBeGreaterThan(Number(firstTry) + 30_000);
          expect(await refreshed()).toContain("product:load-1");

          // Refused again and again, each time its time has come: the seventh refusal, after
          // about an hour, is the one alert line for the owner; the others are warnings.
          for (let n = 3; n <= 9; n++) {
            await redisDirtyProducts(redis).due(Date.now() + 2 * 3_600_000);
            await searchFlushJob(container);
          }
          expect(await redis.hget("search:dirty:refusals", bad!)).toBe("9");
          expect(said(errors).filter((m) => m.includes(JOB_ALERT))).toEqual([
            `${JOB_ALERT} search: a product cannot be indexed after 7 tries: ids=${bad}`,
          ]);
          expect(said(warnings).join("\n")).toContain(`(try 9): ${bad}`);

          // Repaired: when its time has come, the next run writes it and forgets the refusals.
          server.refused.clear();
          await redisDirtyProducts(redis).due(Date.now() + 2 * 3_600_000);
          await searchFlushJob(container);
          expect(server.written).toContain(bad);
          expect(await marked()).toBe(0);
          expect(await redis.zcard("search:dirty:refused")).toBe(0);
          expect(await redis.hlen("search:dirty:refusals")).toBe(0);
          errors.mockRestore();
          warnings.mockRestore();
        });

        it("the search server is down: the runs pause, and the pages are refreshed all the same", async () => {
          const container = getContainer();
          const [a, b] = productIds;
          await refreshed();
          server.down = 503;
          server.written.length = 0;

          // A's first change: the run finds the server down. Its page is refreshed anyway.
          await markSearchDirty(container, [a!]);
          await until(async () => !(await searchGathered()) && (await marked()) === 1);
          await flushSearch(container); // the run the change started, or nothing while it pauses
          expect(await refreshed()).toContain("product:load-0");
          expect(await redis.sunion("search:dirty", "search:dirty:working")).toEqual([a]);

          // The runs pause now: the minute job does not ask the server.
          const asked = server.requests;
          await searchFlushJob(container);
          expect(server.requests).toBe(asked);

          // A's second change and B's first, during the pause: both pages at once.
          await markSearchDirty(container, [a!]);
          expect(await refreshed()).toContain("product:load-0");
          await markSearchDirty(container, [b!]);
          expect(await refreshed()).toContain("product:load-1");
          expect(server.requests).toBe(asked);
          expect(await marked()).toBe(2);

          // The server is back: the next run after the pause writes both, nothing was lost.
          server.down = 0;
          resetSearchGathering();
          await searchFlushJob(container);
          expect([...new Set(server.written)].sort()).toEqual([a, b].sort());
          expect(await marked()).toBe(0);
          expect(await redis.zcard("search:dirty:refused")).toBe(0);

          // A wrong key (403) is the run's trouble too, not each product's: nothing is refused,
          // everything stays marked, the runs pause.
          server.down = 403;
          await markSearchDirty(container, productIds.slice(0, 5));
          await flushSearch(container, { force: true });
          expect(await redis.zcard("search:dirty:refused")).toBe(0);
          expect(await marked()).toBe(5);
          const asked403 = server.requests;
          await searchFlushJob(container);
          expect(server.requests).toBe(asked403);

          // More waits than one write takes (here 200 products that are gone, and all 40):
          // when the run ends in trouble, the pages of everything that still waits are
          // refreshed too, not only those of the part it tried.
          resetSearchGathering();
          await refreshed();
          const many = Array.from({ length: 200 }, (_, i) => `prod_gone_${i}`);
          await markSearchDirty(container, [...many, ...productIds]);
          await flushSearch(container, { force: true });
          const pages = await refreshed();
          expect(
            productIds.map((_, i) => `product:load-${i}`).filter((t) => !pages.includes(t)),
          ).toEqual([]);
          expect(await marked()).toBe(240);

          // The key is right again: everything is written or removed.
          server.down = 0;
          resetSearchGathering();
          await searchFlushJob(container);
          expect(await marked()).toBe(0);
          expect(await redis.zcard("search:dirty:refused")).toBe(0);
        });

        it("two workers (a deploy): only the holder of the lock takes; a killed worker's lock ends soon and its part is found again", async () => {
          const other = new Redis(redisUrl);
          const killed = new Redis(redisUrl);
          killed.on("error", () => {});
          const a = redisDirtyProducts(killed, 600);
          const b = redisDirtyProducts(other, 600);
          await a.add(["p1", "p2", "p3"]);
          const release = await a.lock();
          expect(release).not.toBeNull();
          expect(await b.lock()).toBeNull();
          expect(await b.take(10)).toEqual([]); // no lock, nothing taken
          expect((await a.take(2)).length).toBe(2);
          await b.add(["p1", "p2", "p3"]); // an event on the other worker meanwhile
          expect(await a.waiting()).toBe(3);
          // A run that takes longer than the lock's time keeps it: a timer renews it.
          await new Promise((r) => setTimeout(r, 1500));
          expect(await b.lock()).toBeNull();
          // The holder is killed: nothing renews the lock, it ends by itself, the other takes
          // over and finds the part the killed one had taken.
          killed.disconnect();
          await new Promise((r) => setTimeout(r, 800));
          const mine = await b.lock();
          expect(mine).not.toBeNull();
          await b.recover();
          expect((await b.take(10)).sort()).toEqual(["p1", "p2", "p3"]);
          await b.done(["p1", "p2", "p3"]);
          await release!().catch(() => {}); // the old holder's release does not free the new lock
          expect(await redisDirtyProducts(redis, 600).lock()).toBeNull();

          // A holder whose lock is gone (taken away here) notices and takes nothing more.
          await b.add(["p4"]);
          await redis.del("search:dirty:lock");
          await new Promise((r) => setTimeout(r, 500));
          expect(await b.take(10)).toEqual([]);
          await mine!();
          await redis.del("search:dirty");

          // A run that stood still and lost its lock must not take a product out of the sets:
          // the other worker has taken the same product over, with a newer change.
          const third = new Redis(redisUrl);
          const slow = redisDirtyProducts(third, 600);
          await slow.add(["q1", "q2", "q3"]);
          const slowLock = await slow.lock();
          expect((await slow.take(10)).sort()).toEqual(["q1", "q2", "q3"]);
          await redis.del("search:dirty:lock"); // its lock ran out while it stood still
          const next = await b.lock();
          await b.recover();
          expect((await b.take(10)).sort()).toEqual(["q1", "q2", "q3"]);
          // The slow one wakes up and ends its part, each id another way.
          await slow.done(["q1"]);
          expect(await slow.refuse(["q2"])).toEqual([0]);
          await slow.back(["q3"]);
          expect((await redis.smembers("search:dirty:working")).sort()).toEqual(["q1", "q2", "q3"]);
          expect((await redis.smembers("search:dirty")).sort()).toEqual(["q1", "q2", "q3"]);
          expect(await redis.zcard("search:dirty:refused")).toBe(0);
          expect(await slow.take(10)).toEqual([]); // and it takes nothing more
          // The new holder is killed before it ends: nothing is in no set.
          await redis.del("search:dirty:lock");
          const last = redisDirtyProducts(redis, 600);
          const lastLock = await last.lock();
          await last.recover();
          expect((await last.take(10)).sort()).toEqual(["q1", "q2", "q3"]);
          await last.done(["q1", "q2", "q3"]);
          await lastLock!();
          await slowLock!().catch(() => {});
          await next!().catch(() => {});
          third.disconnect();
          expect(await marked()).toBe(0);
          other.disconnect();
        });
      });
    },
  });
}
