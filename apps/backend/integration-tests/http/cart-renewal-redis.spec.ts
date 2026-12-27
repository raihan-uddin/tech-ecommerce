import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import Redis from "ioredis";
import { cartRenewalSuite } from "../helpers/cart-renewal-suite";

/**
 * The same tests on the Redis lock, as production runs. Needs a real Redis, like
 * system-status.spec.ts; uses database 14, which must be empty before, so only keys of this test
 * are ever removed.
 */
jest.setTimeout(180 * 1000);

const realUrl = process.env.TEST_REDIS_URL;
const target = new URL(realUrl ?? "redis://localhost:6379");
target.pathname = "/14";

if (!realUrl) {
  describe.skip("renewing a cart while it is checked out, Redis lock (needs Redis)", () => {
    it("skipped", () => undefined);
  });
} else {
  // Read when the runner loads medusa-config.ts (its `env` option is applied after that).
  process.env.REDIS_URL = target.toString();
  const redis = new Redis(target.toString(), { lazyConnect: true });
  let ours = false;
  beforeAll(async () => {
    if (await redis.dbsize()) throw new Error("Redis database 14 is not empty: not touched");
    ours = true;
  });
  medusaIntegrationTestRunner({
    testSuite: ({ api, getContainer }) => {
      describe("renewing a cart while it is checked out, Redis lock (issue 2156)", () =>
        cartRenewalSuite(api, getContainer));
    },
  });
  afterAll(async () => {
    delete process.env.REDIS_URL;
    if (ours) await redis.flushdb();
    redis.disconnect();
  });
}
