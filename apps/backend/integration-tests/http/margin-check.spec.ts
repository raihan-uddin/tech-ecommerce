import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createPriceListsWorkflow,
  createProductCategoriesWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 352: a promotion or price list that sells below cost plus the minimum margin (10% here).
// Camera: price 1,000, cost 800, so at least 889. Cable: price 500, no cost. Recorder: price
// 2,000, or 1,500 from 5 units, cost 1,300, so at least 1,445.
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe.each(loadAllClients().map((c) => [c.id, c] as const))(
      "margin check: %s",
      (_, client) => {
        let container: MedusaContainer;
        let owner: Record<string, string>;
        const variant: Record<string, string> = {};
        const product: Record<string, string> = {};
        let category: string;

        beforeEach(async () => {
          container = getContainer();
          await seedStore(container, client);
          await seedRoles(container);
          owner = (await staffUser(container, "owner")).headers;
          const { result: categories } = await createProductCategoriesWorkflow(container).run({
            input: { product_categories: [{ name: "Cameras", is_active: true }] },
          });
          category = categories[0]!.id;
          const make = (title: string, prices: object[], more: object = {}) => ({
            title,
            status: ProductStatus.PUBLISHED,
            options: [{ title: "Default", values: ["Default"] }],
            variants: [
              {
                title: "Default",
                options: { Default: "Default" },
                manage_inventory: false,
                prices: prices.map((p) => ({ currency_code: "bdt", ...p })),
              },
            ],
            ...more,
          });
          const { result } = await createProductsWorkflow(container).run({
            input: {
              products: [
                make("Camera", [{ amount: 1000 }], { category_ids: [category] }),
                make("Cable", [{ amount: 500 }]),
                make("Recorder", [{ amount: 2000 }, { amount: 1500, min_quantity: 5 }]),
                make("Hidden", [{ amount: 100 }], { status: ProductStatus.DRAFT }),
              ] as never,
            },
          });
          for (const p of result) {
            variant[p.title] = p.variants[0]!.id;
            product[p.title] = p.id;
          }
          await container
            .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
            .createVariantCosts(
              Object.entries({ Camera: 800, Recorder: 1300, Hidden: 900 }).map(([title, cost]) => ({
                variant_id: variant[title]!,
                cost_amount: cost,
                source: "manual" as const,
              })),
            );
          const saved = await post("settings/pricing", { value: { min_margin_pct: 10 } });
          expect(saved.status).toBe(200);
        });

        const post = (path: string, body: object, headers = owner) =>
          api.post(`/admin/${path}`, body, { headers, ...ok });
        const get = (path: string, headers = owner) =>
          api.get(`/admin/${path}`, { headers, ...ok });
        let n = 0;
        const promotion = (
          value: number,
          status = "draft",
          method: object = {},
          more: object = {},
        ) =>
          post("promotions", {
            code: `MARGIN${++n}`,
            type: "standard",
            status,
            is_automatic: false,
            application_method: {
              type: "percentage",
              target_type: "order",
              allocation: "across",
              currency_code: "bdt",
              value,
              ...method,
            },
            ...more,
          });
        const check = async (id: string) =>
          (await get(`promotions/${id}/margin-check`)).data.margin_check;
        const status = async (id: string) =>
          (await get(`promotions/${id}`)).data.promotion.status as string;
        const activations = async () =>
          (
            await container.resolve(ContainerRegistrationKeys.QUERY).graph({
              entity: "audit_entry",
              fields: ["action", "entity_id", "after"],
              filters: { action: "promotions.activate" },
            })
          ).data;

        it("warns: which products are below, by how much, and which have no cost", async () => {
          const { data, status: created } = await promotion(12);
          expect(created).toBe(200);
          const found = await check(data.promotion.id);
          expect(found).toMatchObject({
            unchecked: null,
            products_checked: 2,
            products_below: 2,
            products_already_below: 0,
            products_not_checked: 1,
            worst_cut: false,
          });
          // Recorder: 5 at 1,500 is below; one at 2,000 is not.
          expect(found.worst).toEqual([
            {
              product_id: product.Recorder,
              title: "Recorder",
              quantity: 5,
              price: 1320,
              lowest_price: 1445,
            },
            {
              product_id: product.Camera,
              title: "Camera",
              quantity: 1,
              price: 880,
              lowest_price: 889,
            },
          ]);
        });

        it("a small discount and one on delivery are not refused", async () => {
          const small = await promotion(3, "active");
          expect(small.status).toBe(200);
          expect(await check(small.data.promotion.id)).toMatchObject({ products_below: 0 });
          const delivery = await promotion(
            100,
            "active",
            { target_type: "shipping_methods" },
            { is_automatic: true },
          );
          expect(delivery.status).toBe(200);
          expect(await check(delivery.data.promotion.id)).toMatchObject({ unchecked: "delivery" });
        });

        it("blocks creating it switched on, and switching it on; both say what to do", async () => {
          const refused = await promotion(100, "active");
          expect(refused.status).toBe(409);
          expect(refused.data).toMatchObject({ code: "below_margin" });
          expect(refused.data.message).toContain("2 products below cost plus your minimum margin");
          expect((await get("promotions")).data.promotions).toHaveLength(0);

          const { id } = (await promotion(100)).data.promotion;
          expect((await post(`promotions/${id}`, { status: "active" })).status).toBe(409);
          expect(await status(id)).toBe("draft");
        });

        it("a running one: no worse discount, products or minimum order; other edits are free", async () => {
          const { id } = (await promotion(3, "active", { target_type: "items" })).data.promotion;
          const worse = { application_method: { value: 40 } };
          expect((await post(`promotions/${id}`, worse)).status).toBe(409);
          // As the message says: to Draft with the new value, in one save.
          expect((await post(`promotions/${id}`, { ...worse, status: "draft" })).status).toBe(200);
          expect((await post(`promotions/${id}/activate`, { reason: "Clearance" })).status).toBe(
            200,
          );
          expect(
            (await post(`promotions/${id}`, { metadata: { a: 1 }, status: "active" })).status,
          ).toBe(200);

          // A fixed 300 over at least 9,000 is little on any line; without the minimum it is not.
          const fixed = await promotion(
            300,
            "active",
            { type: "fixed" },
            { rules: [{ attribute: "original_item_total", operator: "gte", values: ["9000"] }] },
          );
          expect(fixed.status).toBe(200);
          const rule = (await get(`promotions/${fixed.data.promotion.id}?fields=*rules`)).data
            .promotion.rules[0];
          const path = `promotions/${fixed.data.promotion.id}/rules/batch`;
          expect((await post(path, { delete: [rule.id] })).status).toBe(409);
          const lower = {
            id: rule.id,
            attribute: "original_item_total",
            operator: "gte",
            values: ["1000"],
          };
          expect((await post(path, { update: [lower] })).status).toBe(409);

          // Only the cable, which has no cost: allowed. With the camera too: refused.
          const cable = await promotion(50, "active", {
            target_type: "items",
            target_rules: [
              { attribute: "items.product.id", operator: "in", values: [product.Cable] },
            ],
          });
          expect(cable.status).toBe(200);
          expect(await check(cable.data.promotion.id)).toMatchObject({
            products_checked: 0,
            products_below: 0,
            products_not_checked: 1,
          });
          const saved = (
            await get(
              `promotions/${cable.data.promotion.id}?fields=*application_method.target_rules`,
            )
          ).data.promotion.application_method.target_rules[0];
          const wider = {
            id: saved.id,
            attribute: "items.product.id",
            operator: "in",
            values: [product.Cable, product.Camera],
          };
          expect(
            (
              await post(`promotions/${cable.data.promotion.id}/target-rules/batch`, {
                update: [wider],
              })
            ).status,
          ).toBe(409);
        });

        it("only the products it covers: a category", async () => {
          const { data } = await promotion(50, "draft", {
            target_type: "items",
            target_rules: [
              { attribute: "items.product.categories.id", operator: "in", values: [category] },
            ],
          });
          const found = await check(data.promotion.id);
          expect(found).toMatchObject({ products_checked: 1, products_not_checked: 0 });
          expect(found.worst.map((l: { title: string }) => l.title)).toEqual(["Camera"]);
        });

        it.each(["0", "not set"])(
          "a minimum margin of %s: the cost is the limit",
          async (minimum) => {
            if (minimum === "0") {
              const res = await post("settings/pricing", { value: { min_margin_pct: 0 } });
              expect(res.status).toBe(200);
            } else {
              const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
              const [row] = await settings.listShopSettings({ key: "pricing" });
              await settings.deleteShopSettings(row!.id);
            }
            // Camera: 1000, cost 800. Cable has no cost price.
            const on = (title: string, percent: number, state = "active") =>
              promotion(percent, state, {
                target_type: "items",
                allocation: "across",
                target_rules: [
                  { attribute: "items.product.id", operator: "in", values: [product[title]!] },
                ],
              });
            expect((await on("Camera", 21)).data).toMatchObject({ code: "below_margin" });
            expect((await on("Camera", 20)).status).toBe(200);
            expect((await on("Cable", 99)).status).toBe(200);
            const { id } = (await on("Camera", 21, "draft")).data.promotion;
            expect((await post(`promotions/${id}`, { status: "active" })).status).toBe(409);
            const switched = await post(`promotions/${id}/activate`, { reason: "Clearance" });
            expect(switched.status).toBe(200);
          },
        );

        it("goes on with a reason, and the log has it without costs", async () => {
          const { id } = (await promotion(40)).data.promotion;
          for (const body of [{}, { reason: "  " }, { reason: "ok then", more: 1 }]) {
            expect((await post(`promotions/${id}/activate`, body)).status).toBe(400);
          }
          expect(await status(id)).toBe("draft");
          expect(await activations()).toHaveLength(0);

          expect((await post(`promotions/${id}/activate`, { reason: "Clearance" })).status).toBe(
            200,
          );
          expect(await status(id)).toBe("active");
          const [entry, ...others] = await activations();
          expect(others).toHaveLength(0);
          expect(entry).toMatchObject({
            entity_id: id,
            after: {
              status: "active",
              reason: "Clearance",
              margin: { products_below: 2, products_not_checked: 1 },
            },
          });
          expect((await post(`promotions/${id}/activate`, { reason: "Again" })).status).toBe(400);
          expect((await post("promotions/none/activate", { reason: "Clearance" })).status).toBe(
            404,
          );
        });

        it("never switches on a promotion that cannot work in the shop (issue 2051)", async () => {
          // Saved before the refusal on save existed: a delivery discount with a code.
          const [old] = await container.resolve(Modules.PROMOTION).createPromotions([
            {
              code: "OLDSHIP",
              type: "standard",
              status: "draft",
              is_automatic: false,
              application_method: {
                type: "percentage",
                target_type: "shipping_methods",
                allocation: "each",
                max_quantity: 1,
                value: 50,
                currency_code: "bdt",
              },
            },
          ]);
          const res = await post(`promotions/${old!.id}/activate`, { reason: "Clearance" });
          expect(res.status).toBe(400);
          expect(res.data.message).toMatch(/free delivery promotion with a code/);
          expect(await status(old!.id)).toBe("draft");
          expect(await activations()).toHaveLength(0);
        });

        it("a price list warns only, and also as a flash deal", async () => {
          const { result } = await createPriceListsWorkflow(container).run({
            input: {
              price_lists_data: [
                {
                  title: "Flash",
                  description: "Deal",
                  status: "active",
                  metadata: { flash_deal: true },
                  prices: [
                    { variant_id: variant.Camera!, amount: 850, currency_code: "bdt" },
                    { variant_id: variant.Cable!, amount: 100, currency_code: "bdt" },
                  ],
                },
              ] as never,
            },
          });
          const { data } = await get(`price-lists/${result[0]!.id}/margin-check`);
          expect(data.margin_check).toMatchObject({
            products_checked: 1,
            products_below: 1,
            products_not_checked: 1,
            worst: [{ title: "Camera", price: 850, lowest_price: 889 }],
          });
          expect((await get("price-lists/none/margin-check")).status).toBe(404);
          // The promotion is taken off the price that applies now: 5% off 850, not off 1,000.
          const { id } = (await promotion(7)).data.promotion;
          expect((await check(id)).worst).toContainEqual(
            expect.objectContaining({ title: "Camera", price: 790 }),
          );
        });

        it("products already below count apart, unless it takes them below cost", async () => {
          await container
            .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
            .createVariantCosts([
              { variant_id: variant.Cable!, cost_amount: 480, source: "manual" as const },
            ]);
          const small = await promotion(1, "active"); // Cable: 495 is below 534, but not below cost
          expect(small.status).toBe(200);
          expect(await check(small.data.promotion.id)).toMatchObject({
            products_checked: 3,
            products_below: 0,
            products_already_below: 1,
            worst: [{ title: "Cable", price: 495, lowest_price: 534 }],
          });
          const loss = await promotion(5); // Cable: 475. Recorder from 5 units: 1,425
          const found = await check(loss.data.promotion.id);
          expect(found).toMatchObject({ products_below: 2, products_already_below: 0 });
          expect(found.worst.map((l: { price: number }) => l.price).sort()).toEqual([1425, 475]);
          expect((await promotion(5, "active")).status).toBe(409);
        });

        it("one that sells below cost already: shown with its price, refused only at nothing", async () => {
          await container
            .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
            .createVariantCosts([
              { variant_id: variant.Cable!, cost_amount: 510, source: "manual" as const },
            ]);
          const cable = (value: number) =>
            promotion(value, "active", {
              target_type: "items",
              target_rules: [
                { attribute: "items.product.id", operator: "in", values: [product.Cable] },
              ],
            });
          const most = await cable(90);
          expect(most.status).toBe(200);
          expect(await check(most.data.promotion.id)).toMatchObject({
            products_below: 0,
            products_already_below: 1,
            worst: [{ title: "Cable", price: 50, lowest_price: 567 }],
          });
          const free = await cable(100);
          expect(free.status).toBe(409);
          expect(free.data.message).toContain("1 product below cost");
          const { id } = most.data.promotion;
          const all = { application_method: { value: 100 } };
          expect((await post(`promotions/${id}`, all)).status).toBe(409);
          expect((await post(`promotions/${id}`, { ...all, status: "draft" })).status).toBe(200);
          expect((await post(`promotions/${id}/activate`, { reason: "A gift" })).status).toBe(200);
        });

        it("the table is cut at 50 lines, with what the promotion causes first", async () => {
          const sizes = Array.from({ length: 51 }, (_, i) => `S${i}`);
          const { result } = await createProductsWorkflow(container).run({
            input: {
              products: [
                {
                  title: "Thin",
                  status: ProductStatus.PUBLISHED,
                  options: [{ title: "Size", values: sizes }],
                  variants: sizes.map((size) => ({
                    title: size,
                    options: { Size: size },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 100 }],
                  })),
                },
              ],
            },
          });
          await container
            .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
            .createVariantCosts(
              result[0]!.variants.map((v) => ({
                variant_id: v.id,
                cost_amount: 200,
                source: "manual" as const,
              })),
            );
          const { data } = await promotion(12);
          const found = await check(data.promotion.id);
          expect(found).toMatchObject({
            products_below: 2,
            products_already_below: 1,
            worst_cut: true,
          });
          const titles = found.worst.map((l: { title: string }) => l.title);
          expect(titles).toHaveLength(50);
          expect(titles.slice(0, 3)).toEqual(["Recorder", "Camera", "Thin"]);
        });

        it("a milder change of a running one below the limit is free, a worse one is not", async () => {
          const { id } = (await promotion(40)).data.promotion;
          const reason = { reason: "Clearance" };
          expect((await post(`promotions/${id}/activate`, reason)).status).toBe(200);
          const value = (n: number) =>
            post(`promotions/${id}`, { application_method: { value: n } });
          expect((await value(35)).status).toBe(200);
          expect((await value(36)).status).toBe(409);
          const create = [{ attribute: "original_item_total", operator: "gte", values: ["900"] }];
          expect((await post(`promotions/${id}/rules/batch`, { create })).status).toBe(200);
          // Switched off and on again, it is checked in full.
          expect((await post(`promotions/${id}`, { status: "inactive" })).status).toBe(200);
          expect((await post(`promotions/${id}`, { status: "active" })).status).toBe(409);
        });

        it("a product that can't be discounted is left out and takes no share", async () => {
          const minimum = {
            rules: [{ attribute: "original_item_total", operator: "gte", values: ["9000"] }],
          };
          const fixed = () => promotion(300, "active", { type: "fixed" }, minimum);
          expect((await fixed()).status).toBe(200); // the camera carries 34 of the 300
          const off = await post(`products/${product.Recorder}`, { discountable: false });
          expect(off.status).toBe(200);
          expect((await fixed()).status).toBe(409); // all 300: recorders bring it to 9,000

          const { data } = await promotion(12);
          const found = await check(data.promotion.id);
          expect(found).toMatchObject({ products_checked: 1, products_below: 1 });
          expect(found.worst.map((l: { title: string }) => l.title)).toEqual(["Camera"]);
        });

        it("says when nothing was checked: only a draft product is covered", async () => {
          const { data, status: created } = await promotion(90, "active", {
            target_type: "items",
            target_rules: [
              { attribute: "items.product.id", operator: "in", values: [product.Hidden] },
            ],
          });
          expect(created).toBe(200);
          expect(await check(data.promotion.id)).toMatchObject({
            unchecked: null,
            products_checked: 0,
            products_not_checked: 0,
          });
        });

        it("stays Draft when the log entry can't be written", async () => {
          const { id } = (await promotion(40)).data.promotion;
          // Only the entry of switching it on: the one of creating it may still be on its way.
          const log = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          const write = log.createAuditEntries.bind(log) as (rows: unknown) => Promise<never>;
          let refused = 0;
          const spy = jest.spyOn(log, "createAuditEntries").mockImplementation((async (
            rows: unknown,
          ) => {
            if (!JSON.stringify(rows).includes('"promotions.activate"')) return write(rows);
            refused++;
            throw new Error("db down");
          }) as never);
          const failed = await post(`promotions/${id}/activate`, { reason: "Clearance" });
          spy.mockRestore();
          expect(refused).toBe(1);
          expect(failed.status).toBe(500);
          expect(await status(id)).toBe("draft");
          expect(await activations()).toHaveLength(0);
        });

        it("nobody without the cost permission gets an answer", async () => {
          const { id } = (await promotion(40)).data.promotion;
          for (const role of ["manager", "accounts", "order_manager", "content_seo"]) {
            const { headers } = await staffUser(container, role);
            expect((await get(`promotions/${id}/margin-check`, headers)).status).toBe(403);
            const res = await post(`promotions/${id}/activate`, { reason: "Clearance" }, headers);
            expect(res.status).toBe(403);
            // Medusa's own routes too, whatever the discount
            const body = { code: "OTHER", type: "standard", status: "active" };
            expect((await post("promotions", body, headers)).status).toBe(403);
            expect((await post(`promotions/${id}`, { status: "active" }, headers)).status).toBe(
              403,
            );
          }
          const { headers } = await staffUser(container, "order_manager"); // prices.view, not cost.view
          const res = await get("price-lists/none/margin-check", headers);
          expect(res.status).toBe(403);
          expect(await status(id)).toBe("draft");
        });
      },
    );
  },
});
