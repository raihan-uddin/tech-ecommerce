import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    // Security review L2: public reads that cost many queries, and cart creation, are limited
    // per IP. The storefront server (private network, here: the test client on 127.0.0.1 with
    // no X-Forwarded-For) is never counted.
    describe("public rate limits (security review L2)", () => {
      let key: string;
      let regionId: string;

      beforeEach(async () => {
        resetRateLimits();
        const seeded = await seedStore(getContainer(), client!);
        key = seeded.publishableKey;
        regionId = seeded.regionId;
      });

      const call = (method: "get" | "post", path: string, ip?: string, body: object = {}) => {
        const headers = {
          "x-publishable-api-key": key,
          ...(ip ? { "x-forwarded-for": ip } : {}),
        };
        const opts = { headers, validateStatus: () => true };
        return method === "get" ? api.get(path, opts) : api.post(path, body, opts);
      };

      it.each([
        ["get", "/store/products/prod_missing/quantity-prices", 120],
        ["get", "/store/products/prod_missing/price-history", 120],
        ["get", "/store/filter-pages", 120],
        ["get", "/store/filter-pages/resolve?category=x", 120],
        ["post", "/store/carts", 60],
      ] as const)(
        "%s %s: %i per IP, then 429; another IP and the storefront pass",
        async (method, path, limit) => {
          const body = { region_id: regionId };
          const answers = await Promise.all(
            Array.from({ length: limit }, () => call(method, path, "203.0.113.7", body)),
          );
          expect(answers.filter((a) => a.status === 429)).toHaveLength(0);
          const over = await call(method, path, "203.0.113.7", body);
          expect(over.status).toBe(429);
          expect(over.headers["retry-after"]).toBeTruthy();
          expect((await call(method, path, "203.0.113.8", body)).status).not.toBe(429);
          for (let i = 0; i < 3; i++) {
            expect((await call(method, path, undefined, body)).status).not.toBe(429);
          }
        },
      );
    });
  },
});
