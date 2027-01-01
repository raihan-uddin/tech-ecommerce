import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import Redis from "ioredis";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { INTEGRATIONS_MODULE } from "../../src/modules/integrations";
import type IntegrationsModuleService from "../../src/modules/integrations/service";
import { forgetSystemStatus } from "../../src/lib/system-status";
import { redisProxy } from "../helpers/redis-proxy";
import { staffUser } from "../helpers/staff";

/**
 * Settings → System status (issue 1821), with Redis there, away and back. Needs a real Redis, like cart-redis-outage.spec.ts; uses database 14, which must be
 * empty before, so only keys of this test are ever removed.
 */
jest.setTimeout(180 * 1000);

const realUrl = process.env.TEST_REDIS_URL;
const target = new URL(realUrl ?? "redis://localhost:6379");
target.pathname = "/14";
const proxy = redisProxy(target, 21_000 + (process.pid % 20_000));

if (!realUrl) {
  describe.skip("system status (needs Redis)", () => {
    it("skipped", () => undefined);
  });
} else {
  const before = process.env.REDIS_URL;
  process.env.REDIS_URL = proxy.url;
  const redis = new Redis(target.toString(), { lazyConnect: true });
  let ours = false;
  beforeAll(async () => {
    if (await redis.dbsize()) throw new Error("Redis database 14 is not empty: not touched");
    ours = true;
    await proxy.up();
  });
  medusaIntegrationTestRunner({
    testSuite: ({ api, getContainer }) => {
      const any = { validateStatus: () => true };
      const path = "/admin/system-status";

      it("needs the right to see settings", async () => {
        const container = getContainer();
        await seedRoles(container);
        const stock = await staffUser(container, "warehouse_stock");
        expect((await api.get(path, any)).status).toBe(401);
        expect((await api.get(path, { ...any, headers: stock.headers })).status).toBe(403);
      });

      it("says how the parts are, also when Redis goes away and comes back", async () => {
        const container = getContainer();
        await seedRoles(container);
        const { headers } = await staffUser(container, "owner");
        const ask = async () => {
          forgetSystemStatus();
          const at = Date.now();
          const res = await api.get(path, { ...any, headers, timeout: 20_000 });
          return { status: res.status, data: res.data, ms: Date.now() - at };
        };
        // The worker's note of the last refresh: read from Redis by any process.
        const at = new Date().toISOString();
        await redis.hset("cloudflare-purge:last", { at });
        process.env.CF_ZONE_ID = "zone1";
        process.env.CF_PURGE_TOKEN = "token1";
        const mfaBefore = process.env.AUTH_MFA_ENCRYPTION_KEY;
        delete process.env.AUTH_MFA_ENCRYPTION_KEY;
        try {
          const up = await ask();
          expect(up.status).toBe(200);
          expect(up.data).toEqual({
            checked_at: expect.any(String),
            parts: {
              database: "ok",
              redis: "ok",
              search: "not_configured",
              email: "not_configured",
              storage: "not_configured",
              purge: "ok",
            },
            purge: { last_at: at, last_failed_at: null },
            email_test_mode: false,
            email_key_unreadable: false,
            order_alerts: false,
            emails: { waiting: 0, failed: 0, failed_days: 7 },
            deleted_locations_linked: [],
            private_files: 0,
            two_factor_key: false,
          });

          // The key for two-factor sign-in (issue 2138): only whether it is there, and only the
          // Owner is told, also from the same kept answer.
          const mfaKey = randomUUID();
          process.env.AUTH_MFA_ENCRYPTION_KEY = mfaKey;
          const withKey = (await ask()).data;
          expect(withKey.two_factor_key).toBe(true);
          expect(JSON.stringify(withKey)).not.toContain(mfaKey);
          const manager = await staffUser(container, "manager");
          const theirs = await api.get(path, { ...any, headers: manager.headers });
          expect(theirs.status).toBe(200);
          expect(theirs.data).not.toHaveProperty("two_factor_key");

          // The saved email key was made with another encryption key.
          await container
            .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
            .createIntegrationConnectors({
              slug: "email",
              settings: { provider: "brevo", mode: "live" },
              credentials: { api_key: "enc:v1:not-an-envelope" },
            });
          const unreadable = (await ask()).data;
          expect([unreadable.parts.email, unreadable.email_key_unreadable]).toEqual(["down", true]);

          // A bearer token needs no Redis; a cookie session does, and Medusa waits for it.
          await proxy.down();
          const down = await ask();
          expect(down.data.parts).toMatchObject({
            database: "ok",
            redis: "down",
            purge: "unknown",
          });
          expect(down.ms).toBeLessThan(5000);

          await proxy.up();
          for (let i = 0; i < 50 && (await ask()).data.parts.redis !== "ok"; i++) {
            await new Promise((r) => setTimeout(r, 100));
          }
          expect((await ask()).data.parts).toMatchObject({ redis: "ok", purge: "ok" });
        } finally {
          delete process.env.CF_ZONE_ID;
          delete process.env.CF_PURGE_TOKEN;
          if (mfaBefore === undefined) delete process.env.AUTH_MFA_ENCRYPTION_KEY;
          else process.env.AUTH_MFA_ENCRYPTION_KEY = mfaBefore;
        }
      });
    },
  });
  afterAll(async () => {
    if (before === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = before;
    if (ours) await redis.flushdb();
    redis.disconnect();
    await proxy.down();
  });
}
