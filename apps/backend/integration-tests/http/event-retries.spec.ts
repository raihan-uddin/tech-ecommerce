import path from "node:path";
import { JobLoader } from "@medusajs/framework/jobs";
import type { IEventBusModuleService } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import Redis from "ioredis";
import { JOB_ALERT } from "../../src/lib/job-alerts";

/**
 * Retries and failure reports for subscribers and scheduled jobs (issue 25), on the modules
 * production runs: the app boots with the Redis event bus and workflow engine exactly as
 * medusa-config.ts sets them up (the other specs use Medusa's in-memory ones). Only the wait
 * between attempts is shortened, per emit. Needs a real Redis (CI's service container; locally
 * REDIS_URL=redis://localhost:6379); uses database 15, which nothing else uses.
 */
jest.setTimeout(180 * 1000);

const url = process.env.TEST_REDIS_URL;
const redisUrl = (() => {
  const u = new URL(url ?? "redis://localhost:6379");
  u.pathname = "/15";
  return u.toString();
})();
const flush = async () => {
  const redis = new Redis(redisUrl);
  await redis.flushdb();
  redis.disconnect();
};

const EVENT = "test.retries";
const FAST = { backoff: { type: "exponential", delay: 50 } };
const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i++) await new Promise((r) => setTimeout(r, 100));
  expect(done()).toBe(true);
};

if (!url) {
  describe.skip("subscriber retries and failure reports (needs Redis)", () => {
    it("skipped", () => undefined);
  });
} else {
  // Read when the runner loads medusa-config.ts (its `env` option is applied after that).
  process.env.REDIS_URL = redisUrl;
  medusaIntegrationTestRunner({
    hooks: { beforeServerStart: flush },
    testSuite: ({ getContainer }) => {
      describe("subscriber retries and failure reports (issue 25)", () => {
        const subscribed: [() => Promise<void>, string][] = [];
        const bus = () =>
          getContainer().resolve(Modules.EVENT_BUS) as IEventBusModuleService & {
            emit(message: object, options: object): Promise<void>;
          };
        const subscribe = (id: string, handler: () => Promise<void>) => {
          bus().subscribe(EVENT, handler, { subscriberId: id });
          subscribed.push([handler, id]);
        };
        const alerts = (errors: jest.SpyInstance) =>
          errors.mock.calls.map((c) => String(c[0])).filter((m) => m.includes(JOB_ALERT));

        afterEach(() => {
          for (const [handler, id] of subscribed.splice(0)) {
            bus().unsubscribe(EVENT, handler, { subscriberId: id });
          }
          jest.restoreAllMocks();
        });
        afterAll(async () => {
          delete process.env.REDIS_URL;
          await flush();
        });

        it("a subscriber that throws twice runs three times; the one that worked runs once", async () => {
          const errors = jest.spyOn(
            getContainer().resolve(ContainerRegistrationKeys.LOGGER),
            "error",
          );
          const runs = { steady: 0, flaky: 0 };
          const effects: string[] = [];
          subscribe("test-steady", async () => {
            runs.steady++;
            effects.push("steady");
          });
          subscribe("test-flaky", async () => {
            if (++runs.flaky < 3) throw new Error("not yet");
            effects.push("flaky");
          });

          await bus().emit({ name: EVENT, data: { id: "order_test1" } }, FAST);
          await until(() => effects.includes("flaky"));
          await new Promise((r) => setTimeout(r, 500)); // nothing runs again afterwards

          expect(runs).toEqual({ steady: 1, flaky: 3 });
          expect(effects.sort()).toEqual(["flaky", "steady"]);
          expect(alerts(errors)).toEqual([]);
        });

        it("a subscriber that always fails is tried 5 times, then reported once without the payload", async () => {
          const errors = jest.spyOn(
            getContainer().resolve(ContainerRegistrationKeys.LOGGER),
            "error",
          );
          let runs = 0;
          subscribe("test-broken", async () => {
            runs++;
            throw new Error("customer someone@example.test cannot be reached");
          });

          await bus().emit(
            { name: EVENT, data: { id: "order_test2", email: "someone@example.test" } },
            FAST,
          );
          await until(() => alerts(errors).length > 0);
          await new Promise((r) => setTimeout(r, 500)); // no second report, no sixth attempt

          expect(runs).toBe(5); // attempts in medusa-config.ts
          expect(alerts(errors)).toEqual([
            `${JOB_ALERT} subscriber failed after 5 attempt(s): event=${EVENT} subscribers=test-broken ids=order_test2`,
          ]);

          // Redis: the failed event is kept for diagnosis, the finished one of the first test is
          // not, and the queue's keys still have Medusa's prefix (a deploy must not strand
          // events queued by the release before it).
          const redis = new Redis(redisUrl);
          const queue = "RedisEventBusService:events-queue";
          expect(await redis.zcard(`${queue}:failed`)).toBe(1);
          expect(await redis.zcard(`${queue}:completed`)).toBe(0);
          redis.disconnect();
        });

        it("a scheduled job that throws is logged at error level by name", async () => {
          const container = getContainer();
          const errors = jest.spyOn(container.resolve(ContainerRegistrationKeys.LOGGER), "error");
          await new JobLoader(path.join(__dirname, "../fixtures/jobs"), container).load();

          const { errors: failed } = await container
            .resolve(Modules.WORKFLOW_ENGINE)
            .run("job-fixture-always-fails", { input: {}, throwOnError: false });

          expect(failed).toHaveLength(1);
          // The line infra/scripts/log-alerts.sh matches (and the error tracker receives).
          expect(errors.mock.calls.map((c) => String(c[0]))).toContainEqual(
            "Scheduled job fixture-always-fails failed with error: fixture job failed",
          );
        });
      });
    },
  });
}
