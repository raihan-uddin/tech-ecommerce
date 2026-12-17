import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Sitemap counts on the SEO Center (issue 529): who may read and refresh. The XML parse is
// covered in seo-sitemaps.unit.spec.ts. This test does not fetch a storefront.
const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("GET/POST /admin/seo/sitemaps (issue 529)", () => {
      it("lets content staff read an empty count and refuses roles that cannot view or publish", async () => {
        const container = getContainer();
        await seedStore(container, client!);
        await seedRoles(container);
        const orderManager = (await staffUser(container, "order_manager")).headers;
        const writer = (await staffUser(container, "writer")).headers;

        expect(
          (await api.get("/admin/seo/sitemaps", { headers: orderManager, ...ok })).status,
        ).toBe(403);
        expect((await api.post("/admin/seo/sitemaps", {}, { headers: writer, ...ok })).status).toBe(
          403,
        );

        const empty = await api.get("/admin/seo/sitemaps", { headers: writer, ...ok });
        expect(empty.status).toBe(200);
        expect(empty.data).toMatchObject({
          generated_at: null,
          complete: false,
          last_outcome: "never",
          en: 0,
          bn: 0,
          files: [],
        });
        expect(empty.data.site_url === null || typeof empty.data.site_url === "string").toBe(true);
      });
    });
  },
});
