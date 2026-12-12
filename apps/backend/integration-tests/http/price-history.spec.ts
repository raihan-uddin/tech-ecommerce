import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createPriceListsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { refreshProducts } from "../../src/lib/flash-deal-refresh";
import { HISTORY_DAYS, recordPricePoints } from "../../src/lib/price-history";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const DAY = 86_400_000;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("price history (issue 905)", () => {
      let headers: Record<string, string>;
      let productId: string;
      let draftId: string;
      let variantId: string;

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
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
              product("Draft camera", ProductStatus.DRAFT),
            ],
          },
        });
        productId = result[0]!.id;
        variantId = result[0]!.variants[0]!.id;
        draftId = result[1]!.id;
      });

      const points = () =>
        getContainer()
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .listVariantPricePoints({ variant_id: variantId }, { order: { recorded_at: "ASC" } });
      const amounts = async () => (await points()).map((p) => p.amount);
      /** The subscriber runs after the response: wait until the history reads `expected`. */
      async function waitForAmounts(expected: number[]) {
        for (let i = 0; i < 100; i++) {
          if (JSON.stringify(await amounts()) === JSON.stringify(expected)) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(await amounts()).toEqual(expected);
      }
      const history = (id = productId) =>
        api.get(`/store/products/${id}/price-history`, { headers, ...ok });

      it("records a point when the price changes, and only then", async () => {
        const container = getContainer();
        await waitForAmounts([2850]); // product.created

        // The same price again writes nothing.
        expect(await recordPricePoints(container, [productId])).toBe(0);

        // A staff price edit (Medusa's own variant update).
        const owner = await staffUser(container, "owner");
        const edit = await api.post(
          `/admin/products/${productId}/variants/${variantId}`,
          { prices: [{ currency_code: "bdt", amount: 2700 }] },
          { headers: owner.headers, ...ok },
        );
        expect(edit.status).toBe(200);
        await waitForAmounts([2850, 2700]);

        // A sale price list (a flash deal is one): the calculated price drops.
        const { result } = await createPriceListsWorkflow(container).run({
          input: {
            price_lists_data: [
              {
                title: "Deal",
                description: "Deal",
                type: "sale",
                status: "active",
                prices: [{ variant_id: variantId, currency_code: "bdt", amount: 2500 }],
              } as never,
            ],
          },
        });
        await waitForAmounts([2850, 2700, 2500]);

        // The deal is switched off with no event for its prices (as at a deal's end by the
        // clock): the refresh the flash-deal job runs records the price that applies again.
        const pricing = container.resolve("pricing") as {
          updatePriceLists(data: object[]): Promise<unknown>;
        };
        await pricing.updatePriceLists([{ id: result[0]!.id, status: "draft" }]);
        await refreshProducts(container, [productId]);
        expect(await amounts()).toEqual([2850, 2700, 2500, 2700]);

        const res = await history();
        expect(res.status).toBe(200);
        expect(res.data.price_history).toHaveLength(1);
        expect(res.data.price_history[0].variant_id).toBe(variantId);
        expect(res.data.price_history[0].points.map((p: { amount: number }) => p.amount)).toEqual([
          2850, 2700, 2500, 2700,
        ]);
        expect(Date.parse(res.data.price_history[0].points[0].at)).not.toBeNaN();
      });

      it("serves the last 180 days and the price the window opens with; no history for a draft", async () => {
        const container = getContainer();
        await waitForAmounts([2850]);
        const service = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        const [first] = await points();
        await service.deleteVariantPricePoints(first!.id);
        const ago = (days: number) => new Date(Date.now() - days * DAY);
        await service.createVariantPricePoints([
          { variant_id: variantId, amount: 3200, recorded_at: ago(HISTORY_DAYS + 200) },
          { variant_id: variantId, amount: 3000, recorded_at: ago(HISTORY_DAYS + 20) },
          { variant_id: variantId, amount: 2900, recorded_at: ago(60) },
          { variant_id: variantId, amount: 2850, recorded_at: ago(5) },
        ]);
        const res = await history();
        expect(res.data.price_history[0].points.map((p: { amount: number }) => p.amount)).toEqual([
          3000, 2900, 2850,
        ]);

        // A draft product has points (written at creation) but they are never served.
        const draft = await history(draftId);
        expect(draft.status).toBe(200);
        expect(draft.data.price_history).toEqual([]);
        expect((await history("prod_missing")).data.price_history).toEqual([]);
        expect((await api.get(`/store/products/${productId}/price-history`, ok)).status).toBe(400);
      });

      it("a call-for-price variant gets no point", async () => {
        const container = getContainer();
        await waitForAmounts([2850]);
        const owner = await staffUser(container, "owner");
        await api.post(
          `/admin/variants/${variantId}/pricing`,
          { card_amount: null, call_for_price: true },
          { headers: owner.headers },
        );
        await new Promise((r) => setTimeout(r, 500));
        expect(await recordPricePoints(container, [productId])).toBe(0);
        expect(await amounts()).toEqual([2850]);
      });
    });
  },
});
