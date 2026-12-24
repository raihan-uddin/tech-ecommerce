import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { confirmEmail } from "../helpers/email-confirmation";
import { configureEmail, mockBrevo } from "../helpers/email";
import { staffUser } from "../helpers/staff";
import { seedStore } from "../../src/lib/seed-store";
import { WISHLIST_MAX } from "../../src/lib/wishlist";
import { WISHLIST_MODULE } from "../../src/modules/wishlist";
import type WishlistModuleService from "../../src/modules/wishlist/service";
import { loadAllClients } from "../helpers/clients";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const PATH = "/store/customers/me/wishlist";

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("wishlist (issue 196)", () => {
      let store: Record<string, string>;
      let productId: string;
      let variantId: string;
      let secondVariantId: string;
      let draftVariantId: string;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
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
        productId = result[0]!.id;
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

      afterEach(() => jest.restoreAllMocks());

      it("price-drop switch: a price alert below today's price, to the account's email; off cancels it", async () => {
        const container = getContainer();
        const brevo = mockBrevo();
        await configureEmail(container);
        process.env.STOREFRONT_URL ??= "https://shop.example.test";
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        const owner = await signUp("01711000024");
        const stranger = await signUp("01711000025");
        // The owner's address is confirmed (issue 1588); the registrations' links are not counted.
        await confirmEmail(container, "01711000024@example.test");
        for (let i = 0; i < 100 && brevo.sent.length < 2; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        brevo.sent.length = 0;
        const SWITCH = `${PATH}/${variantId}/price-alert`;

        // Only for an item on the customer's own list; signed in only.
        expect((await api.post(SWITCH, {}, owner)).status).toBe(404);
        expect((await api.post(SWITCH, {}, { headers: store, ...ok })).status).toBe(401);
        await api.post(PATH, { variant_ids: [variantId] }, owner);
        expect((await api.post(SWITCH, {}, stranger)).status).toBe(404);

        const on = await api.post(SWITCH, { locale: "bn" }, owner);
        expect(on.status).toBe(200);
        expect(on.data.items[0].price_alert).toEqual({ target_amount: 2849 });
        const [row] = await demand.listPriceAlerts({ variant_id: variantId });
        expect(row).toMatchObject({
          email: "01711000024@example.test",
          target_amount: 2849,
          locale: "bn",
          status: "active",
        });
        // Asking again keeps one alert.
        await api.post(SWITCH, {}, owner);
        expect(
          await demand.listPriceAlerts({ variant_id: variantId, status: "active" }),
        ).toHaveLength(1);

        // The same price is not a drop; one taka less is.
        const staff = await staffUser(container, "owner");
        const setPrice = (amount: number) =>
          api.post(
            `/admin/products/${productId}/variants/${variantId}`,
            { prices: [{ currency_code: "bdt", amount }] },
            { headers: staff.headers, ...ok },
          );
        await setPrice(2850);
        await new Promise((r) => setTimeout(r, 500));
        expect(brevo.sent).toHaveLength(0);
        await setPrice(2849);
        for (let i = 0; i < 100 && !brevo.sent.length; i++)
          await new Promise((r) => setTimeout(r, 100));
        expect(brevo.sent.map((m) => m.to)).toEqual(["01711000024@example.test"]);

        // Off: the waiting alert is cancelled, and the item shows no switch on.
        await api.post(SWITCH, {}, owner);
        const off = await api.delete(SWITCH, owner);
        expect(off.status).toBe(200);
        expect(off.data.items[0].price_alert).toBeNull();
        expect(
          await demand.listPriceAlerts({ variant_id: variantId, status: "active" }),
        ).toHaveLength(0);
      });

      it("theme switch off (issue 1427): every route answers 404, the items are kept; on again they are back", async () => {
        const owner = await signUp("01711000031");
        expect((await api.post(PATH, { variant_ids: [variantId] }, owner)).status).toBe(200);
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        // The published theme's switch; `undefined`: a theme saved before the switch existed.
        const setWishlist = async (on: boolean | undefined) => {
          const value = { flags: on === undefined ? {} : { wishlist: on } };
          // Replaced, not updated: an update merges JSON, so a dropped key would stay.
          const [row] = await settings.listShopSettings({ key: "theme" });
          if (row) await settings.deleteShopSettings(row.id);
          await settings.createShopSettings({ key: "theme", value });
        };

        await setWishlist(false);
        expect((await api.get(PATH, owner)).status).toBe(404);
        expect((await api.post(PATH, { variant_ids: [secondVariantId] }, owner)).status).toBe(404);
        expect((await api.delete(`${PATH}/${variantId}`, owner)).status).toBe(404);
        expect((await api.post(`${PATH}/${variantId}/price-alert`, {}, owner)).status).toBe(404);
        expect((await api.delete(`${PATH}/${variantId}/price-alert`, owner)).status).toBe(404);
        const wishlist = getContainer().resolve<WishlistModuleService>(WISHLIST_MODULE);
        expect(await wishlist.listWishlistItems({ variant_id: variantId })).toHaveLength(1);

        // A theme saved before the switch existed has no value: the wishlist is on.
        await setWishlist(undefined);
        const back = await api.get(PATH, owner);
        expect(back.status).toBe(200);
        expect(back.data.items.map((i: { variant_id: string }) => i.variant_id)).toEqual([
          variantId,
        ]);
      });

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
            price_alert: null,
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

      it(`holds up to ${WISHLIST_MAX} items: a merge fills the room left, a heart on a full list is refused`, async () => {
        const owner = await signUp("01711000023");
        const me = (await api.get("/store/customers/me", owner)).data.customer.id as string;
        const wishlist = getContainer().resolve<WishlistModuleService>(WISHLIST_MODULE);
        // Saved items whose products are gone: they count towards the limit but are not listed.
        await wishlist.createWishlistItems(
          Array.from({ length: WISHLIST_MAX - 1 }, (_, i) => ({
            customer_id: me,
            variant_id: `variant_${i}`,
            product_id: `prod_${i}`,
          })),
        );
        // One place left: a guest list of two saves the first (newest), and answers 200.
        const merged = await api.post(PATH, { variant_ids: [secondVariantId, variantId] }, owner);
        expect(merged.status).toBe(200);
        expect(merged.data.items.map((i: { variant_id: string }) => i.variant_id)).toEqual([
          secondVariantId,
        ]);
        expect(await wishlist.listWishlistItems({ customer_id: me })).toHaveLength(WISHLIST_MAX);

        // Full: a new one is refused with the "full" message; an already saved one is fine.
        const full = await api.post(PATH, { variant_ids: [variantId] }, owner);
        expect(full.status).toBe(400);
        expect(full.data.message).toMatch(/wishlist holds up to/i);
        expect((await api.post(PATH, { variant_ids: [secondVariantId] }, owner)).status).toBe(200);
      });
    });
  },
});
