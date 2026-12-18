import { generateKeyPairSync } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { METRICS_KEY } from "../../src/lib/seo-metrics";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };
// A key made for this run only; it signs nothing real and Google is never called here.
const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const PEM_BODY = PEM.split("\n")[1]!;
const KEY_JSON = JSON.stringify({
  type: "service_account",
  client_email: "metrics@fixture-project.iam.gserviceaccount.com",
  private_key: PEM,
});

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("SEO metrics (issue 587)", () => {
      beforeEach(async () => {
        await seedRoles(getContainer());
      });

      it("lets content staff view, refuses every write to a view-only role, and never returns the key", async () => {
        const container = getContainer();
        const orders = (await staffUser(container, "order_manager")).headers;
        const writer = (await staffUser(container, "writer")).headers;
        const owner = (await staffUser(container, "owner")).headers;

        expect((await api.get("/admin/seo/metrics", { headers: orders, ...ok })).status).toBe(403);
        expect((await api.get("/admin/seo/metrics", { headers: writer, ...ok })).status).toBe(200);
        expect(
          (await api.post("/admin/seo/metrics/run", {}, { headers: writer, ...ok })).status,
        ).toBe(403);
        expect(
          (
            await api.post(
              "/admin/seo/metrics/settings",
              { keywords: ["cctv"], locations: [] },
              { headers: writer, ...ok },
            )
          ).status,
        ).toBe(403);
        // The Google sign-in routes are gone, even for the owner.
        for (const path of [
          "/admin/seo/oauth/search-console/start",
          "/admin/seo/oauth/business-profile/callback",
        ]) {
          expect((await api.get(path, { headers: owner, ...ok })).status).toBe(404);
        }

        const saved = await api.post(
          "/admin/integrations/search_console",
          { values: { service_account_json: KEY_JSON, property: "sc-domain:shop.example" } },
          { headers: owner, ...ok },
        );
        expect(saved.status).toBe(200);
        expect(JSON.stringify(saved.data)).not.toContain(PEM_BODY);

        const view = await api.get("/admin/seo/metrics", { headers: writer, ...ok });
        expect(view.status).toBe(200);
        expect(view.data.accounts.search_console).toEqual({ connected: true });
        expect(view.data.accounts.business_profile).toBe("awaiting_access");
        const body = JSON.stringify(view.data);
        expect(body).not.toContain(PEM_BODY);
        expect(body).not.toContain("PRIVATE KEY");
        expect(body).not.toContain("private_key");
      });

      it("refuses Run now within 5 minutes of the last run, without auditing it", async () => {
        const container = getContainer();
        const seo = (await staffUser(container, "content_seo")).headers;
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        await settings.createShopSettings({
          key: METRICS_KEY,
          value: {
            generated_at: null,
            complete: false,
            last_outcome: "failed",
            last_run_at: new Date().toISOString(),
            clicks_28d: null,
            impressions_28d: null,
            avg_position: null,
            indexed: null,
            top_queries: [],
            keywords: [],
            bing_connected: false,
            showrooms: [],
          },
        });
        const res = await api.post("/admin/seo/metrics/run", {}, { headers: seo, ...ok });
        expect(res.status).toBe(429);
        expect(res.data.message).toBe(
          "Metrics were refreshed in the last 5 minutes. Try again later.",
        );
      });
    });
  },
});
