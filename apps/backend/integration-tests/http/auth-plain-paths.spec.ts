import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(120 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

/** A path that is not plain, made from a plain one (segment `n`; 1 = after /auth or /hooks). */
const notPlain = (path: string, n: number) => {
  const parts = path.split("/");
  const s = parts[n + 1]!;
  parts[n + 1] = `%${s.charCodeAt(0).toString(16)}${s.slice(1)}`;
  return parts.join("/");
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("auth and webhook paths must be plain", () => {
      let store: Record<string, string>;

      beforeEach(async () => {
        resetRateLimits();
        const seeded = await seedStore(getContainer(), client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
      });

      const PATHS = [
        "/auth/user/emailpass",
        "/auth/user/emailpass/register",
        "/auth/user/emailpass/reset-password",
        "/auth/user/emailpass/update",
        "/auth/customer/phonepass",
        "/auth/customer/phonepass/register",
        "/auth/customer/phonepass/reset-password",
        "/auth/customer/phonepass/update",
        "/auth/customer/emailpass",
        "/auth/customer/google/callback",
        "/auth/token/refresh",
        "/hooks/payment/sslcommerz_default",
      ];

      it("a path that is not plain is not found", async () => {
        for (const path of PATHS) {
          const segments = path.split("/").length - 2;
          for (let n = 1; n <= segments; n++) {
            const url = notPlain(path, n);
            for (const u of [url, `${url}/`, `${url}?a=1`]) {
              const res = await api.post(u, {}, ok);
              expect([u, res.status, res.data]).toEqual([
                u,
                404,
                { type: "not_found", message: "Not found" },
              ]);
            }
          }
          expect((await api.get(notPlain(path, segments), ok)).status).toBe(404);
        }
      });

      it.each([
        ["/auth/user/emailpass", { email: "owner@example.test" }],
        ["/auth/customer/phonepass", { identifier: "01712345678" }],
      ])(
        "%s: plain, trailing-slash and upper-case paths share one failed-login limit",
        async (path, who) => {
          const upper = path.replace("/auth/", "/AUTH/");
          const login = (url: string) =>
            api.post(url, { ...who, password: `wrong-${Date.now()}` }, ok);
          for (const url of [path, `${path}/`, upper, path, `${path}/`]) {
            expect([url, (await login(url)).status]).toEqual([url, 401]);
          }
          for (const url of [path, `${path}/`, upper]) {
            expect([url, (await login(url)).status]).toEqual([url, 429]);
          }
        },
      );

      it("register works on the plain path and keeps its password rule", async () => {
        const register = (url: string, phone: string, password: string) =>
          api.post(url, { phone, password }, ok);
        const path = "/auth/customer/phonepass/register";
        expect((await register(path, "01712345678", "short")).status).toBe(400);
        expect((await register(`${path}/`, "01712345678", "short")).status).toBe(400);
        const made = await register(path, "01712345678", "camera-1234");
        expect(made.status).toBe(200);
        expect(made.data.token).toBeTruthy();
      });

      it("a path that cannot be decoded is a 400, without an error in the log", async () => {
        const logger = getContainer().resolve(ContainerRegistrationKeys.LOGGER);
        const error = jest.spyOn(logger, "error");
        for (const url of ["/auth/user/%zz", "/hooks/payment/%E0%A4%A", "/store/products/%zz"]) {
          const res = await api.get(url, { headers: store, ...ok });
          expect([url, res.status, res.data]).toEqual([
            url,
            400,
            { type: "invalid_data", message: "Malformed path" },
          ]);
        }
        expect(error).not.toHaveBeenCalled();
        error.mockRestore();
      });

      it("setting a new password from a reset link is limited per IP; a few mistakes are fine", async () => {
        for (const path of ["/auth/user/emailpass/update", "/auth/customer/phonepass/update"]) {
          const update = () => api.post(path, { token: "x", password: "camera-1234" }, ok);
          for (let i = 0; i < 10; i++) expect([path, (await update()).status]).toEqual([path, 401]);
          expect([path, (await update()).status]).toEqual([path, 429]);
        }
      });

      it("a query string is not checked, and other store paths are not affected", async () => {
        const reset = await api.post(
          "/auth/user/emailpass/reset-password?from=%2Fapp%2Flogin",
          { identifier: "nobody@example.test" },
          ok,
        );
        expect(reset.status).toBe(201);
        const other = await api.get("/store/brands/caf%C3%A9/best-sellers", ok);
        expect(other.data).not.toEqual({ type: "not_found", message: "Not found" });
      });
    });
  },
});
