import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import {
  createProductCategoriesWorkflow,
  createProductsWorkflow,
  deleteProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("GET /admin/categories/product-counts (issue 1160)", () => {
      it("counts own and total per category, once per product; drafts count, deleted do not; needs catalogue.view", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        const owner = (await staffUser(container, "owner")).headers;
        const writer = (await staffUser(container, "writer")).headers;
        const noRole = (await staffUser(container)).headers;

        const category = async (name: string, parent?: string) =>
          (
            await createProductCategoriesWorkflow(container).run({
              input: {
                product_categories: [
                  {
                    name,
                    handle: name.toLowerCase(),
                    is_active: true,
                    parent_category_id: parent,
                  } as never,
                ],
              },
            })
          ).result[0]!.id;
        const cctv = await category("CCTV");
        const ip = await category("IP", cctv);
        const dome = await category("Dome", cctv);
        const dvr = await category("DVR");
        const empty = await category("Empty");

        const product = (
          title: string,
          category_ids: string[],
          status = ProductStatus.PUBLISHED,
        ) => ({
          title,
          handle: title.toLowerCase(),
          status,
          category_ids,
          options: [{ title: "Default", values: ["Default"] }],
          sales_channels: [{ id: seeded.salesChannelId }],
          variants: [
            {
              title: "Default",
              sku: `SKU-${title}`,
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount: 3000 }],
            },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("a", [cctv]),
              product("b", [ip]),
              product("both", [ip, dome]), // two sub-categories: counts once in CCTV
              product("draft", [dome], ProductStatus.DRAFT),
              product("gone", [dvr]),
              product("loose", []),
            ],
          },
        });
        await deleteProductsWorkflow(container).run({
          input: { ids: [result.find((p) => p.title === "gone")!.id] },
        });

        const res = await api.get("/admin/categories/product-counts", { headers: owner, ...ok });
        expect(res.status).toBe(200);
        expect(res.data.counts).toEqual({
          [cctv]: { own: 1, total: 4 },
          [ip]: { own: 2, total: 2 },
          [dome]: { own: 2, total: 2 },
          [dvr]: { own: 0, total: 0 },
          [empty]: { own: 0, total: 0 },
        });

        // Writer has catalogue.view; a user with no role has no rights.
        expect(
          (await api.get("/admin/categories/product-counts", { headers: writer, ...ok })).status,
        ).toBe(200);
        expect(
          (await api.get("/admin/categories/product-counts", { headers: noRole, ...ok })).status,
        ).toBe(403);
        expect((await api.get("/admin/categories/product-counts", ok)).status).toBe(401);
      });
    });
  },
});
