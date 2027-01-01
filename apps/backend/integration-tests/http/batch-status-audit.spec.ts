import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { waitForAuditEntries } from "../helpers/audit";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

// Issue 2416: a bulk Publish / Make draft (POST /admin/products/batch, as the new admin's list
// sends it) keeps each product's status before and after in that product's own audit entry.
type Entry = {
  entity_id: string | null;
  before: Record<string, unknown>;
  after: { state: Record<string, unknown> };
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("product batch status in the audit log", () => {
      beforeEach(async () => {
        await seedRoles(getContainer());
      });

      const product = async (title: string, status: ProductStatus) => {
        const { result } = await createProductsWorkflow(getContainer()).run({
          input: {
            products: [
              {
                title,
                status,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 1000 }],
                  },
                ],
              },
            ],
          },
        });
        return result[0]!;
      };

      it("each product's entry has its old and new status", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const live = await product("Live camera", ProductStatus.PUBLISHED);
        const draft = await product("Draft camera", ProductStatus.DRAFT);
        const res = await api.post(
          "/admin/products/batch",
          {
            update: [
              { id: live.id, status: "draft" },
              { id: draft.id, status: "published" },
            ],
          },
          { headers: owner.headers, validateStatus: () => true },
        );
        expect(res.status).toBe(200);

        const entries = (await waitForAuditEntries(
          getContainer(),
          { action: "price.batch" },
          2,
        )) as unknown as Entry[];
        const of = (id: string) => entries.find((e) => e.entity_id === id)!;
        expect(of(live.id)).toMatchObject({
          before: { [live.id]: { status: "published" } },
          after: { state: { [live.id]: { status: "draft" } } },
        });
        expect(of(draft.id)).toMatchObject({
          before: { [draft.id]: { status: "draft" } },
          after: { state: { [draft.id]: { status: "published" } } },
        });
        // One product's entry holds nothing of the other.
        expect(JSON.stringify(of(live.id))).not.toContain(draft.id);
      });

      it("an update without a status keeps its entry as before: prices only", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const live = await product("Price only", ProductStatus.PUBLISHED);
        const variant = live.variants[0]!.id;
        await api.post(
          "/admin/products/batch",
          {
            update: [
              {
                id: live.id,
                variants: [{ id: variant, prices: [{ currency_code: "bdt", amount: 1100 }] }],
              },
            ],
          },
          { headers: owner.headers },
        );
        const [entry] = (await waitForAuditEntries(getContainer(), {
          action: "price.batch",
          entity_id: live.id,
        })) as unknown as Entry[];
        expect(Object.keys(entry!.before)).toEqual([variant]);
        expect(Object.keys(entry!.after.state)).toEqual([variant]);
      });
    });
  },
});
