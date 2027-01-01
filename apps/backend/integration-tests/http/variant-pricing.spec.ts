import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createPriceListsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { catalogueVersion } from "../../src/lib/builder/catalogue-version";
import { recordPricePoints } from "../../src/lib/price-history";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { withVariantPriceLock } from "../../src/lib/variant-price-lock";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };
const [client] = loadAllClients();

/** Polls `read` until it returns `expected` (subscribers run after the response). */
async function waitFor<T>(read: () => Promise<T>, expected: T) {
  for (let i = 0; i < 100; i++) {
    if (JSON.stringify(await read()) === JSON.stringify(expected)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  expect(await read()).toEqual(expected);
}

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
    describe("the shop price of a variant: one server rule (issues 2311, 2307)", () => {
      let productId: string;
      let variantId: string;
      let plainId: string;
      let plainProductId: string;
      let regionId: string;
      let listId: string;

      afterEach(() => jest.restoreAllMocks());

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        const seeded = await seedStore(container, client!);
        regionId = seeded.regionId;
        const product = (
          title: string,
          prices: {
            currency_code: string;
            amount: number;
            min_quantity?: number;
            rules?: Record<string, string>;
          }[],
        ) => ({
          title,
          status: ProductStatus.PUBLISHED,
          sales_channels: [{ id: seeded.salesChannelId }],
          options: [{ title: "Default", values: ["Default"] }],
          variants: [
            { title: "Default", options: { Default: "Default" }, manage_inventory: false, prices },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("DVR 16ch", [
                { currency_code: "bdt", amount: 5000 }, // Price BDT
                { currency_code: "bdt", amount: 4500, rules: { region_id: regionId } }, // Price Bangladesh
                { currency_code: "bdt", amount: 4000, min_quantity: 10 }, // a quantity price
                { currency_code: "usd", amount: 40 },
              ]),
              product("Camera 2MP", [{ currency_code: "bdt", amount: 4500 }]),
            ],
          },
        });
        productId = result[0]!.id;
        variantId = result[0]!.variants[0]!.id;
        plainId = result[1]!.variants[0]!.id;
        plainProductId = result[1]!.id;
        // A price-list price (a deal above the price, so it never wins) must stay as it is.
        const lists = await createPriceListsWorkflow(container).run({
          input: {
            price_lists_data: [
              {
                title: "Deal",
                description: "Deal",
                type: "sale",
                status: "active",
                prices: [{ variant_id: variantId, currency_code: "bdt", amount: 6000 }],
              } as never,
            ],
          },
        });
        listId = lists.result[0]!.id;
        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantCosts({ variant_id: variantId, cost_amount: 3000, source: "manual" });
      });

      const read = (id: string, h: object) =>
        api.get(`/admin/variants/${id}/pricing`, { headers: h, ...ok });
      const save = (body: object, h: object, id = variantId) =>
        api.post(`/admin/variants/${id}/shop-price`, body, { headers: h, ...ok });
      /** The variant's own prices and its price-list prices, in a comparable shape. */
      const stored = async () => {
        const pricing = getContainer().resolve("pricing") as unknown as {
          listPrices(
            f: object,
            c: object,
          ): Promise<
            {
              amount: number;
              currency_code: string;
              min_quantity: number | null;
              price_list_id: string | null;
              price_rules?: { attribute: string; value: string }[];
            }[]
          >;
        };
        const { data } = await getContainer()
          .resolve("query")
          .graph({
            entity: "product_variant",
            fields: ["price_set.id"],
            filters: { id: variantId },
          });
        const setId = (data[0] as { price_set: { id: string } }).price_set.id;
        const rows = await pricing.listPrices(
          { price_set_id: setId },
          { relations: ["price_rules"], take: null },
        );
        return rows
          .map((p) => ({
            amount: Number(p.amount),
            currency: p.currency_code,
            min_quantity: p.min_quantity === null ? null : Number(p.min_quantity),
            list: p.price_list_id === listId,
            region: (p.price_rules ?? []).some((r) => r.attribute === "region_id"),
          }))
          .sort((a, b) => a.amount - b.amount);
      };

      it("reads Price BDT, Price Bangladesh and what customers pay; the card check uses the latter", async () => {
        const manager = await staffUser(getContainer(), "manager");
        const plain = await read(plainId, manager.headers);
        expect(plain.status).toBe(200);
        expect(plain.data.pricing).toMatchObject({
          amount: 4500,
          shop_amount: 4500,
          region_amount: null,
        });

        // Not the quantity price, not the deal: the shop price and the region's, which customers pay.
        const both = await read(variantId, manager.headers);
        expect(both.data.pricing).toMatchObject({
          amount: 4500,
          shop_amount: 5000,
          region_amount: 4500,
          cost_amount: 3000,
          margin_pct: 33.3, // of what customers pay
        });

        // #2307: the card price lies between what customers pay (4500) and 1.5 × it.
        const card = (card_amount: number) =>
          api.post(
            `/admin/variants/${variantId}/pricing`,
            { card_amount, call_for_price: false },
            { headers: manager.headers, ...ok },
          );
        expect((await card(4600)).status).toBe(200);
        expect((await card(6751)).status).toBe(400);
      });

      it("saves only the shop price; removes the region price when asked; audit, history, alerts, search", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager"); // catalogue.edit + prices.edit
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        const brevo = mockBrevo();
        await configureEmail(container);
        await demand.createPriceAlerts({
          variant_id: variantId,
          product_id: productId,
          email: "alert@example.com",
          target_amount: 4400,
        });
        const points = async () =>
          (
            await container
              .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
              .listVariantPricePoints({ variant_id: variantId }, { order: { recorded_at: "ASC" } })
          ).map((p) => p.amount);
        await waitFor(points, [4500]); // product.created: customers pay the region price

        const first = await save({ amount: 5200 }, manager.headers);
        expect(first.status).toBe(200);
        expect(first.data.pricing).toMatchObject({
          amount: 4500,
          shop_amount: 5200,
          region_amount: 4500,
          cost_amount: 3000, // the manager sees cost
        });
        expect(await stored()).toEqual([
          { amount: 40, currency: "usd", min_quantity: null, list: false, region: false },
          { amount: 4000, currency: "bdt", min_quantity: 10, list: false, region: false },
          { amount: 4500, currency: "bdt", min_quantity: null, list: false, region: true },
          { amount: 5200, currency: "bdt", min_quantity: null, list: false, region: false },
          { amount: 6000, currency: "bdt", min_quantity: null, list: true, region: false },
        ]);

        const version = await catalogueVersion();
        const second = await save({ amount: 4300, remove_region: true }, manager.headers);
        expect(second.status).toBe(200);
        expect(second.data.pricing).toMatchObject({
          amount: 4300,
          shop_amount: 4300,
          region_amount: null,
        });
        expect(await stored()).toEqual([
          { amount: 40, currency: "usd", min_quantity: null, list: false, region: false },
          { amount: 4000, currency: "bdt", min_quantity: 10, list: false, region: false },
          { amount: 4300, currency: "bdt", min_quantity: null, list: false, region: false },
          { amount: 6000, currency: "bdt", min_quantity: null, list: true, region: false },
        ]);
        expect(await catalogueVersion()).not.toBe(version); // the builder's catalogue, search sync

        // Price history and the price alert follow from Medusa's product-variant.updated.
        await waitFor(points, [4500, 4300]);
        await waitFor(
          async () =>
            (await demand.listPriceAlerts({ variant_id: variantId })).map((a) => a.status),
          ["notified"],
        );
        expect(brevo.sent.map((m) => m.to)).toEqual(["alert@example.com"]);

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries(
          { entity_id: variantId, action: "price.update" },
          { order: { created_at: "ASC" } },
        );
        expect(entries).toHaveLength(2); // ours only, not also the generic core-write entry
        const amounts = (v: unknown) =>
          ((v as { prices: { amount: number }[] }).prices ?? []).map((p) => p.amount).sort();
        expect(entries[1]).toMatchObject({
          actor_user_id: manager.user.id,
          entity_type: "product_variant",
          before: { id: variantId },
          after: { id: variantId },
        });
        expect(amounts(entries[1]!.before)).toEqual([40, 4000, 4500, 5200].sort());
        expect(amounts(entries[1]!.after)).toEqual([40, 4000, 4300].sort());
      });

      it("issue 2444: a group's price, in the region too, and a price from an order total stay", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const group = "cusgroup_dealers";
        const bdt = (amount: number, rules?: object) => ({ currency_code: "bdt", amount, rules });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "NVR",
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    prices: [
                      bdt(500, { region_id: regionId, "customer.groups.id": group }),
                      bdt(1500),
                      bdt(1300, { item_total: [{ operator: "gte", value: 5000 }] }),
                    ] as never,
                  },
                ],
              },
            ],
          },
        });
        const id = result[0]!.variants[0]!.id;
        const pricing = container.resolve(Modules.PRICING);
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product_variant",
          fields: ["price_set.id"],
          filters: { id },
        });
        const setId = (data[0] as unknown as { price_set: { id: string } }).price_set.id;
        /** What each customer pays. */
        const charged = async () => {
          const pays = async (context: Record<string, string | number>) => {
            const [price] = await pricing.calculatePrices(
              { id: [setId] },
              { context: { currency_code: "bdt", region_id: regionId, ...context } },
            );
            return Number(price!.calculated_amount);
          };
          return {
            anyone: await pays({}),
            dealer: await pays({ "customer.groups.id": group }),
            small: await pays({ item_total: 4999 }),
            at: await pays({ item_total: 5000 }),
            large: await pays({ item_total: 9000 }),
          };
        };
        expect(await charged()).toEqual({
          anyone: 1500,
          dealer: 500,
          small: 1500,
          at: 1300,
          large: 1300,
        });

        // The group's price is nobody else's cash price: 1600 fits 1500.
        const card = await api.post(
          `/admin/variants/${id}/pricing`,
          { card_amount: 1600, call_for_price: false },
          { headers: manager.headers, ...ok },
        );
        expect([card.status, card.data.message]).toEqual([200, undefined]);
        expect(card.data.pricing).toMatchObject({
          amount: 1500,
          shop_amount: 1500,
          region_amount: null,
          special_prices: 2, // the group's and the order total's (issue 2450)
        });

        for (const body of [{ amount: 1550 }, { amount: 1560, remove_region: true }]) {
          expect((await save(body, manager.headers, id)).status).toBe(200);
          expect(await charged()).toEqual({
            anyone: body.amount,
            dealer: 500,
            small: body.amount,
            at: 1300,
            large: 1300,
          });
        }

        // Price Bangladesh goes, the group's price in the region stays.
        const [set] = await pricing.listPriceSets({ id: [setId] }, { relations: ["prices"] });
        await pricing.addPrices({
          priceSetId: set!.id,
          prices: [{ currency_code: "bdt", amount: 1400, rules: { region_id: regionId } }],
        });
        expect((await charged()).anyone).toBe(1400);
        expect((await read(id, manager.headers)).data.pricing.region_amount).toBe(1400);
        await save({ amount: 1580, remove_region: true }, manager.headers, id);
        expect(await charged()).toMatchObject({ anyone: 1580, dealer: 500, large: 1300 });
      });

      it("refuses what is not a whole taka above 0, and a call-for-price variant", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const before = await stored();
        for (const body of [
          {},
          { amount: 0 },
          { amount: -5 },
          { amount: 4999.5 },
          { amount: 100_000_001 }, // above the typo guard
          { amount: "5000" },
          { amount: 5000, remove_region: "yes" },
          { amount: 5000, card_amount: 1 },
        ]) {
          const res = await save(body, owner.headers);
          expect(res.status).toBe(400);
        }
        expect((await save({ amount: 0 }, owner.headers)).data.message).toMatch(
          /whole number of taka above 0/,
        );
        expect((await save({ amount: 5000 }, owner.headers, "variant_missing")).status).toBe(404);

        const cfp = await api.post(
          `/admin/variants/${variantId}/pricing`,
          { card_amount: null, call_for_price: true },
          { headers: owner.headers, ...ok },
        );
        expect(cfp.status).toBe(200);
        const refused = await save({ amount: 5000 }, owner.headers);
        expect(refused.status).toBe(400);
        expect(refused.data.message).toMatch(/Call for price is on.*Switch it off first/);
        expect((await stored()).filter((p) => p.list)).toEqual(before.filter((p) => p.list));
        expect((await stored()).filter((p) => !p.list)).toEqual([]); // call for price removed them
      });

      it("call for price clears a variant that has only quantity prices (review of #2326)", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const only = await api.post(
          `/admin/products/${plainProductId}/variants/${plainId}`,
          { prices: [{ currency_code: "bdt", amount: 4000, min_quantity: 10 }] },
          { headers: owner.headers, ...ok },
        );
        expect(only.status).toBe(200);
        expect((await read(plainId, owner.headers)).data.pricing).toMatchObject({
          amount: null,
          special_prices: 1,
        });
        const cfp = await api.post(
          `/admin/variants/${plainId}/pricing`,
          { card_amount: null, call_for_price: true },
          { headers: owner.headers, ...ok },
        );
        expect(cfp.status).toBe(200);
        expect(cfp.data.pricing.special_prices).toBe(0);
        const { data } = await getContainer()
          .resolve("query")
          .graph({ entity: "product_variant", fields: ["prices.id"], filters: { id: plainId } });
        expect((data[0] as { prices?: unknown[] }).prices ?? []).toEqual([]);
        // The highest shop price is accepted; the call-for-price refusal comes after the limit.
        expect((await save({ amount: 100_000_000 }, owner.headers, plainId)).data.message).toMatch(
          /Call for price is on/,
        );
      });

      it("issue 2350: call_for_price: false switches it off and sets the price in one save", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const info = async () =>
          (
            await container
              .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
              .listVariantPriceInfos({ variant_id: variantId })
          )[0]?.call_for_price;
        const points = async () =>
          (
            await container
              .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
              .listVariantPricePoints({ variant_id: variantId }, { order: { recorded_at: "ASC" } })
          ).map((p) => p.amount);
        const entries = () =>
          audit.listAuditEntries(
            { entity_id: variantId, action: "price.update" },
            { order: { created_at: "ASC" } },
          );
        await waitFor(points, [4500]);
        const cfp = await api.post(
          `/admin/variants/${variantId}/pricing`,
          { card_amount: null, call_for_price: true },
          { headers: manager.headers, ...ok },
        );
        expect(cfp.status).toBe(200);
        const audited = (await entries()).length;

        // A failed audit write undoes both: call for price is on again, no price is saved.
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("db down"));
        const failed = await save({ amount: 5200, call_for_price: false }, manager.headers);
        spy.mockRestore();
        expect(failed.status).toBeGreaterThanOrEqual(400);
        expect(await info()).toBe(true);
        expect((await stored()).filter((p) => !p.list)).toEqual([]);

        // Only `false`; true is a 400.
        expect((await save({ amount: 5200, call_for_price: true }, manager.headers)).status).toBe(
          400,
        );

        const res = await save({ amount: 5200, call_for_price: false }, manager.headers);
        expect(res.status).toBe(200);
        expect(res.data.pricing).toMatchObject({
          call_for_price: false,
          amount: 5200,
          shop_amount: 5200,
          region_amount: null,
          card_amount: null,
        });
        expect(await info()).toBe(false);
        // One audit entry and one price-history point for the save, as a plain price save.
        const after = await entries();
        expect(after).toHaveLength(audited + 1);
        expect(after[after.length - 1]).toMatchObject({
          actor_user_id: manager.user.id,
          before: { id: variantId, call_for_price: true, prices: [] },
          after: {
            id: variantId,
            call_for_price: false,
            prices: [{ amount: 5200, currency_code: "bdt" }],
          },
        });
        await waitFor(points, [4500, 5200]);

        // Already off: the same body is a plain price save.
        const again = await save({ amount: 5300, call_for_price: false }, manager.headers);
        expect(again.status).toBe(200);
        expect(again.data.pricing).toMatchObject({ call_for_price: false, amount: 5300 });
        expect((await entries()).at(-1)!.before).not.toHaveProperty("call_for_price");

        // The same rights as before.
        const orders = await staffUser(container, "order_manager");
        expect((await save({ amount: 5400, call_for_price: false }, orders.headers)).status).toBe(
          403,
        );
      });

      it("issue 2445: a history read between the save's steps, or its undo's, notes no other price", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const extras = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        const pricing = container.resolve(Modules.PRICING);
        const points = async () =>
          (
            await extras.listVariantPricePoints(
              { variant_id: variantId },
              { order: { recorded_at: "ASC" } },
            )
          ).map((p) => p.amount);
        await waitFor(points, [4500]);
        const cfp = await api.post(
          `/admin/variants/${variantId}/pricing`,
          { card_amount: null, call_for_price: true },
          { headers: manager.headers, ...ok },
        );
        expect(cfp.status).toBe(200);

        // The price history runs right after a step, as it can after an earlier save's event: the
        // campaign's ৳6,000 is what it would find while call for price is off without a price.
        const readAfter = (service: object, method: string) => {
          const target = service as Record<string, (...args: unknown[]) => Promise<unknown>>;
          const original = target[method]!.bind(target);
          return jest.spyOn(target, method).mockImplementation(async (...args) => {
            const answer = await original(...args);
            await recordPricePoints(container, [productId]);
            return answer;
          });
        };
        const afterPrices = readAfter(pricing, "upsertPriceSets");
        const down = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("db down"));
        const failed = await save({ amount: 5200, call_for_price: false }, manager.headers);
        down.mockRestore();
        expect(failed.status).toBeGreaterThanOrEqual(400);
        expect(afterPrices).toHaveBeenCalledTimes(2); // saved, then put back
        expect(await points()).toEqual([4500]);

        const afterInfo = readAfter(extras, "updateVariantPriceInfos");
        const saved = await save({ amount: 5200, call_for_price: false }, manager.headers);
        afterPrices.mockRestore();
        afterInfo.mockRestore();
        expect(saved.status).toBe(200);
        await waitFor(points, [4500, 5200]);
      });

      it("issue 2350: a new price that leaves the card price outside 1–1.5 × is refused", async () => {
        const owner = await staffUser(getContainer(), "owner");
        // Customers pay the region price, 4500; card 6000 is within 4500–6750.
        const card = await api.post(
          `/admin/variants/${variantId}/pricing`,
          { card_amount: 6000, call_for_price: false },
          { headers: owner.headers, ...ok },
        );
        expect(card.status).toBe(200);
        const before = await stored();

        // Customers would pay 3000: card 6000 is above 4500.
        const low = await save({ amount: 3000, remove_region: true }, owner.headers);
        expect(low.status).toBe(400);
        expect(low.data.message).toBe(
          "This price leaves the card price (6000) outside 3000–4500 (1 to 1.5 × the cash price). " +
            "Change or remove the card price first, then set this price.",
        );
        // Customers would pay 6500: card 6000 is below it.
        expect((await save({ amount: 6500, remove_region: true }, owner.headers)).status).toBe(400);
        expect(await stored()).toEqual(before);

        // Price BDT under the region price: what customers pay stays, so the card is not checked.
        expect((await save({ amount: 9000 }, owner.headers)).status).toBe(200);
        // Within 1–1.5 ×: saved, card price kept.
        const fine = await save({ amount: 5000, remove_region: true }, owner.headers);
        expect(fine.status).toBe(200);
        expect(fine.data.pricing).toMatchObject({ amount: 5000, card_amount: 6000 });
      });

      it("card_amount: the card price changes with the cash price in one save (owner, 1 Jan 2027)", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = (id: string) =>
          audit.listAuditEntries(
            { entity_id: id, action: "price.update" },
            { order: { created_at: "ASC" } },
          );
        const pricing = async (id: string) => (await read(id, manager.headers)).data.pricing;

        // A variant without a price info row: the save creates it; a failed save deletes it again.
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("db down"));
        const failedNew = await save(
          { amount: 5000, remove_region: true, card_amount: 5500 },
          manager.headers,
        );
        spy.mockRestore();
        expect(failedNew.status).toBeGreaterThanOrEqual(400);
        expect(
          await container
            .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
            .listVariantPriceInfos({ variant_id: variantId }),
        ).toEqual([]);
        expect(await pricing(variantId)).toMatchObject({ amount: 4500, card_amount: null });
        const created = await save(
          { amount: 5000, remove_region: true, card_amount: 5500 },
          manager.headers,
        );
        expect(created.status).toBe(200);
        expect(created.data.pricing).toMatchObject({ amount: 5000, card_amount: 5500 });

        // Cash 4500 with card 5000; raising cash to 7000 alone is refused, with 7300 it is saved.
        expect(
          (
            await api.post(
              `/admin/variants/${plainId}/pricing`,
              { card_amount: 5000, call_for_price: false },
              { headers: manager.headers, ...ok },
            )
          ).status,
        ).toBe(200);
        const before = (await entries(plainId)).length;
        expect((await save({ amount: 7000 }, manager.headers, plainId)).status).toBe(400);
        const outOfRange = await save(
          { amount: 7000, card_amount: 10501 },
          manager.headers,
          plainId,
        );
        expect(outOfRange.status).toBe(400);
        expect(outOfRange.data.message).toBe(
          "The card price must be between the cash price (7000) and 1.5 × it (10500); got 10501.",
        );
        expect(await pricing(plainId)).toMatchObject({ amount: 4500, card_amount: 5000 });

        // A failed audit write undoes both.
        const spy2 = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("db down"));
        const failed = await save({ amount: 7000, card_amount: 7300 }, manager.headers, plainId);
        spy2.mockRestore();
        expect(failed.status).toBeGreaterThanOrEqual(400);
        expect(await pricing(plainId)).toMatchObject({ amount: 4500, card_amount: 5000 });

        const raised = await save({ amount: 7000, card_amount: 7300 }, manager.headers, plainId);
        expect(raised.status).toBe(200);
        expect(raised.data.pricing).toMatchObject({ amount: 7000, card_amount: 7300 });
        const after = await entries(plainId);
        expect(after).toHaveLength(before + 1); // one entry for both
        expect(after.at(-1)).toMatchObject({
          actor_user_id: manager.user.id,
          before: { card_amount: 5000, prices: [{ amount: 4500, currency_code: "bdt" }] },
          after: { card_amount: 7300, prices: [{ amount: 7000, currency_code: "bdt" }] },
        });
        expect(after.at(-1)!.before).not.toHaveProperty("call_for_price");

        // null removes the card price with a big cut.
        const cut = await save({ amount: 3000, card_amount: null }, manager.headers, plainId);
        expect(cut.status).toBe(200);
        expect(cut.data.pricing).toMatchObject({ amount: 3000, card_amount: null });
        expect((await entries(plainId)).at(-1)).toMatchObject({
          before: { card_amount: 7300 },
          after: { card_amount: null },
        });

        // Validation and rights.
        expect(
          (await save({ amount: 3000, card_amount: 0 }, manager.headers, plainId)).status,
        ).toBe(400);
        const orders = await staffUser(container, "order_manager");
        expect(
          (await save({ amount: 3000, card_amount: 3300 }, orders.headers, plainId)).status,
        ).toBe(403);
        expect(await pricing(plainId)).toMatchObject({ amount: 3000, card_amount: null });
      });

      it("issue 2377: call for price switched on during a save with a card price: refused, nothing changed", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const extras = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const [info] = await extras.createVariantPriceInfos([
          { variant_id: plainId, card_amount: null, call_for_price: false },
        ]);
        const entries = async () =>
          (await audit.listAuditEntries({ entity_id: plainId, action: "price.update" })).length;
        const before = await entries();
        // Somebody switches call for price on right after the save's plan has read it. The steps
        // are told apart by the context Medusa passes (its idempotency key names the step).
        const list = extras.listVariantPriceInfos.bind(extras);
        const steps: string[] = [];
        jest.spyOn(extras, "listVariantPriceInfos").mockImplementation(async (...args) => {
          const rows = await list(...args);
          const step = /:(plan-variant-shop-price|set-variant-price-info-with-price):/.exec(
            JSON.stringify(args),
          )?.[1];
          if (step) steps.push(step);
          if (step === "plan-variant-shop-price") {
            await extras.updateVariantPriceInfos({ id: info!.id, call_for_price: true });
          }
          return rows;
        });
        const res = await save({ amount: 5000, card_amount: 5500 }, manager.headers, plainId);
        jest.restoreAllMocks();
        expect(steps).toEqual(["plan-variant-shop-price", "set-variant-price-info-with-price"]);
        expect(res.status).toBe(400);
        expect(res.data.message).toMatch(/^Call for price is on for this variant/);
        expect(await extras.listVariantPriceInfos({ variant_id: plainId })).toMatchObject([
          { call_for_price: true, card_amount: null },
        ]);
        expect(await entries()).toBe(before);
      });

      it("issue 2377: a save from prices that changed meanwhile is refused with 409, nothing written", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = async () =>
          (await audit.listAuditEntries({ entity_id: plainId, action: "price.update" })).length;
        // Two tabs read the same prices.
        const base = {
          shop_amount: 4500,
          region_amount: null,
          card_amount: null,
          call_for_price: false,
        };
        const first = await save({ amount: 5200, expected: base }, manager.headers, plainId);
        expect(first.status).toBe(200);
        expect(first.data.pricing).toMatchObject({ amount: 5200 });
        const before = await entries();
        // The second tab still has 4500 on screen.
        const stale = await save({ amount: 4800, expected: base }, manager.headers, plainId);
        expect(stale.status).toBe(409);
        expect(stale.data).toMatchObject({
          code: "price_changed",
          message:
            "The prices of this variant changed while you were editing. Load them again, check and save again.",
        });
        expect((await read(plainId, manager.headers)).data.pricing).toMatchObject({ amount: 5200 });
        expect(await entries()).toBe(before);
        // A card price set in between counts too.
        const now = { ...base, shop_amount: 5200 };
        expect(
          (
            await api.post(
              `/admin/variants/${plainId}/pricing`,
              { card_amount: 5500, call_for_price: false },
              { headers: manager.headers, ...ok },
            )
          ).status,
        ).toBe(200);
        expect((await save({ amount: 5300, expected: now }, manager.headers, plainId)).status).toBe(
          409,
        );
        // From the prices as they are: saved.
        const fresh = await save(
          { amount: 5300, expected: { ...now, card_amount: 5500 } },
          manager.headers,
          plainId,
        );
        expect(fresh.status).toBe(200);
        expect(fresh.data.pricing).toMatchObject({ amount: 5300, card_amount: 5500 });
        // Validation: the base has exactly these four fields.
        expect(
          (await save({ amount: 5300, expected: { shop_amount: 5300 } }, manager.headers, plainId))
            .status,
        ).toBe(400);
      });

      it("issue 2377: /shop-price and /pricing wait for the variant's price lock", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        let release!: () => void;
        const released = new Promise<void>((r) => (release = r));
        let holding!: Promise<void>;
        await new Promise<void>((locked) => {
          holding = withVariantPriceLock(container, plainId, () => {
            locked();
            return released;
          });
        });
        const shop = save({ amount: 5200 }, manager.headers, plainId);
        const card = api.post(
          `/admin/variants/${plainId}/pricing`,
          { card_amount: null, call_for_price: false },
          { headers: manager.headers, ...ok },
        );
        // Another variant does not wait.
        expect((await save({ amount: 5100, remove_region: false }, manager.headers)).status).toBe(
          200,
        );
        await new Promise((r) => setTimeout(r, 500));
        expect((await read(plainId, manager.headers)).data.pricing).toMatchObject({ amount: 4500 });
        release();
        await holding;
        expect((await shop).status).toBe(200);
        expect((await card).status).toBe(200);
        expect((await read(plainId, manager.headers)).data.pricing).toMatchObject({ amount: 5200 });
      });

      it("without the rights: 403 with the keys; reading needs prices.view; no cost without cost.view", async () => {
        const container = getContainer();
        const orders = await staffUser(container, "order_manager"); // prices.view, catalogue.view
        const denied = await save({ amount: 5100 }, orders.headers);
        expect(denied.status).toBe(403);
        expect(denied.data.required).toEqual(
          expect.arrayContaining(["catalogue.edit", "prices.edit"]),
        );
        const seen = await read(variantId, orders.headers);
        expect(seen.status).toBe(200);
        expect(seen.data.pricing).toMatchObject({
          amount: 4500,
          shop_amount: 5000,
          region_amount: 4500,
        });
        expect(seen.data.pricing).not.toHaveProperty("cost_amount");
        expect(seen.data.pricing).not.toHaveProperty("margin_pct");

        const writer = await staffUser(container, "writer"); // no prices.view
        const hidden = await read(variantId, writer.headers);
        expect(hidden.status).toBe(403);
        expect(hidden.data.required).toEqual(["prices.view"]);
        expect((await save({ amount: 5100 }, writer.headers)).status).toBe(403);
        expect(
          (await stored()).find(
            (p) => !p.list && !p.region && p.min_quantity === null && p.currency === "bdt",
          )?.amount,
        ).toBe(5000);
      });
    });
  },
});
