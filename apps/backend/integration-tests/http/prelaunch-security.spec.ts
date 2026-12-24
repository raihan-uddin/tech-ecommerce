import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { QUEUE_RANGE_DAYS } from "../../src/lib/order-queue";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

const ok = { validateStatus: () => true };
const DAY_MS = 24 * 60 * 60 * 1000;

// Findings of the pre-launch security review (issues 35 and 371): M1 and L2.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("pre-launch security review", () => {
      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
      });

      it("M1: without customers.export the order queue stops at row 200 and at 31 days", async () => {
        const container = getContainer();
        const support = await staffUser(container, "support_readonly");
        const manager = await staffUser(container, "manager");
        const queue = (query: string, headers: object) =>
          api.get(`/admin/order-queue${query}`, { headers, ...ok });

        // Rows: the first 200 only, however the page is cut.
        expect((await queue("?limit=200&offset=0", support.headers)).status).toBe(200);
        expect((await queue("?limit=50&offset=150", support.headers)).status).toBe(200);
        const deep = await queue("?limit=50&offset=151", support.headers);
        expect(deep.status).toBe(403);
        expect(deep.data.message).toContain("first 200 rows");
        expect((await queue("?limit=1&offset=200", support.headers)).status).toBe(403);

        // Dates: a wide range is cut to 31 days ending at `to`; no dates means the last 31 days.
        const wide = await queue("?from=2020-01-01&to=2026-06-30", support.headers);
        expect(wide.status).toBe(200);
        expect(wide.data).toMatchObject({ from: "2026-05-31", to: "2026-06-30" });
        const open = await queue("", support.headers);
        const days = (Date.parse(open.data.to) - Date.parse(open.data.from)) / DAY_MS + 1;
        expect(days).toBe(QUEUE_RANGE_DAYS);

        // A role with the export key is not limited.
        expect((await queue("?limit=50&offset=500", manager.headers)).status).toBe(200);
        const all = await queue("?from=2020-01-01&to=2026-06-30", manager.headers);
        expect(all.data).toMatchObject({ from: "2020-01-01", to: "2026-06-30" });
        expect((await queue("", manager.headers)).data.from).toBeUndefined();
      });

      it("M1: batch invoices are limited to 30 requests in 15 minutes for each staff member", async () => {
        const container = getContainer();
        const support = await staffUser(container, "support_readonly");
        const other = await staffUser(container, "order_manager");
        // Every request counts, also a refused one, so no PDF needs rendering here.
        const invoices = (headers: object) => api.get("/admin/invoices", { headers, ...ok });
        for (let i = 0; i < 30; i++) expect((await invoices(support.headers)).status).toBe(400);
        const blocked = await invoices(support.headers);
        expect(blocked.status).toBe(429);
        expect(blocked.headers["retry-after"]).toBe("900");
        // The limit is per user: a colleague behind the same IP still prints.
        expect((await invoices(other.headers)).status).toBe(400);
      });

      it("L2: staff login is locked after 5 failed attempts for an email; GET is refused", async () => {
        const email = "owner@example.test";
        const password = `wrong-${Date.now()}`;
        const login = (body: object) => api.post("/auth/user/emailpass", body, ok);

        for (let i = 0; i < 5; i++) expect((await login({ email, password })).status).toBe(401);
        // Locked for this network (issue 288): answered like a wrong password, never as "locked"
        // (staff-login.spec.ts has the lockout's own tests).
        const blocked = await login({ email, password });
        expect(blocked.status).toBe(401);
        expect(blocked.data.message).toBe("Invalid email or password");
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const rows = await pg("staff_login_lock").select("network", "failures", "locked_until");
        // Counted on the normalised email, not on how it was typed; not counted while locked.
        expect((await login({ email: " Owner@Example.test ", password })).status).toBe(401);
        expect(await pg("staff_login_lock").select("network", "failures", "locked_until")).toEqual(
          rows,
        );
        expect(rows.map((r) => r.failures)).toEqual([5, 5]);
        // Another account is still answered (the per-IP limit of 10 is not reached yet).
        expect((await login({ email: "other@example.test", password })).status).toBe(401);

        // Core would also log in on GET with a JSON body, past the limit.
        const get = await api.get("/auth/user/emailpass", ok);
        expect(get.status).toBe(405);
      });

      it("L2: one IP gets 10 failed staff logins, then 429 for any email", async () => {
        const password = `wrong-${Date.now()}`;
        const login = (n: number) =>
          api.post("/auth/user/emailpass", { email: `staff${n}@example.test`, password }, ok);
        for (let i = 0; i < 10; i++) expect((await login(i)).status).toBe(401);
        expect((await login(99)).status).toBe(429);
      });

      // Security review of #1474 (admin. may run without Cloudflare Access): the rest of the staff
      // sign-in surface is limited per IP, whatever the answer.
      it("#1474: /auth/session takes 10 a minute per IP, then 429", async () => {
        // Without a token core answers 401 before any route middleware: only sessions made from a
        // token (which /auth/user/emailpass already limits) are counted.
        expect((await api.post("/auth/session", {}, ok)).status).toBe(401);
        const { headers } = await staffUser(getContainer(), "support_readonly");
        const session = () => api.post("/auth/session", {}, { headers, ...ok });
        for (let i = 0; i < 10; i++) expect((await session()).status).toBe(200);
        const blocked = await session();
        expect(blocked.status).toBe(429);
        expect(blocked.headers["retry-after"]).toBe("60");
      });

      it("#1474: staff register takes 5 an hour per IP", async () => {
        const register = (n: number) =>
          api.post(
            "/auth/user/emailpass/register",
            { email: `new${n}-${Date.now()}@example.test`, password: "a-long-test-password-1" },
            ok,
          );
        for (let i = 0; i < 5; i++) expect((await register(i)).status).toBe(200);
        expect((await register(99)).status).toBe(429);
      });

      it("#1474: two-factor POSTs take 5 a minute per IP", async () => {
        const verify = () =>
          api.post("/auth/mfa/challenges/authmfachal_x/verify", { method: "totp", code: "1" }, ok);
        for (let i = 0; i < 5; i++) expect((await verify()).status).not.toBe(429);
        expect((await verify()).status).toBe(429);
      });
    });
  },
});
