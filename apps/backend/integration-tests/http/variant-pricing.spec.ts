import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("POST /admin/variants/:id/pricing: card price and call for price (#301)", () => {
      let variantId: string;

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "NVR 8ch",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 9000 }],
                  },
                ],
              },
            ],
          },
        });
        variantId = result[0]!.variants[0]!.id;
        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantCosts({ variant_id: variantId, cost_amount: 7000, source: "manual" });
      });

      const path = () => `/admin/variants/${variantId}/pricing`;
      const post = (body: object, h: object) => api.post(path(), body, { headers: h, ...ok });

      it("sets the card price; call for price removes the cash price; audited", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager"); // prices.edit + cost.view
        const res = await post({ card_amount: 9500, call_for_price: false }, manager.headers);
        expect(res.status).toBe(200);
        expect(res.data.pricing).toMatchObject({
          variant_id: variantId,
          amount: 9000,
          card_amount: 9500,
          call_for_price: false,
          cost_amount: 7000, // manager has cost.view
          min_margin_pct: 0, // the shop's guard (#753), default until the shop sets one
        });
        expect(res.data.pricing.price_updated_at).toBeTruthy();

        const cfp = await post({ card_amount: null, call_for_price: true }, manager.headers);
        expect(cfp.data.pricing).toMatchObject({
          amount: null,
          card_amount: null,
          call_for_price: true,
        });

        // Switching it off again does not invent a cash price.
        const off = await post({ card_amount: null, call_for_price: false }, manager.headers);
        expect(off.data.pricing).toMatchObject({ amount: null, call_for_price: false });

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries(
          { entity_id: variantId, action: "price.update" },
          { order: { created_at: "ASC" } },
        );
        expect(entries).toHaveLength(3); // ours only, not also the generic core-write entry
        expect(entries[1]).toMatchObject({
          actor_user_id: manager.user.id,
          before: { amount: 9000, card_amount: 9500, call_for_price: false },
          after: { amount: null, card_amount: null, call_for_price: true },
        });
      });

      it("no cost for roles without cost.view; prices.edit required; validation", async () => {
        const container = getContainer();
        // Every role with prices.edit also has cost.view; the answer is GET's, so a role
        // without cost.view never sees cost here either.
        const orders = await staffUser(container, "order_manager"); // prices.view only
        expect((await post({ card_amount: 1, call_for_price: false }, orders.headers)).status).toBe(
          403,
        );
        const read = await api.get(path(), { headers: orders.headers, ...ok });
        expect(read.status).toBe(200);
        expect(read.data.pricing).not.toHaveProperty("cost_amount");
        expect(read.data.pricing).not.toHaveProperty("margin_pct");
        expect(read.data.pricing).not.toHaveProperty("min_margin_pct"); // no guard without cost (#753)

        const owner = await staffUser(container, "owner");
        for (const body of [
          {},
          { card_amount: 10 },
          { card_amount: -1, call_for_price: false },
          { card_amount: 1.5, call_for_price: false },
          { card_amount: 1, call_for_price: "yes" },
          { card_amount: 1, call_for_price: false, amount: 5 },
        ]) {
          expect((await post(body, owner.headers)).status).toBe(400);
        }
        expect(
          (
            await api.post(
              "/admin/variants/variant_missing/pricing",
              { card_amount: null, call_for_price: false },
              { headers: owner.headers, ...ok },
            )
          ).status,
        ).toBe(404);
      });

      it("card price must sit between the cash price and 1.5 × cash", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const at = async (card_amount: number | null, call_for_price = false) =>
          post({ card_amount, call_for_price }, owner.headers);
        expect((await at(9000)).status).toBe(200); // = cash
        expect((await at(13500)).status).toBe(200); // = 1.5 × cash
        const low = await at(8999);
        expect(low.status).toBe(400);
        expect(low.data.message).toMatch(/between the cash price \(9000\) and 1\.5/);
        expect((await at(13501)).status).toBe(400);
        expect((await at(90000)).status).toBe(400); // typo guard
        // Call for price has no cash price, so no card price either.
        const cfp = await at(9500, true);
        expect(cfp.status).toBe(400);
        expect(cfp.data.message).toMatch(/needs a cash price/);
        expect((await at(null, true)).status).toBe(200);
        expect((await at(9500)).status).toBe(400); // the cash price is gone now
        // A rejected change leaves the stored values alone.
        const read = await api.get(path(), { headers: owner.headers, ...ok });
        expect(read.data.pricing).toMatchObject({
          amount: null,
          card_amount: null,
          call_for_price: true,
        });
      });
    });
  },
});
