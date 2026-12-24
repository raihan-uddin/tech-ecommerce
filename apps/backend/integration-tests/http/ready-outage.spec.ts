import { asValue } from "@medusajs/framework/awilix";
import { ContainerRegistrationKeys, ModulesSdkUtils } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { redisProxy } from "../helpers/redis-proxy";

jest.setTimeout(120 * 1000);

// What the shop's public status address stands on (issue 1872): GET /ready says 503 within its two
// seconds when the database or Redis is cut off or stops answering, and 200 again when it is back.
// The check reaches both real servers through a small TCP proxy; needs Redis (TEST_REDIS_URL, as
// CI), which is only pinged.
const redisUrl = process.env.TEST_REDIS_URL;
// Below the ports the system gives to outgoing connections (32768 up on Linux).
const port = 12_000 + (process.pid % 10_000);

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer, dbConfig }) => {
    const redis = redisProxy(new URL(redisUrl ?? "redis://127.0.0.1"), port);
    const database = redisProxy(new URL(dbConfig.clientUrl), port + 10_000);
    const ready = async () => {
      const from = Date.now();
      const res = await api.get("/ready", { validateStatus: () => true });
      expect(Date.now() - from).toBeLessThan(3_500); // the shop waits 4 s for it
      return { code: res.status, ...res.data };
    };
    const well = { code: 200, status: "ok", postgres: "ok", redis: "ok" };
    /** Ready again within 30 seconds (the database took about 10 on a busy machine). */
    const back = async () => {
      const until = Date.now() + 30_000;
      while ((await ready()).code !== 200 && Date.now() < until)
        await new Promise((r) => setTimeout(r, 200));
      expect(await ready()).toEqual(well);
    };

    (redisUrl ? describe : describe.skip)("GET /ready in an outage", () => {
      const key = ContainerRegistrationKeys.PG_CONNECTION;
      let direct: unknown;
      let proxied: ReturnType<typeof ModulesSdkUtils.createPgConnection>;

      beforeAll(async () => {
        await Promise.all([redis.up(), database.up()]);
        process.env.REDIS_URL = redis.url;
        // As the app makes its own connection, only through the proxy.
        proxied = ModulesSdkUtils.createPgConnection({ clientUrl: database.url });
        direct = getContainer().resolve(key);
        getContainer().register(key, asValue(proxied));
      });
      afterAll(async () => {
        delete process.env.REDIS_URL;
        getContainer().register(key, asValue(direct));
        await proxied.destroy();
        await Promise.all([redis.down(), database.down()]);
      });

      it("Redis cut off, then back", async () => {
        await back();
        await redis.down();
        expect(await ready()).toEqual({ ...well, code: 503, status: "error", redis: "down" });
        await redis.up();
        await back();
      });

      it.each(["down", "freeze"] as const)("database: %s, then back", async (how) => {
        await back();
        await database[how]();
        expect(await ready()).toEqual({ ...well, code: 503, status: "error", postgres: "down" });
        await database.up();
        await back();
      });
    });
  },
});
