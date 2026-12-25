import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { CreatePromotionDTO } from "@medusajs/framework/types";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const clients = loadAllClients();
const ok = { validateStatus: () => true, timeout: 30_000 };
const DAY = 86_400_000;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    // An order can't be saved with two discounts on one delivery (issue 2073).
    describe.each(clients.map((c) => [c.id, c] as const))(
      "one promotion on delivery at a time: %s",
      (_id, client) => {
        let store: { "x-publishable-api-key": string };
        let seeded: Awaited<ReturnType<typeof seedStore>>;
        let owner: Awaited<ReturnType<typeof staffUser>>;
        let variantId: string;
        let deliveryId: string;

        beforeEach(async () => {
          const container = getContainer();
          resetRateLimits();
          seeded = await seedStore(container, client);
          store = { "x-publishable-api-key": seeded.publishableKey };
          await seedRoles(container);
          await seedSettings(container, client);
          owner = await staffUser(container, "owner");
          const { result } = await createProductsWorkflow(container).run({
            input: {
              products: [
                {
                  title: "Camera",
                  status: ProductStatus.PUBLISHED,
                  options: [{ title: "Default", values: ["Default"] }],
                  sales_channels: [{ id: seeded.salesChannelId }],
                  variants: [
                    {
                      title: "Default",
                      options: { Default: "Default" },
                      manage_inventory: false,
                      prices: [{ currency_code: "bdt", amount: 5000 }],
                    },
                  ],
                },
              ],
            },
          });
          variantId = result[0]!.variants[0]!.id;
          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          deliveryId = options.find((o) => o.type.code === DELIVERY_DHAKA)!.id;
        });

        const post = async (path: string, body: object = {}) => {
          const res = await api.post(path, body, { headers: owner.headers, ...ok });
          return { status: res.status, message: res.data.message as string, data: res.data };
        };
        const promotion = (code: string, value: number, over: object = {}) => ({
          code,
          type: "standard",
          status: "active",
          is_automatic: true,
          application_method: {
            type: "percentage",
            target_type: "shipping_methods",
            allocation: "each",
            max_quantity: 1,
            value,
            currency_code: "bdt",
          },
          ...over,
        });
        const create = (code: string, value: number, over: object = {}) =>
          post("/admin/promotions", promotion(code, value, over));
        const saved = async (...args: Parameters<typeof create>) => {
          const res = await create(...args);
          expect([args[0], res.status, res.message]).toEqual([args[0], 200, undefined]);
          return res.data.promotion.id as string;
        };
        const campaign = (from: number, to: number) => ({
          campaign: {
            name: `Campaign ${Math.random()}`,
            campaign_identifier: `c-${Math.random()}`,
            starts_at: new Date(Date.now() + from * DAY).toISOString(),
            ends_at: new Date(Date.now() + to * DAY).toISOString(),
          },
        });
        const read = (id: string) =>
          getContainer()
            .resolve(Modules.PROMOTION)
            .retrievePromotion(id, {
              relations: ["campaign"],
            });
        /** Past the admin's check, as a pair from before it. */
        const before = (code: string, value: number, over: object = {}) =>
          getContainer()
            .resolve(Modules.PROMOTION)
            .createPromotions(promotion(code, value, over) as CreatePromotionDTO);

        const buy = async () => {
          const {
            data: { cart },
          } = await api.post(
            "/store/carts",
            {
              region_id: seeded.regionId,
              email: "shopper@example.test",
              shipping_address: {
                first_name: "Test",
                last_name: "Shopper",
                address_1: "Road 1",
                city: "Dhaka",
                country_code: "bd",
                phone: "01700000000",
              },
              items: [{ variant_id: variantId, quantity: 1 }],
            },
            { headers: store },
          );
          await api.post(
            `/store/carts/${cart.id}/shipping-methods`,
            { option_id: deliveryId },
            { headers: store },
          );
          const {
            data: { payment_collection },
          } = await api.post(
            "/store/payment-collections",
            { cart_id: cart.id },
            { headers: store },
          );
          await api.post(
            `/store/payment-collections/${payment_collection.id}/payment-sessions`,
            { provider_id: COD_PROVIDER },
            { headers: store },
          );
          const shown = (await api.get(`/store/carts/${cart.id}`, { headers: store })).data.cart;
          const res = await api.post(
            `/store/carts/${cart.id}/complete`,
            {},
            { headers: store, ...ok },
          );
          return { status: res.status, shown: shown.total, paid: res.data.order?.total };
        };

        it("the second is refused with its name and dates, and the customer can order", async () => {
          const first = await saved("THIRD33", 33);
          const refused = await create("HALF50", 50);
          expect([refused.status, refused.message]).toEqual([
            400,
            "THIRD33 (no end date) also reduces the delivery charge. If both are active at the same time, customers can't order. Set THIRD33 to Inactive, or choose dates that don't overlap.",
          ]);
          const { data } = await api.get("/admin/promotions?code=HALF50", {
            headers: owner.headers,
          });
          expect(data.promotions).toEqual([]);
          const order = await buy();
          expect(order).toMatchObject({ status: 200, paid: order.shown });

          // Why: a pair from before the check stops every order.
          const half = await before("HALF50", 50);
          expect((await buy()).status).toBe(400);
          // Stopping either one is always possible, and helps.
          expect((await post(`/admin/promotions/${half.id}`, { status: "inactive" })).status).toBe(
            200,
          );
          expect((await buy()).status).toBe(200);

          // Started again, or made automatic, while the other runs.
          expect((await post(`/admin/promotions/${half.id}`, { status: "active" })).status).toBe(
            400,
          );
          expect((await read(half.id)).status).toBe("inactive");
          expect((await post(`/admin/promotions/${first}`, { status: "inactive" })).status).toBe(
            200,
          );
          expect((await post(`/admin/promotions/${half.id}`, { status: "active" })).status).toBe(
            200,
          );
        });

        it("100% next to another percentage works, and so do discounts on the goods", async () => {
          await saved("FREE100", 100);
          await saved("HALF50", 50);
          const goods = promotion("GOODS", 10).application_method;
          await saved("GOODS", 10, {
            application_method: {
              ...goods,
              target_type: "order",
              allocation: "across",
              max_quantity: undefined,
            },
          });
          expect(await buy()).toEqual({ status: 200, shown: 4500, paid: 4500 });
        });

        it("dates: apart is fine; a change that makes them overlap is undone", async () => {
          const now = await saved("NOW", 30, campaign(-1, 5));
          const later = await saved("LATER", 40, campaign(5, 9));
          await saved("DRAFT", 40, { status: "draft" });
          const { campaign_id } = await read(later);
          const moved = await post(`/admin/campaigns/${campaign_id}`, {
            starts_at: new Date(Date.now() + 4 * DAY).toISOString(),
          });
          expect([moved.status, moved.message]).toEqual([
            400,
            expect.stringMatching(
              /^NOW \(\d+ \w{3} \d{4}, \d\d:\d\d to \d+ \w{3} \d{4}, \d\d:\d\d\) /,
            ),
          ]);
          const start = (await read(later)).campaign!.starts_at!;
          expect(new Date(start).getTime()).toBeGreaterThan(Date.now() + 4.9 * DAY);

          // Out of its campaign it has no dates any more: refused, and still in it afterwards.
          const path = `/admin/campaigns/${campaign_id}/promotions`;
          expect((await post(path, { remove: [later] })).status).toBe(400);
          expect((await read(later)).campaign_id).toBe(campaign_id);
          await post(`/admin/promotions/${now}`, { status: "inactive" });
          const out = await post(path, { remove: [later] });
          expect([out.status, out.data.campaign.id]).toEqual([200, campaign_id]);
          expect((await read(later)).campaign_id).toBeNull();
        });

        it("deleting a campaign that keeps two apart is undone", async () => {
          const now = await saved("NOW", 30, campaign(-1, 2));
          const later = await saved("LATER", 40, campaign(3, 9));
          const { campaign_id } = await read(later);
          const remove = async () =>
            (await api.delete(`/admin/campaigns/${campaign_id}`, { headers: owner.headers, ...ok }))
              .status;
          expect(await remove()).toBe(400);
          const kept = await read(later);
          expect([kept.campaign_id, !!kept.campaign?.starts_at]).toEqual([campaign_id, true]);
          expect((await buy()).status).toBe(200);
          await post(`/admin/promotions/${now}`, { status: "inactive" });
          expect(await remove()).toBe(200);
          expect((await buy()).status).toBe(200);
        });

        it("a refused new one leaves no campaign: the same form with other dates works", async () => {
          await saved("NOW", 30, campaign(-1, 5));
          const form = campaign(4, 9);
          expect((await create("LATER", 40, form)).status).toBe(400);
          form.campaign.starts_at = new Date(Date.now() + 6 * DAY).toISOString();
          const { campaign_id } = await read(await saved("LATER", 40, form));

          // The dates of an existing campaign count too.
          await saved("THIRD", 40, { campaign_id, status: "draft" });
          expect((await create("FOURTH", 40, { campaign_id })).message).toMatch(/^LATER \(/);
        });

        it("two staff at the same moment: never both", async () => {
          const ids = [
            await saved("ONE", 30, { status: "draft" }),
            await saved("TWO", 40, { status: "draft" }),
          ];
          await Promise.all(ids.map((id) => post(`/admin/promotions/${id}`, { status: "active" })));
          const active = (await Promise.all(ids.map(read))).filter((p) => p.status === "active");
          expect(active.length).toBeLessThan(2);
        });

        it("a code: refused next to an automatic one, and a staff order takes one", async () => {
          for (const [code, value] of [
            ["CODE20", 20],
            ["CODE30", 30],
          ] as const) {
            await before(code, value, { is_automatic: false });
          }
          expect((await create("AUTO", 50)).message).toMatch(
            /^CODE\d0 \(no end date\) .* the coupon does not work\. /,
          );

          const draft = async () => {
            const { data } = await post("/admin/draft-orders", {
              region_id: seeded.regionId,
              sales_channel_id: seeded.salesChannelId,
              email: "s@example.test",
            });
            const edit = `/admin/draft-orders/${data.draft_order.id}/edit`;
            await post(edit);
            await post(`${edit}/items`, { items: [{ variant_id: variantId, quantity: 1 }] });
            await post(`${edit}/shipping-methods`, { shipping_option_id: deliveryId });
            return edit;
          };
          const edit = await draft();
          const add = (promo_codes: string[]) => post(`${edit}/promotions`, { promo_codes });
          expect((await add(["CODE20", "CODE30"])).message).toMatch(/Remove one of the two\.$/);
          expect((await add(["CODE20"])).status).toBe(200);
          expect((await add(["CODE30"])).message).toBe(
            "CODE20 also reduces the delivery charge, but an order can have only one delivery discount. Remove one of the two.",
          );
          expect((await post(`${edit}/confirm`)).status).toBe(200);

          await before("AUTO", 50);
          const other = await draft();
          expect((await post(`${other}/promotions`, { promo_codes: ["CODE20"] })).message).toMatch(
            /^AUTO already reduces the delivery charge of this order, /,
          );
        });
      },
    );
  },
});
