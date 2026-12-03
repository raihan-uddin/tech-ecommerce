import { medusaIntegrationTestRunner } from "@medusajs/test-utils";

jest.setTimeout(60 * 1000);

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api }) => {
    describe("health endpoints", () => {
      afterEach(() => {
        delete process.env.REDIS_URL;
      });

      it("GET /health (Medusa liveness) returns 200", async () => {
        const res = await api.get("/health");
        expect(res.status).toBe(200);
      });

      it("GET /ready returns 200 when Postgres is up and Redis is not configured (tests)", async () => {
        const res = await api.get("/ready");
        expect(res.status).toBe(200);
        expect(res.data).toEqual({ status: "ok", postgres: "ok", redis: "not_configured" });
      });

      it("GET /ready returns 503 naming Redis when Redis is down", async () => {
        process.env.REDIS_URL = "redis://127.0.0.1:1"; // nothing listens on port 1
        const res = await api.get("/ready", { validateStatus: () => true });
        expect(res.status).toBe(503);
        expect(res.data).toEqual({ status: "error", postgres: "ok", redis: "down" });
      });
    });
  },
});
