import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("SEO metrics access (issue 587)", () => {
      it("an order manager cannot read the metrics", async () => {
        await seedRoles(getContainer());
        const orders = await staffUser(getContainer(), "order_manager");
        const res = await api.get("/admin/seo/metrics", {
          headers: orders.headers,
          validateStatus: () => true,
        });
        expect(res.status).toBe(403);
      });
    });
  },
});
