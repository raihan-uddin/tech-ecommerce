import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Feed counts on the SEO Center (issues 504 and 510). The fetch is covered in
// seo-feeds.unit.spec.ts. This test does not call the storefront.
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("GET /admin/seo/feeds (issues 504, 510)", () => {
      it("refuses a role that cannot view content", async () => {
        const container = getContainer();
        await seedRoles(container);
        const orderManager = (await staffUser(container, "order_manager")).headers;
        expect((await api.get("/admin/seo/feeds", { headers: orderManager, ...ok })).status).toBe(
          403,
        );
      });
    });
  },
});
