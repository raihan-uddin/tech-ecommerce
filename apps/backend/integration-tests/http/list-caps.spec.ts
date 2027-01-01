import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

// Read limits on the order-related lists: a role without customers.export gets at most 50 rows a
// page and the first 200 rows, as on orders (rbac.spec M2). customers.export is not limited.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("read limits on returns, claims, exchanges and fulfilments", () => {
      beforeEach(async () => {
        await seedRoles(getContainer());
      });

      const call = (path: string, headers: object) =>
        api.get(path, { headers, validateStatus: () => true });

      it("caps a large limit and refuses a deep page for an orders-only role", async () => {
        const sales = await staffUser(getContainer(), "sales_showroom");
        const accounts = await staffUser(getContainer(), "accounts");
        for (const [list, rows] of [
          ["/admin/returns", "returns"],
          ["/admin/claims", "claims"],
          ["/admin/exchanges", "exchanges"],
        ] as const) {
          const capped = await call(`${list}?limit=1000`, sales.headers);
          expect([list, capped.status, capped.data.limit]).toEqual([list, 200, 50]);
          expect(Array.isArray(capped.data[rows])).toBe(true);
          expect((await call(`${list}?offset=150&limit=50`, sales.headers)).status).toBe(200);
          expect([list, (await call(`${list}?offset=500`, sales.headers)).status]).toEqual([
            list,
            403,
          ]);
          const all = await call(`${list}?limit=1000`, accounts.headers);
          expect([list, all.status, all.data.limit]).toEqual([list, 200, 1000]);
        }
        // Fulfilments: the limit is checked before the route, whatever it answers.
        expect((await call("/admin/fulfillments?offset=500", sales.headers)).status).toBe(403);
      });
    });
  },
});
