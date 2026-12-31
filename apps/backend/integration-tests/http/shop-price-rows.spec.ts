import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };
const [client] = loadAllClients();
const MEILI = "http://search.test";

/** Polls `check` until it passes (subscribers run after the response). */
async function eventually(check: () => Promise<void>) {
  for (let i = 0; i < 100; i++) {
    try {
      return await check();
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  await check();
}

// Catalogue → Prices in the new admin (issue 2319) saves each changed row on its own through
// POST /admin/variants/:id/shop-price (#2311). Three rows saved one after the other: each save
// leaves its own activity-log entry, price-history point and search sync, as a single save does.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("three rows of the Prices table, each through the shop-price rule", () => {
      const realFetch = globalThis.fetch;
      const meiliBefore = process.env.MEILISEARCH_HOST;
      let indexed: string[] = [];

      beforeEach(() => {
        indexed = [];
        process.env.MEILISEARCH_HOST = MEILI;
        // The search server: records the products written, and answers every task as done.
        jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
          const url = String(input);
          if (!url.startsWith(MEILI)) return realFetch(input as never, init);
          if (url.includes("/documents?") && init?.method === "POST") {
            indexed.push(...(JSON.parse(String(init.body)) as { id: string }[]).map((d) => d.id));
          }
          const body = url.includes("/tasks/") ? { status: "succeeded" } : { taskUid: 1 };
          return new Response(JSON.stringify(body), { status: 200 });
        });
      });

      afterEach(() => {
        if (meiliBefore === undefined) delete process.env.MEILISEARCH_HOST;
        else process.env.MEILISEARCH_HOST = meiliBefore;
        jest.restoreAllMocks();
      });

      it("each save: activity log, price history and search sync for its own row", async () => {
        const container = getContainer();
        await seedRoles(container);
        const seeded = await seedStore(container, client!);
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: ["Dome 4MP", "Bullet 2MP", "NVR 8ch"].map((title, i) => ({
              title,
              status: ProductStatus.PUBLISHED,
              sales_channels: [{ id: seeded.salesChannelId }],
              options: [{ title: "Default", values: ["Default"] }],
              variants: [
                {
                  title: "Default",
                  options: { Default: "Default" },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: 1000 * (i + 1) }],
                },
              ],
            })),
          },
        });
        const rows = result.map((p, i) => ({
          productId: p.id,
          variantId: p.variants[0]!.id,
          amount: 1000 * (i + 1) + 50,
        }));
        const manager = await staffUser(container, "manager");
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const extras = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);

        for (const row of rows) {
          indexed = [];
          const res = await api.post(
            `/admin/variants/${row.variantId}/shop-price`,
            { amount: row.amount, remove_region: true },
            { headers: manager.headers, ...ok },
          );
          expect(res.status).toBe(200);
          expect(res.data.pricing.amount).toBe(row.amount);

          const entries = await audit.listAuditEntries({
            entity_id: row.variantId,
            action: "price.update",
          });
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({ actor_user_id: manager.user.id });

          await eventually(async () => {
            const points = await extras.listVariantPricePoints({ variant_id: row.variantId });
            expect(points.map((p) => Number(p.amount))).toContain(row.amount);
          });
          expect(indexed).toContain(row.productId);
        }

        // One row's save never touched another's price.
        for (const row of rows) {
          const read = await api.get(`/admin/variants/${row.variantId}/pricing`, {
            headers: manager.headers,
            ...ok,
          });
          expect(read.data.pricing.amount).toBe(row.amount);
          expect(
            await audit.listAuditEntries({ entity_id: row.variantId, action: "price.update" }),
          ).toHaveLength(1);
        }
      });
    });
  },
});
