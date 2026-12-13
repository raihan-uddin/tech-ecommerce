import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { WISHLIST_MAX } from "../../src/lib/wishlist";
import { WISHLIST_MODULE } from "../../src/modules/wishlist";
import type WishlistModuleService from "../../src/modules/wishlist/service";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const PATH = "/store/customers/me/wishlist";

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("wishlist (issue 196)", () => {
      let store: Record<string, string>;
      let variantId: string;
      let secondVariantId: string;
      let draftVariantId: string;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        const product = (title: string, status: ProductStatus) => ({
          title,
          status,
          sales_channels: [{ id: seeded.salesChannelId }],
          options: [{ title: "Default", values: ["Default"] }],
          variants: [
            {
              title: "Default",
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount: 2850 }],
            },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("Dome camera 2MP", ProductStatus.PUBLISHED),
              product("NVR 8 channel", ProductStatus.PUBLISHED),
              product("Draft camera", ProductStatus.DRAFT),
            ],
          },
        });
        variantId = result[0]!.variants[0]!.id;
        secondVariantId = result[1]!.variants[0]!.id;
        draftVariantId = result[2]!.variants[0]!.id;
      });

      const signInWord = ["wish", "list", "196"].join("-");
      async function signUp(phone: string) {
        const { data } = await api.post("/auth/customer/phonepass/register", {
          phone,
          password: signInWord,
        });
        await api.post(
          "/store/customers",
          { email: `${phone}@example.test` },
          { headers: { ...store, authorization: `Bearer ${data.token as string}` } },
        );
        const login = await api.post("/auth/customer/phonepass", {
          identifier: phone,
          password: signInWord,
        });
        return {
          headers: { ...store, authorization: `Bearer ${login.data.token as string}` },
          ...ok,
        };
      }

      it("guests are refused: 401 for list, add and remove", async () => {
        const guest = { headers: store, ...ok };
        expect((await api.get(PATH, guest)).status).toBe(401);
        expect((await api.post(PATH, { variant_ids: [variantId] }, guest)).status).toBe(401);
        expect((await api.delete(`${PATH}/${variantId}`, guest)).status).toBe(401);
      });

      it("a customer saves, lists and removes only their own items; merging dedupes", async () => {
        const owner = await signUp("01711000021");
        const stranger = await signUp("01711000022");

        const first = await api.post(PATH, { variant_ids: [variantId] }, owner);
        expect(first.status).toBe(200);
        expect(first.data.items).toEqual([
          {
            id: expect.any(String),
            variant_id: variantId,
            product_id: expect.any(String),
            added_amount: 2850,
            created_at: expect.any(String),
            product: { title: "Dome camera 2MP", handle: expect.any(String), thumbnail: null },
          },
        ]);

        // A guest list merged at sign-in: the saved one again, a new one, a draft and an
        // unknown id. Only the new published one is added.
        const merged = await api.post(
          PATH,
          { variant_ids: [variantId, secondVariantId, draftVariantId, "variant_missing"] },
          owner,
        );
        expect(merged.status).toBe(200);
        expect(merged.data.items.map((i: { variant_id: string }) => i.variant_id).sort()).toEqual(
          [variantId, secondVariantId].sort(),
        );

        // Nothing saveable at all: 404.
        expect((await api.post(PATH, { variant_ids: [draftVariantId] }, owner)).status).toBe(404);
        expect((await api.post(PATH, { variant_ids: [] }, owner)).status).toBe(400);

        // The other customer sees nothing, and cannot remove the owner's item.
        expect((await api.get(PATH, stranger)).data.items).toEqual([]);
        expect((await api.delete(`${PATH}/${variantId}`, stranger)).status).toBe(200);
        expect((await api.get(PATH, owner)).data.items).toHaveLength(2);

        const removed = await api.delete(`${PATH}/${variantId}`, owner);
        expect(removed.status).toBe(200);
        expect(removed.data.items.map((i: { variant_id: string }) => i.variant_id)).toEqual([
          secondVariantId,
        ]);
        // Removing again is not an error.
        expect((await api.delete(`${PATH}/${variantId}`, owner)).status).toBe(200);
      });

      it(`holds up to ${WISHLIST_MAX} items`, async () => {
        const owner = await signUp("01711000023");
        const me = (await api.get("/store/customers/me", owner)).data.customer.id as string;
        await getContainer()
          .resolve<WishlistModuleService>(WISHLIST_MODULE)
          .createWishlistItems(
            Array.from({ length: WISHLIST_MAX }, (_, i) => ({
              customer_id: me,
              variant_id: `variant_${i}`,
              product_id: `prod_${i}`,
            })),
          );
        const full = await api.post(PATH, { variant_ids: [variantId] }, owner);
        expect(full.status).toBe(400);
      });
    });
  },
});
