import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createCustomerGroupsWorkflow,
  createPriceListsWorkflow,
  createProductsWorkflow,
  createPromotionsWorkflow,
} from "@medusajs/medusa/core-flows";
import { ORDER_NEEDS_COST_VIEW, orderBelowMarginMessage } from "../../src/lib/price-margin-text";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const REASON = "Last piece, box damaged";
const BELOW = [409, "below_margin"];
const HIDDEN = [409, "needs_cost_view"];
const SAVED = [200, undefined];

// The camera: shop price 1500, cost 800, minimum margin 20%, so the lowest price is 1000.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("prices typed on staff orders and order edits", () => {
      type Headers = Record<string, string>;
      let container: MedusaContainer;
      let seeded: SeedStoreResult;
      let camera: string;
      let cable: string; // no cost price
      let owner: Headers;
      let manager: Headers;
      let typist: Headers; // orders and prices.edit, never costs

      const post = (path: string, body: object, headers: Headers) =>
        api.post(path, body, { headers, ...ok });
      const answer = (r: { status: number; data: { code?: string } }) => [r.status, r.data.code];

      async function setMinimum(min_margin_pct: number) {
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const [row] = await settings.listShopSettings({ key: "pricing" });
        if (row) await settings.updateShopSettings({ id: row.id, value: { min_margin_pct } });
        else await settings.createShopSettings({ key: "pricing", value: { min_margin_pct } });
      }
      const extras = () => container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
      async function setCost(cost_amount: number) {
        const [row] = await extras().listVariantCosts({ variant_id: camera });
        await extras().updateVariantCosts({ id: row!.id, cost_amount });
      }

      beforeEach(async () => {
        container = getContainer();
        await seedRoles(container);
        seeded = await seedStore(container, client!);
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: ["Dome camera", "Cable"].map((title) => ({
              title,
              status: ProductStatus.PUBLISHED,
              sales_channels: [{ id: seeded.salesChannelId }],
              options: [{ title: "Default", values: ["Default"] }],
              variants: [
                {
                  title: "Default",
                  sku: title.toUpperCase().replace(" ", "-"),
                  options: { Default: "Default" },
                  manage_inventory: false,
                  prices: [
                    { currency_code: "bdt", amount: 1500 },
                    { currency_code: "bdt", amount: 900, min_quantity: 10 },
                  ],
                },
              ],
            })),
          },
        });
        camera = result.find((p) => p.title === "Dome camera")!.variants[0]!.id;
        cable = result.find((p) => p.title === "Cable")!.variants[0]!.id;
        await extras().createVariantCosts([
          { variant_id: camera, cost_amount: 800, source: "manual" },
        ]);
        await setMinimum(20);
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const role = await rbac.createRoles({
          key: "custom_typist",
          name: { en: "Typist", bn: "Typist" },
          description: { en: "", bn: "" },
          base_role_key: "sales_showroom",
        });
        for (const permission_key of [
          "orders.view",
          "orders.create",
          "orders.edit",
          "prices.view",
          "prices.edit",
          "audit.view",
        ]) {
          await rbac.createRolePermissions({ role_id: role.id, permission_key });
        }
        owner = (await staffUser(container, "owner")).headers;
        manager = (await staffUser(container, "manager")).headers;
        typist = (await staffUser(container, "custom_typist")).headers;
      });

      /** A draft with its edit open. */
      async function draft(extra: object = {}) {
        const made = await post(
          "/admin/draft-orders",
          {
            region_id: seeded.regionId,
            sales_channel_id: seeded.salesChannelId,
            email: "buyer@example.test",
            ...extra,
          },
          owner,
        );
        expect(made.status).toBe(200);
        const id = made.data.draft_order.id as string;
        const edit = `/admin/draft-orders/${id}/edit`;
        expect((await post(edit, {}, owner)).status).toBe(200);
        return { id, edit };
      }
      const item = (unit_price?: number, quantity = 1, variant_id = camera) => ({
        items: [{ variant_id, quantity, ...(unit_price === undefined ? {} : { unit_price }) }],
      });
      async function saved(id: string) {
        const order = await container
          .resolve(Modules.ORDER)
          .retrieveOrder(id, { relations: ["items"] });
        return order.items!.map((i) => ({
          id: i.id,
          quantity: Number(i.quantity),
          unit_price: Number(i.unit_price),
        }));
      }
      /** A draft saved with one camera line by the Owner, its next edit open. */
      async function agreed(unit_price: number | undefined, quantity = 1) {
        const { id, edit } = await draft();
        expect((await post(`${edit}/items`, item(unit_price, quantity), owner)).status).toBe(200);
        const done = await post(`${edit}/confirm`, { below_margin_reason: REASON }, owner);
        expect(answer(done)).toEqual(SAVED);
        expect((await post(edit, {}, owner)).status).toBe(200);
        const [line] = await saved(id);
        return { id, edit, line: `${edit}/items/item/${line!.id}` };
      }
      /** The newest entry of an order with this action; core writes are audited after the answer. */
      async function entry(entity_id: string, count = 1) {
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        for (let i = 0; i < 100; i++) {
          const rows = (
            await audit.listAuditEntries({ entity_id }, { order: { created_at: "DESC" } })
          ).filter((e) => e.action.endsWith(".confirm"));
          if (rows.length >= count) return rows[0]!.after as Record<string, unknown>;
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error("no confirm entry");
      }
      async function promotion(value: number, extra: object = {}) {
        await createPromotionsWorkflow(container).run({
          input: {
            promotionsData: [
              {
                code: `OFF${value}`,
                type: "standard",
                status: "active",
                is_automatic: true,
                application_method: {
                  type: "percentage",
                  target_type: "items",
                  allocation: "across",
                  currency_code: "bdt",
                  value,
                  ...extra,
                },
              } as never,
            ],
          },
        });
      }

      it("a typed price: refused while typing, the Owner goes on and gives the reason at Confirm", async () => {
        const { id, edit } = await draft();
        const low = await post(`${edit}/items`, item(999), manager);
        expect(answer(low)).toEqual(BELOW);
        expect(low.data.message).toBe(orderBelowMarginMessage("Dome camera (DOME-CAMERA)"));
        expect(low.data.lines).toEqual([
          { name: "Dome camera (DOME-CAMERA)", quantity: 1, price: 999, lowest_price: 1000 },
        ]);
        expect(answer(await post(`${edit}/items`, item(999), owner))).toEqual(SAVED);

        const confirm = `${edit}/confirm`;
        expect(answer(await post(confirm, {}, owner))).toEqual(BELOW);
        expect(answer(await post(confirm, {}, manager))).toEqual(BELOW);
        const withReason = { below_margin_reason: REASON };
        expect((await post(confirm, withReason, manager)).status).toBe(403);
        expect((await post(confirm, { below_margin_reason: " a " }, owner)).status).toBe(400);
        const long = { below_margin_reason: "x".repeat(501) };
        expect((await post(confirm, long, owner)).status).toBe(400);
        const nul = { below_margin_reason: "Old\0stock" };
        expect((await post(confirm, nul, owner)).status).toBe(400);
        expect(await saved(id)).toEqual([]);

        expect(answer(await post(confirm, withReason, owner))).toEqual(SAVED);
        const [line] = await saved(id);
        expect(line).toMatchObject({ quantity: 1, unit_price: 999 });
        expect(await entry(id)).toMatchObject({
          below_margin_reason: REASON,
          typed_prices: [
            {
              item_id: line!.id,
              variant_id: camera,
              quantity: 1,
              was: 1500,
              now: 999,
              paid_each: 999,
            },
          ],
        });
      });

      it("a price at the limit, above it, or on a product without a cost: as before", async () => {
        const { id, edit } = await draft();
        for (const body of [
          item(1000),
          item(1, 1, cable),
          item(1500),
          { items: [{ title: "Installation", quantity: 1, unit_price: 0 }] },
        ]) {
          expect(answer(await post(`${edit}/items`, body, manager))).toEqual(SAVED);
        }
        expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(SAVED);
        const after = await entry(id);
        expect(after).not.toHaveProperty("below_margin_reason");
        expect(JSON.stringify(after)).toContain('"now":1000');
      });

      it.each([
        [0, 799, 800],
        [null, 799, 800],
      ])("a minimum of %s: the cost itself is the limit", async (minimum, low, fine) => {
        if (minimum === null) {
          const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
          const rows = await settings.listShopSettings({ key: "pricing" });
          await settings.deleteShopSettings(rows.map((r) => r.id));
        } else await setMinimum(minimum);
        const { edit } = await draft();
        expect(answer(await post(`${edit}/items`, item(low), manager))).toEqual(BELOW);
        expect(answer(await post(`${edit}/items`, item(0), manager))).toEqual(BELOW);
        expect(answer(await post(`${edit}/items`, item(fine), manager))).toEqual(SAVED);
        expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(SAVED);
      });

      it("after a refused Confirm the edit goes on, also when Medusa's Save requested it", async () => {
        const { id, edit } = await draft();
        await post(`${edit}/items`, item(700), owner);
        expect((await post(`${edit}/request`, {}, owner)).status).toBe(200);
        expect(answer(await post(`${edit}/confirm`, {}, owner))).toEqual(BELOW);
        const shown = await api.get(`/admin/orders/${id}/preview`, { headers: owner, ...ok });
        const pending = shown.data.order.items[0];
        const action = pending.actions.find((a: { action: string }) => a.action === "ITEM_ADD");
        const path = `${edit}/items/${action.id}`;
        expect(answer(await post(path, { quantity: 1, unit_price: 999 }, manager))).toEqual(BELOW);
        const higher = await post(path, { quantity: 1, unit_price: 1200 }, manager);
        expect(answer(higher)).toEqual(SAVED);
        expect((await post(`${edit}/request`, {}, owner)).status).toBe(200);
        expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(SAVED);
        expect(await saved(id)).toMatchObject([{ unit_price: 1200 }]);
      });

      it("a line agreed earlier: left alone it never stops an edit; lower or more of it does", async () => {
        const { id, edit, line } = await agreed(900, 2);
        await setCost(850); // dearer meanwhile
        expect(answer(await post(`${edit}/items`, item(1500, 1, cable), manager))).toEqual(SAVED);
        expect(answer(await post(line, { quantity: 3 }, manager))).toEqual(BELOW);
        expect(answer(await post(line, { quantity: 2, unit_price: 899 }, manager))).toEqual(BELOW);
        expect(answer(await post(line, { quantity: 2, unit_price: 900 }, manager))).toEqual(SAVED);
        expect(answer(await post(line, { quantity: 1, unit_price: 900 }, manager))).toEqual(SAVED);
        expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(SAVED);
        expect(await saved(id)).toContainEqual(
          expect.objectContaining({ quantity: 1, unit_price: 900 }),
        );
      });

      it("a cost that rises between typing and Confirm: Confirm decides", async () => {
        const { edit } = await draft();
        expect(answer(await post(`${edit}/items`, item(1000), manager))).toEqual(SAVED);
        await setCost(801);
        expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(BELOW);
      });

      it("an automatic promotion on top of a typed price counts, on the shop's own price it does not", async () => {
        await promotion(40);
        const own = await draft();
        expect(answer(await post(`${own.edit}/items`, item(), manager))).toEqual(SAVED);
        expect(answer(await post(`${own.edit}/confirm`, {}, manager))).toEqual(SAVED);

        const typed = await draft();
        expect(answer(await post(`${typed.edit}/items`, item(1400), manager))).toEqual(SAVED);
        const refused = await post(`${typed.edit}/confirm`, {}, manager);
        expect(answer(refused)).toEqual(BELOW);
        expect(refused.data.lines).toMatchObject([{ price: 840, lowest_price: 1000 }]);
      });

      it("a discount spread over pieces is compared for the whole line", async () => {
        await promotion(100, { type: "fixed" });
        // 3 × 1033.34 − 100 = 3000.02, and 3 × 1033.33 − 100 = 2999.99: the limit is 3000.
        for (const [price, result] of [
          [1033.34, SAVED],
          [1033.33, BELOW],
        ] as const) {
          const { edit } = await draft();
          expect(answer(await post(`${edit}/items`, item(price, 3), manager))).toEqual(SAVED);
          expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(result);
        }
      });

      it("group, quantity and deal prices are the shop's own", async () => {
        const customer = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: "dealer@example.test" });
        const { result: groups } = await createCustomerGroupsWorkflow(container).run({
          input: { customersData: [{ name: "Dealers" }] },
        });
        await container
          .resolve(Modules.CUSTOMER)
          .addCustomerToGroup({ customer_id: customer.id, customer_group_id: groups[0]!.id });
        const list = (title: string, variant_id: string, amount: number, rules?: object) =>
          createPriceListsWorkflow(container).run({
            input: {
              price_lists_data: [
                {
                  title,
                  description: title,
                  status: "active" as never,
                  ...(rules ? { rules: rules as never } : {}),
                  prices: [{ variant_id, currency_code: "bdt", amount }],
                },
              ],
            },
          });
        await list("Dealers", camera, 950, { "customer.groups.id": [groups[0]!.id] });

        const dealer = await draft({ customer_id: customer.id, email: customer.email });
        for (const headers of [manager, typist]) {
          expect(answer(await post(`${dealer.edit}/items`, item(950), headers))).toEqual(SAVED);
        }
        expect(answer(await post(`${dealer.edit}/items`, item(949), manager))).toEqual(BELOW);
        expect(answer(await post(`${dealer.edit}/confirm`, {}, manager))).toEqual(SAVED);

        const guest = await draft();
        expect(answer(await post(`${guest.edit}/items`, item(950), manager))).toEqual(BELOW);
        expect(answer(await post(`${guest.edit}/items`, item(900, 9), manager))).toEqual(BELOW);
        expect(answer(await post(`${guest.edit}/items`, item(900, 10), manager))).toEqual(SAVED);
        await list("Deal", camera, 980);
        expect(answer(await post(`${guest.edit}/items`, item(980), manager))).toEqual(SAVED);
        expect(answer(await post(`${guest.edit}/confirm`, {}, manager))).toEqual(SAVED);
      });

      it("without cost.view one answer for every lower price, and no reason in the log", async () => {
        const { id, edit } = await draft();
        const [low, high] = [
          await post(`${edit}/items`, item(1), typist),
          await post(`${edit}/items`, item(1499), typist),
        ];
        expect(answer(low)).toEqual(HIDDEN);
        expect(low.data).toEqual({
          type: "not_allowed",
          code: "needs_cost_view",
          message: ORDER_NEEDS_COST_VIEW,
        });
        expect(high.data).toEqual(low.data);
        expect(answer(await post(`${edit}/items`, item(1600), typist))).toEqual(SAVED);
        expect(answer(await post(`${edit}/items`, item(1, 1, cable), typist))).toEqual(SAVED);
        expect((await post(`${edit}/items`, item(700), owner)).status).toBe(200);
        expect((await post(`${edit}/confirm`, {}, typist)).data).toEqual(low.data);
        await post(`${edit}/confirm`, { below_margin_reason: REASON }, owner);
        await entry(id);
        const log = await api.get(`/admin/audit?entity_id=${id}`, { headers: typist, ...ok });
        expect(log.status).toBe(200);
        expect(JSON.stringify(log.data)).toContain('"now":700');
        expect(JSON.stringify(log.data)).not.toContain(REASON);
      });

      it("two people confirm at once: one line, one entry", async () => {
        const { id, edit } = await draft();
        await post(`${edit}/items`, item(700), owner);
        const both = await Promise.all([
          post(`${edit}/confirm`, { below_margin_reason: REASON }, owner),
          post(`${edit}/confirm`, { below_margin_reason: REASON }, owner),
        ]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(await saved(id)).toMatchObject([{ quantity: 1, unit_price: 700 }]);
      });

      it("an item changed while a Confirm runs is never saved unchecked", async () => {
        for (let i = 0; i < 5; i++) {
          const { id, edit } = await draft();
          await post(`${edit}/items`, item(1200), owner);
          const shown = await api.get(`/admin/orders/${id}/preview`, { headers: owner, ...ok });
          const action = shown.data.order.items[0].actions[0].id;
          await Promise.all([
            post(`${edit}/confirm`, {}, manager),
            post(`${edit}/items/${action}`, { quantity: 1, unit_price: 700 }, owner),
          ]);
          expect((await saved(id)).filter((l) => l.unit_price < 1000)).toEqual([]);
        }
      });

      const made = (items: object[], extra: object = {}) => ({
        region_id: seeded.regionId,
        sales_channel_id: seeded.salesChannelId,
        email: "buyer@example.test",
        items,
        ...extra,
      });
      it("a draft made with its items in one request is checked with its promotions, and undone", async () => {
        await promotion(10);
        const count = async () =>
          (
            await container
              .resolve(Modules.ORDER)
              .listAndCountOrders({ is_draft_order: true } as never)
          )[1];
        const lines = async () =>
          (await container.resolve(Modules.ORDER).listOrderLineItems({}, { take: null })).length;
        const path = "/admin/draft-orders";
        // 1100 − 10% = 990.
        const low = made(item(1100).items);
        const refused = await post(path, low, manager);
        expect(refused.status).toBe(400);
        expect(refused.data.message).toBe(orderBelowMarginMessage("Dome camera (DOME-CAMERA)"));
        expect((await post(path, low, typist)).data.message).toBe(ORDER_NEEDS_COST_VIEW);
        expect((await post(path, low, owner)).status).toBe(400);
        for (const unit_price of ["700", { value: "700", precision: 20 }]) {
          const other = made([{ variant_id: camera, quantity: 1, unit_price }]);
          expect((await post(path, other, manager)).data.message).toBe(refused.data.message);
        }
        const withReason = { ...low, below_margin_reason: REASON };
        expect((await post(path, withReason, manager)).status).toBe(403);
        const forged = {
          ...low,
          additional_data: { price_check: { sees_cost: true, reason: true } },
        };
        expect((await post(path, forged, manager)).status).toBe(400);
        expect([await count(), await lines()]).toEqual([0, 0]);

        expect((await post(path, withReason, owner)).status).toBe(200);
        expect((await post(path, made(item(1200).items), manager)).status).toBe(200);
        expect((await post(path, made(item().items), typist)).status).toBe(200);
        expect([await count(), await lines()]).toEqual([3, 3]);
      });

      /** A real order with one camera at the shop's price. */
      async function order() {
        const { id, edit } = await draft();
        await post(`${edit}/items`, item(), owner);
        await post(`${edit}/confirm`, {}, owner);
        await container.resolve(Modules.ORDER).updateOrders(id, {
          is_draft_order: false,
          status: "pending",
        } as never);
        const [line] = await saved(id);
        return { id, line: line!.id };
      }

      it("an order edit: the same, for a new item and a changed one", async () => {
        const { id, line } = await order();
        const edit = `/admin/order-edits/${id}`;
        expect((await post("/admin/order-edits", { order_id: id }, owner)).status).toBe(200);
        const change = `${edit}/items/item/${line}`;
        expect(answer(await post(`${edit}/items`, item(999), manager))).toEqual(BELOW);
        const lower = { quantity: 1, unit_price: 999 };
        expect(answer(await post(change, lower, manager))).toEqual(BELOW);
        expect(answer(await post(change, lower, typist))).toEqual(HIDDEN);
        expect(answer(await post(change, { quantity: 2 }, manager))).toEqual(SAVED);
        expect(answer(await post(change, lower, owner))).toEqual(SAVED);
        expect((await post(`${edit}/request`, {}, owner)).status).toBe(200);
        expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(BELOW);
        expect(answer(await post(`${edit}/confirm`, {}, owner))).toEqual(BELOW);
        const done = await post(`${edit}/confirm`, { below_margin_reason: REASON }, owner);
        expect(answer(done)).toEqual(SAVED);
        expect(await saved(id)).toMatchObject([{ unit_price: 999 }]);
        expect(await entry(id, 2)).toMatchObject({
          below_margin_reason: REASON,
          typed_prices: [{ item_id: line, was: 1500, now: 999 }],
        });
      });

      it("claims and exchanges: an item for nothing stays possible", async () => {
        for (const [path, out] of [
          ["/admin/claims", "outbound/items"],
          ["/admin/exchanges", "outbound/items"],
        ] as const) {
          const { id } = await order();
          const body = { order_id: id, ...(path === "/admin/claims" ? { type: "replace" } : {}) };
          const begun = await post(path, body, owner);
          expect(begun.status).toBe(200);
          const started = (begun.data.claim ?? begun.data.exchange).id as string;
          const free = await post(`${path}/${started}/${out}`, item(0), owner);
          expect([path, ...answer(free)]).toEqual([path, ...SAVED]);
        }
      });
    });
  },
});
