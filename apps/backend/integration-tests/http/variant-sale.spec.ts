import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  batchPriceListPricesWorkflow,
  createPriceListsWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { CAMPAIGN_KEY } from "../../src/lib/price-campaign";
import { BULK_KEY } from "../../src/lib/quantity-prices";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { seedStore } from "../../src/lib/seed-store";
import { PRICES_BUSY_MESSAGE } from "../../src/lib/variant-price-lock";
import { loadAllClients } from "../helpers/clients";
import { holdPriceLock } from "../helpers/price-lock";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const client = loadAllClients()[0]!;
process.env.CLIENT = client.id;
const ok = { validateStatus: () => true };
const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Put on sale: one variant (issue 2390)", () => {
      let seed: { regionId: string; salesChannelId: string; storeHeaders: Record<string, string> };
      let variantId: string;

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        const seeded = await seedStore(container, client);
        seed = { ...seeded, storeHeaders: { "x-publishable-api-key": seeded.publishableKey } };
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Bullet camera 4MP",
                status: ProductStatus.PUBLISHED,
                sales_channels: [{ id: seed.salesChannelId }],
                options: [{ title: "Default", values: ["Default"] }],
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
      });

      const url = () => `/admin/variants/${variantId}/sale`;
      const get = (h: object) => api.get(url(), { headers: h, ...ok });
      const post = (body: object, h: object) => api.post(url(), body, { headers: h, ...ok });
      const end = (h: object) => api.delete(url(), { headers: h, ...ok });
      const entries = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries(
            { entity_id: variantId, action: ["price.sale.update", "price.sale.end"] },
            { order: { created_at: "ASC" } },
          );

      async function cartPrice() {
        const cart = await api.post(
          "/store/carts",
          { region_id: seed.regionId, sales_channel_id: seed.salesChannelId },
          { headers: seed.storeHeaders },
        );
        const res = await api.post(
          `/store/carts/${cart.data.cart.id}/line-items`,
          { variant_id: variantId, quantity: 1 },
          { headers: seed.storeHeaders },
        );
        return res.data.cart.items[0].unit_price as number;
      }

      async function costAndMargin(cost: number, minMarginPct?: number) {
        const container = getContainer();
        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantCosts([{ variant_id: variantId, cost_amount: cost, source: "manual" }]);
        if (minMarginPct === undefined) return;
        await container
          .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
          .createShopSettings({ key: "pricing", value: { min_margin_pct: minMarginPct } });
      }

      it.each([0, undefined])("a minimum margin of %s: the cost is the limit", async (minimum) => {
        const manager = (await staffUser(getContainer(), "manager")).headers;
        const owner = (await staffUser(getContainer(), "owner")).headers;
        const sale = (sale_amount: number) => ({
          sale_amount,
          starts_at: at(-HOUR),
          ends_at: at(HOUR),
        });
        // No cost price yet: free.
        expect((await post(sale(1), manager)).status).toBe(200);
        expect((await end(manager)).status).toBe(200);

        await costAndMargin(3600, minimum);
        const below = await post(sale(3599), manager);
        expect(below.status).toBe(409);
        expect(below.data).toMatchObject({ code: "below_margin", lowest_allowed_amount: 3600 });
        expect((await post(sale(3599), owner)).status).toBe(409);
        expect((await post(sale(3600), manager)).status).toBe(200);
        const reason = { ...sale(3599), below_margin_reason: "Clearance of old stock" };
        expect((await post(reason, owner)).status).toBe(200);
      });

      it("a sale now: the cart charges it; a second save changes the same sale; ending it; audited", async () => {
        const manager = await staffUser(getContainer(), "manager");
        const body = { sale_amount: 4500, starts_at: at(-HOUR), ends_at: at(48 * HOUR) };
        const res = await post(body, manager.headers);
        expect(res.status).toBe(200);
        expect(res.data.sale).toMatchObject({
          variant_id: variantId,
          paid_amount: 5000,
          call_for_price: false,
          other_sales: [],
          sales: [{ state: "current", amount: 4500, percent: 10, flash: null }],
        });
        const listId = res.data.sale.sales[0].price_list_id;
        expect(await cartPrice()).toBe(4500);

        // Percent off what customers pay; the same list, no second one.
        const again = await post({ ...body, percent: 20, sale_amount: undefined }, manager.headers);
        expect(again.status).toBe(200);
        expect(again.data.sale.sales).toEqual([
          expect.objectContaining({ price_list_id: listId, amount: 4000, percent: 20 }),
        ]);
        expect(await cartPrice()).toBe(4000);

        const ended = await end(manager.headers);
        expect(ended.status).toBe(200);
        expect(ended.data.sale.sales).toEqual([
          expect.objectContaining({ price_list_id: listId, state: "ended", amount: 4000 }),
        ]);
        expect(new Date(ended.data.sale.sales[0].ends_at).getTime()).toBeLessThanOrEqual(
          Date.now(),
        );
        expect(await cartPrice()).toBe(5000);
        // Nothing open: nothing changes, no entry.
        expect((await end(manager.headers)).status).toBe(200);

        // A new sale after an ended one is a new list; the ended one stays as history.
        const next = await post(body, manager.headers);
        expect(next.data.sale.sales.map((s: { state: string }) => s.state)).toEqual([
          "current",
          "ended",
        ]);
        expect(next.data.sale.sales[0].price_list_id).not.toBe(listId);

        const log = await entries();
        expect(log.map((e) => e.action)).toEqual([
          "price.sale.update",
          "price.sale.update",
          "price.sale.end",
          "price.sale.update",
        ]);
        expect(log[0]).toMatchObject({ actor_user_id: manager.user.id, before: null });
        expect(log[1]).toMatchObject({
          before: { price_list_id: listId, amount: 4500 },
          after: { price_list_id: listId, amount: 4000, flash: null },
        });
        expect(log[2]).toMatchObject({ before: { amount: 4000 }, after: { amount: 4000 } });
      });

      it("Dhaka times, an upcoming sale, cancelling it; a flash deal with its quantity", async () => {
        const owner = await staffUser(getContainer(), "owner");
        // 18:00 in Dhaka is 12:00 UTC.
        const res = await post(
          { sale_amount: 4700, starts_at: "2099-01-12T18:00", ends_at: "2099-01-20T23:59" },
          owner.headers,
        );
        expect(res.status).toBe(200);
        expect(res.data.sale.sales).toEqual([
          expect.objectContaining({
            state: "upcoming",
            starts_at: "2099-01-12T12:00:00.000Z",
            ends_at: "2099-01-20T17:59:00.000Z",
          }),
        ]);
        expect(await cartPrice()).toBe(5000);
        const cancelled = await end(owner.headers);
        expect(cancelled.data.sale.sales).toEqual([
          expect.objectContaining({ state: "cancelled", starts_at: "2099-01-12T12:00:00.000Z" }),
        ]);

        const flash = await post(
          {
            sale_amount: 4200,
            starts_at: at(-HOUR),
            ends_at: at(HOUR),
            flash: { quantity: 5 },
          },
          owner.headers,
        );
        expect(flash.status).toBe(200);
        const sale = flash.data.sale.sales[0];
        expect(sale).toMatchObject({ state: "current", flash: { quantity: 5, sold_out: false } });
        const [list] = await getContainer()
          .resolve(Modules.PRICING)
          .listPriceLists({ id: [sale.price_list_id] }, { select: ["metadata", "type"] });
        expect(list).toMatchObject({
          type: "sale",
          metadata: { single_sale: { variant_id: variantId }, flash_deal: true },
        });
        expect(Object.values(list!.metadata!.flash_quantities as object)).toEqual([5]);
      });

      it("rights: prices.view reads without margin, prices.edit writes, below margin only the Owner with a reason", async () => {
        const container = getContainer();
        await costAndMargin(3600, 10); // lowest allowed: 3600 / 0.9 = 4000
        const showroom = await staffUser(container, "sales_showroom"); // prices.view only
        const writer = await staffUser(container, "writer"); // nothing
        const manager = await staffUser(container, "manager");
        const owner = await staffUser(container, "owner");

        expect((await get(writer.headers)).status).toBe(403);
        expect((await api.get(url(), ok)).status).toBe(401);
        const read = await get(showroom.headers);
        expect(read.status).toBe(200);
        expect(read.data.sale).not.toHaveProperty("margin");
        expect((await get(manager.headers)).data.sale.margin).toEqual({
          cost_amount: 3600,
          min_margin_pct: 10,
          lowest_allowed_amount: 4000,
        });

        const body = { sale_amount: 3900, starts_at: at(-HOUR), ends_at: at(HOUR) };
        expect((await post(body, showroom.headers)).status).toBe(403);
        expect((await end(showroom.headers)).status).toBe(403);

        // Below the margin: refused for the Manager, who may not give a reason either.
        const below = await post(body, manager.headers);
        expect(below.status).toBe(409);
        expect(below.data).toMatchObject({ code: "below_margin", lowest_allowed_amount: 4000 });
        const reason = { ...body, below_margin_reason: "Clearance of old stock" };
        expect((await post(reason, manager.headers)).status).toBe(403);
        expect((await get(owner.headers)).data.sale.sales).toEqual([]);

        // The Owner with a reason: saved, and the reason is in the entry.
        expect((await post(body, owner.headers)).status).toBe(409);
        const saved = await post(reason, owner.headers);
        expect(saved.status).toBe(200);
        expect(saved.data.sale.sales[0].amount).toBe(3900);
        const [entry] = await entries();
        expect(entry).toMatchObject({
          actor_user_id: owner.user.id,
          after: { amount: 3900, below_margin_reason: "Clearance of old stock" },
        });

        // At the margin the Manager goes on.
        const fine = await post({ ...body, sale_amount: 4000 }, manager.headers);
        expect(fine.status).toBe(200);
      });

      it("guards: one of price or percent, below the price customers pay, dates, call for price", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const dates = { starts_at: at(-HOUR), ends_at: at(HOUR) };
        for (const body of [
          { ...dates },
          { ...dates, sale_amount: 4000, percent: 10 },
          { ...dates, sale_amount: 5000 },
          { ...dates, sale_amount: 6000 },
          { ...dates, sale_amount: 0 },
          { ...dates, percent: 91 },
          { ...dates, percent: 12.5 },
          { sale_amount: 4000, starts_at: at(HOUR), ends_at: at(-HOUR) },
          { sale_amount: 4000, starts_at: at(-2 * HOUR), ends_at: at(-HOUR) },
          { sale_amount: 4000, starts_at: "tomorrow", ends_at: at(HOUR) },
          { sale_amount: 4000, starts_at: "2099-01-12", ends_at: "2099-01-13" },
          { sale_amount: 4000, starts_at: at(-HOUR), ends_at: "2099-02-30T10:00" },
          { sale_amount: 4000, starts_at: at(-HOUR), ends_at: "2099-01-12T24:00" },
          { ...dates, sale_amount: 4000, flash: { quantity: 0 } },
          { ...dates, sale_amount: 4000, rules: {} },
        ]) {
          const res = await post(body, owner.headers);
          expect([JSON.stringify(body), res.status]).toEqual([JSON.stringify(body), 400]);
        }
        expect(
          (
            await api.post(
              "/admin/variants/variant_missing/sale",
              { ...dates, sale_amount: 4000 },
              { headers: owner.headers, ...ok },
            )
          ).status,
        ).toBe(404);

        const cfp = await api.post(
          `/admin/variants/${variantId}/pricing`,
          { card_amount: null, call_for_price: true },
          { headers: owner.headers },
        );
        expect(cfp.status).toBe(200);
        const refused = await post({ ...dates, sale_amount: 4000 }, owner.headers);
        expect(refused.status).toBe(400);
        expect(refused.data.message).toContain("call for price");
        expect(await entries()).toEqual([]);
        expect(await container.resolve(Modules.PRICING).listPriceLists({})).toEqual([]);
      });

      it("never touches the bulk list or a customer group's list; lists other public sales read only", async () => {
        const container = getContainer();
        const pricing = container.resolve(Modules.PRICING);
        const owner = await staffUser(container, "owner");
        const [group] = await container
          .resolve(Modules.CUSTOMER)
          .createCustomerGroups([{ name: "Dealers" }]);
        const price = (amount: number, over: object = {}) => ({
          variant_id: variantId,
          currency_code: "bdt",
          amount,
          ...over,
        });
        const { result } = await createPriceListsWorkflow(container).run({
          input: {
            price_lists_data: [
              {
                title: "Bulk pricing",
                description: "bulk",
                type: "sale",
                status: "active",
                prices: [price(4800, { min_quantity: 5 })],
              },
              {
                title: "Dealers",
                description: "group",
                type: "sale",
                status: "active",
                rules: { "customer.groups.id": [group!.id] },
                prices: [price(4100)],
              },
              {
                title: "Winter campaign",
                description: "campaign",
                type: "sale",
                status: "active",
                starts_at: at(-HOUR),
                ends_at: at(10 * HOUR),
                prices: [price(4600)],
              },
            ] as never,
          },
        });
        const [bulk, dealers, campaign] = result;
        await pricing.updatePriceLists([{ id: bulk!.id, metadata: { [BULK_KEY]: true } }]);
        const snapshot = async () => {
          const lists = await pricing.listPriceLists(
            { id: [bulk!.id, dealers!.id, campaign!.id] },
            { select: ["id", "status", "starts_at", "ends_at", "metadata", "title"] },
          );
          const prices = await pricing.listPrices(
            { price_list_id: [bulk!.id, dealers!.id, campaign!.id] },
            { select: ["id", "amount", "price_list_id", "min_quantity"] },
          );
          const byId = <T extends { id: string }>(a: T[]) =>
            [...a].sort((x, y) => x.id.localeCompare(y.id));
          return JSON.stringify([byId(lists), byId(prices as { id: string }[])]);
        };
        const before = await snapshot();

        const read = await get(owner.headers);
        expect(read.data.sale.other_sales).toEqual([
          expect.objectContaining({
            price_list_id: campaign!.id,
            title: "Winter campaign",
            state: "current",
            amount: 4600,
            percent: 8,
          }),
        ]);

        const body = { sale_amount: 4500, starts_at: at(-HOUR), ends_at: at(HOUR) };
        expect((await post(body, owner.headers)).status).toBe(200);
        expect((await post({ ...body, sale_amount: 4400 }, owner.headers)).status).toBe(200);
        expect((await end(owner.headers)).status).toBe(200);
        expect(await snapshot()).toBe(before);
        // Never counted as the variant's own sale.
        const after = await get(owner.headers);
        expect(after.data.sale.sales).toHaveLength(1);
        expect(
          after.data.sale.other_sales.map((s: { price_list_id: string }) => s.price_list_id),
        ).toEqual([campaign!.id]);
      });

      it("a role with prices.edit but not cost.view may end a sale, not save one", async () => {
        const container = getContainer();
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const role = await rbac.createRoles({
          key: "custom_pricer",
          name: { en: "Pricer", bn: "Pricer" },
          description: { en: "", bn: "" },
          base_role_key: "support_readonly",
        });
        for (const key of ["prices.view", "prices.edit"]) {
          await rbac.createRolePermissions({ role_id: role.id, permission_key: key });
        }
        const pricer = await staffUser(container, "custom_pricer");
        const owner = await staffUser(container, "owner");
        const body = { sale_amount: 4500, starts_at: at(-HOUR), ends_at: at(HOUR) };
        expect((await post(body, pricer.headers)).status).toBe(403);
        expect(await entries()).toEqual([]);
        expect((await post(body, owner.headers)).status).toBe(200);
        const ended = await end(pricer.headers);
        expect(ended.status).toBe(200);
        expect(ended.data.sale.sales[0].state).toBe("ended");
      });

      it("changed meanwhile: a stale editor is refused (409), on save and on end", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const body = { sale_amount: 4500, starts_at: at(-HOUR), ends_at: at(HOUR) };
        // The editor saw no sale; a sale was saved meanwhile.
        const first = await post(
          { ...body, expected: { price_list_id: null, updated_at: null } },
          owner.headers,
        );
        expect(first.status).toBe(200);
        const seen = first.data.sale.sales[0];
        const stale = await post(
          { ...body, sale_amount: 4000, expected: { price_list_id: null, updated_at: null } },
          owner.headers,
        );
        expect([stale.status, stale.data.code]).toEqual([409, "sale_changed"]);
        const fresh = await post(
          {
            ...body,
            sale_amount: 4000,
            expected: { price_list_id: seen.price_list_id, updated_at: seen.updated_at },
          },
          owner.headers,
        );
        expect(fresh.status).toBe(200);
        // Ending from the old view is refused; from the new one it goes.
        const q = (x: { price_list_id: string; updated_at: string }) =>
          `?price_list_id=${x.price_list_id}&updated_at=${encodeURIComponent(x.updated_at)}`;
        const old = await api.delete(url() + q(seen), { headers: owner.headers, ...ok });
        expect([old.status, old.data.code]).toEqual([409, "sale_changed"]);
        const now = await api.delete(url() + q(fresh.data.sale.sales[0]), {
          headers: owner.headers,
          ...ok,
        });
        expect(now.status).toBe(200);
        expect(now.data.sale.sales[0].state).toBe("ended");
      });

      it("a sale list changed in Medusa's own pages is not written (409)", async () => {
        const container = getContainer();
        const pricing = container.resolve(Modules.PRICING);
        const owner = await staffUser(container, "owner");
        const body = { sale_amount: 4500, starts_at: at(-HOUR), ends_at: at(HOUR) };
        const listId = (await post(body, owner.headers)).data.sale.sales[0].price_list_id;
        // Someone added a second product to it.
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Other camera",
                status: ProductStatus.PUBLISHED,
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
        });
        await batchPriceListPricesWorkflow(container).run({
          input: {
            data: {
              id: listId,
              create: [
                { variant_id: result[0]!.variants[0]!.id, currency_code: "bdt", amount: 2500 },
              ],
              update: [],
              delete: [],
            },
          },
        });
        const before = await pricing.listPrices(
          { price_list_id: [listId] },
          { select: ["id", "amount"] },
        );
        const saved = await post({ ...body, sale_amount: 4000 }, owner.headers);
        expect([saved.status, saved.data.code]).toEqual([409, "sale_list_changed"]);
        const ended = await end(owner.headers);
        expect([ended.status, ended.data.code]).toEqual([409, "sale_list_changed"]);
        const after = await pricing.listPrices(
          { price_list_id: [listId] },
          { select: ["id", "amount"] },
        );
        expect(after).toEqual(before);
        expect(await entries()).toHaveLength(1);
      });

      it("saving and ending wait for the sale's price list, and read it again then", async () => {
        const container = getContainer();
        const pricing = container.resolve(Modules.PRICING);
        const owner = await staffUser(container, "owner");
        const body = { sale_amount: 4500, starts_at: at(-HOUR), ends_at: at(HOUR) };
        const listId = (await post(body, owner.headers)).data.sale.sales[0].price_list_id;
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

        let lock = await holdPriceLock(container, listId);
        const saving = post({ ...body, sale_amount: 4000, flash: { quantity: 5 } }, owner.headers);
        await wait(500);
        expect(await cartPrice()).toBe(4500);
        await lock.release();
        expect((await saving).status).toBe(200);
        expect(await cartPrice()).toBe(4000);

        // The list becomes a campaign's while the end waits: it is not written any more.
        lock = await holdPriceLock(container, listId);
        const ending = end(owner.headers);
        await wait(300);
        await pricing.updatePriceLists([
          { id: listId, metadata: { [CAMPAIGN_KEY]: { type: "percentage", value: 10 } } },
        ]);
        await lock.release();
        expect((await ending).data.code).toBe("sale_list_changed");

        // Ended while a save waits: the save does not touch it, and asks to load it again.
        await pricing.updatePriceLists([{ id: listId, metadata: { [CAMPAIGN_KEY]: null } }]);
        lock = await holdPriceLock(container, listId);
        const late = post(
          {
            ...body,
            expected: {
              price_list_id: listId,
              updated_at: (await get(owner.headers)).data.sale.sales[0].updated_at,
            },
          },
          owner.headers,
        );
        await wait(300);
        await pricing.updatePriceLists([{ id: listId, ends_at: at(-1000) }]);
        await lock.release();
        expect((await late).data.code).toBe("sale_changed");

        // Held for too long: refused, nothing changed.
        await pricing.updatePriceLists([{ id: listId, ends_at: at(HOUR) }]);
        lock = await holdPriceLock(container, listId);
        const busy = await post(body, owner.headers);
        expect([busy.status, busy.data.message]).toEqual([409, PRICES_BUSY_MESSAGE]);
        await lock.release();
        expect(await cartPrice()).toBe(4000);
      });

      it("a sale with a price for one region or group only is not saved (409), but can be ended", async () => {
        const container = getContainer();
        const pricing = container.resolve(Modules.PRICING);
        const owner = await staffUser(getContainer(), "owner");
        const body = { sale_amount: 4500, starts_at: at(-HOUR), ends_at: at(HOUR) };
        const listId = (await post(body, owner.headers)).data.sale.sales[0].price_list_id;
        const [price] = (await pricing.listPrices(
          { price_list_id: [listId] },
          { select: ["id", "price_set_id"] },
        )) as unknown as { id: string; price_set_id: string }[];
        await pricing.updatePriceListPrices([
          {
            price_list_id: listId,
            prices: [{ ...price!, rules: { region_id: "reg_other" } }],
          } as never,
        ]);
        const saved = await post({ ...body, sale_amount: 4000 }, owner.headers);
        expect([saved.status, saved.data.code]).toEqual([409, "sale_list_changed"]);
        expect(await cartPrice()).toBe(5000);

        // Ending it writes no price: also when it is put back, the price keeps its row and its rule.
        const kept = async () => {
          const list = await pricing.retrievePriceList(listId, {
            relations: ["prices", "prices.price_rules"],
          });
          const ended = Boolean(list.ends_at && new Date(list.ends_at) <= new Date());
          const prices = list.prices as unknown as {
            id: string;
            amount: number;
            price_rules: { attribute: string; value: string }[];
          }[];
          return [
            ended,
            ...prices.map((p) => [
              p.id,
              Number(p.amount),
              ...p.price_rules.map((r) => `${r.attribute} ${r.value}`),
            ]),
          ];
        };
        const row = [price!.id, 4500, "region_id reg_other"];
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("db down"));
        try {
          expect((await end(owner.headers)).status).toBeGreaterThanOrEqual(500);
        } finally {
          spy.mockRestore();
        }
        expect(await kept()).toEqual([false, row]);
        expect((await end(owner.headers)).status).toBe(200);
        expect(await kept()).toEqual([true, row]);
        expect((await entries()).map((e) => e.action)).toEqual([
          "price.sale.update",
          "price.sale.end",
        ]);
        await pricing.updatePriceLists([{ id: listId, ends_at: at(HOUR) }]);

        // Sold out: the price is kept aside with its rule.
        await pricing.softDeletePrices([price!.id]);
        await pricing.updatePriceLists([
          {
            id: listId,
            metadata: {
              flash_sold_out: {
                prod_x: [
                  {
                    variant_id: variantId,
                    amount: 4500,
                    currency_code: "bdt",
                    rules: { region_id: "reg_other" },
                  },
                ],
              },
            },
          },
        ]);
        const again = await post({ ...body, sale_amount: 4000 }, owner.headers);
        expect([again.status, again.data.code]).toEqual([409, "sale_list_changed"]);
      });

      it("a campaign's list is never written, also when it says single sale (409)", async () => {
        const pricing = getContainer().resolve(Modules.PRICING);
        const owner = await staffUser(getContainer(), "owner");
        const body = { sale_amount: 4500, starts_at: at(-HOUR), ends_at: at(HOUR) };
        const listId = (await post(body, owner.headers)).data.sale.sales[0].price_list_id;
        await pricing.updatePriceLists([
          { id: listId, metadata: { [CAMPAIGN_KEY]: { type: "percentage", value: 10 } } },
        ]);
        const saved = await post({ ...body, sale_amount: 4000 }, owner.headers);
        expect([saved.status, saved.data.code]).toEqual([409, "sale_list_changed"]);
        const ended = await end(owner.headers);
        expect([ended.status, ended.data.code]).toEqual([409, "sale_list_changed"]);
        const list = await pricing.retrievePriceList(listId, { relations: ["prices"] });
        expect(list.status).toBe("active");
        expect(list.prices!.map((p) => Number(p.amount))).toEqual([4500]);
        expect(await entries()).toHaveLength(1);
      });

      it("a write that fails half way puts the sale back; the price history follows", async () => {
        const container = getContainer();
        const pricing = container.resolve(Modules.PRICING);
        const owner = await staffUser(container, "owner");
        const body = { sale_amount: 4500, starts_at: at(-HOUR), ends_at: at(HOUR) };
        expect((await post(body, owner.headers)).status).toBe(200);
        const spy = jest
          .spyOn(pricing, "addPriceListPrices")
          .mockRejectedValueOnce(new Error("db down"));
        try {
          const res = await post(
            { ...body, sale_amount: 4000, flash: { quantity: 3 } },
            owner.headers,
          );
          expect(res.status).toBeGreaterThanOrEqual(500);
        } finally {
          spy.mockRestore();
        }
        const read = await get(owner.headers);
        expect(read.data.sale.sales).toEqual([
          expect.objectContaining({ state: "current", amount: 4500, flash: null }),
        ]);
        expect(await cartPrice()).toBe(4500);
        expect((await entries()).map((e) => e.action)).toEqual(["price.sale.update"]);

        // The price history has the sale price, then the normal price after the end.
        expect((await end(owner.headers)).status).toBe(200);
        const points = await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .listVariantPricePoints({ variant_id: variantId }, { order: { recorded_at: "ASC" } });
        expect(points.map((p) => Number(p.amount))).toEqual(expect.arrayContaining([4500, 5000]));
        expect(Number(points.at(-1)!.amount)).toBe(5000);
      });

      it("a failed audit write leaves the sale as it was", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const body = { sale_amount: 4500, starts_at: at(-HOUR), ends_at: at(HOUR) };
        expect((await post(body, owner.headers)).status).toBe(200);
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const failOnce = () =>
          jest.spyOn(audit, "createAuditEntries").mockRejectedValueOnce(new Error("db down"));
        const spy = failOnce();
        try {
          const changed = await post({ ...body, sale_amount: 4000 }, owner.headers);
          expect(changed.status).toBeGreaterThanOrEqual(500);
          spy.mockRejectedValueOnce(new Error("db down"));
          const ended = await end(owner.headers);
          expect(ended.status).toBeGreaterThanOrEqual(500);
        } finally {
          spy.mockRestore();
        }
        const read = await get(owner.headers);
        expect(read.data.sale.sales).toEqual([
          expect.objectContaining({ state: "current", amount: 4500 }),
        ]);
        expect(await cartPrice()).toBe(4500);

        // A first sale whose entry fails leaves no list behind.
        const lists = await container.resolve(Modules.PRICING).listPriceLists({});
        await end(owner.headers);
        const again = failOnce();
        try {
          const created = await post(body, owner.headers);
          expect(created.status).toBeGreaterThanOrEqual(500);
        } finally {
          again.mockRestore();
        }
        expect(await container.resolve(Modules.PRICING).listPriceLists({})).toHaveLength(
          lists.length,
        );
      });
    });
  },
});
