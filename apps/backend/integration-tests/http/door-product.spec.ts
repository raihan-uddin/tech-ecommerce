import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import {
  createProductCategoriesWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { DOOR_ATTRIBUTES } from "../../src/lib/builder/attribute-rules";
import { CATALOGUE_ATTRIBUTES } from "../../src/lib/catalogue-attributes";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Issue 2400: `door_product` on GET /admin/products/:id/attributes. The client loader returns the
// first client with its door categories set to `door-test`, so the test does not depend on a
// client's own list. Nothing in the app code knows about tests.
jest.mock("../../src/lib/client", () => {
  const actual = jest.requireActual("../../src/lib/client");
  const [first] = jest.requireActual("../helpers/clients").loadAllClients();
  return {
    ...actual,
    loadClient: async (id?: string) => {
      const c = await actual.loadClient(id || first.id);
      return { ...c, builder: { ...c.builder, doorCategories: ["door-test"] } };
    },
  };
});

const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("door products (issue 2400)", () => {
      it("a product in a door category or below it, or with a door value, is one; others not", async () => {
        const container = getContainer();
        await seedRoles(container);
        const owner = await staffUser(container, "owner");
        const service = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const created = (await service.createAttributes(
          CATALOGUE_ATTRIBUTES.filter((a) =>
            (DOOR_ATTRIBUTES as readonly string[]).includes(a.key),
          ) as never,
        )) as unknown as { id: string; key: string }[];
        const doorPart = created.find((a) => a.key === "door_part")!.id;

        const category = async (name: string, handle: string, parent?: string) =>
          (
            await createProductCategoriesWorkflow(container).run({
              input: {
                product_categories: [
                  { name, handle, is_active: true, parent_category_id: parent ?? null },
                ],
              },
            })
          ).result[0]!.id;
        const door = await category("Door test", "door-test");
        const below = await category("Door test locks", "door-test-locks", door);
        const other = await category("Cameras", "cameras-test");

        const product = async (title: string, categoryIds: string[]) =>
          (
            await createProductsWorkflow(container).run({
              input: {
                products: [
                  {
                    title,
                    status: ProductStatus.PUBLISHED,
                    category_ids: categoryIds,
                    options: [{ title: "Default", values: ["Default"] }],
                    variants: [
                      {
                        title: "Default",
                        options: { Default: "Default" },
                        manage_inventory: false,
                        prices: [{ currency_code: "bdt", amount: 3000 }],
                      },
                    ],
                  },
                ],
              },
            })
          ).result[0]!.id;
        const read = async (id: string) =>
          (await api.get(`/admin/products/${id}/attributes`, { headers: owner.headers, ...ok }))
            .data as { door_product: boolean; door_attributes: unknown[] };

        const inDoor = await product("Door lock", [door]);
        const inBelow = await product("Magnetic lock", [below]);
        const camera = await product("Bullet camera", [other]);
        const none = await product("No category", []);

        expect((await read(inDoor)).door_product).toBe(true);
        expect((await read(inBelow)).door_product).toBe(true);
        const cam = await read(camera);
        expect(cam.door_product).toBe(false);
        // The old admin still offers the door fields on any product (a bracket elsewhere).
        expect(cam.door_attributes).toHaveLength(DOOR_ATTRIBUTES.length);
        expect((await read(none)).door_product).toBe(false);

        // A door value makes it one anywhere.
        const set = await api.post(
          `/admin/products/${camera}/attributes`,
          { values: [{ attribute_id: doorPart, value: "bracket" }] },
          { headers: owner.headers, ...ok },
        );
        expect(set.status).toBe(200);
        expect(set.data.door_product).toBe(true);
      });
    });
  },
});
