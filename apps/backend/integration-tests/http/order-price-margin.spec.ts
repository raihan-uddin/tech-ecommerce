import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createCustomerGroupsWorkflow,
  createPriceListsWorkflow,
  createProductsWorkflow,
  createPromotionsWorkflow,
} from "@medusajs/medusa/core-flows";
import {
  BELOW_ZERO,
  FEWER_PIECES,
  MORE_PIECES,
  NOT_AN_AMOUNT,
  NOT_CONVERTED,
  ORDER_NEEDS_COST_VIEW,
  OTHER_CURRENCY,
  orderBelowMarginMessage,
} from "../../src/lib/price-margin-text";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { DELIVERY_DHAKA, seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { placeOrder } from "../helpers/checkout";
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

      it("control characters in the reason are logged as spaces", async () => {
        const { id, edit } = await draft();
        await post(`${edit}/items`, item(999), owner);
        const given = `Old${"\u0001".repeat(400)}stock`;
        const done = await post(`${edit}/confirm`, { below_margin_reason: given }, owner);
        expect(answer(done)).toEqual(SAVED);
        expect(await entry(id)).toMatchObject({
          below_margin_reason: `Old${" ".repeat(400)}stock`,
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

      describe("amounts below 0", () => {
        const ZERO = [400, BELOW_ZERO];
        const said = (r: { status: number; data: { message?: string } }) => [
          r.status,
          r.data.message,
        ];
        const fee = { title: "Installation", quantity: 1, unit_price: 500 };
        let option: string;
        beforeEach(async () => {
          const [found] = await container.resolve(Modules.FULFILLMENT).listShippingOptions({});
          option = found!.id;
        });
        const sql = (query: string, values: unknown[]) =>
          container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(query, values as never);
        const raw = (amount: number) => JSON.stringify({ value: String(amount), precision: 20 });
        /** As an earlier version could leave them. */
        async function rewriteItem(line: string, amount: number) {
          const values = [amount, raw(amount), line];
          await sql("update order_line_item set unit_price=?, raw_unit_price=? where id=?", values);
          await sql("update order_item set unit_price=?, raw_unit_price=? where item_id=?", values);
          await sql(
            "update order_change_action set details = details || jsonb_build_object('unit_price', ?::numeric) where details->>'reference_id'=? and action='ITEM_ADD'",
            [amount, line],
          );
        }
        async function rewriteDelivery(method: string, amount: number) {
          const values = [amount, raw(amount), method];
          await sql("update order_shipping_method set amount=?, raw_amount=? where id=?", values);
          await sql(
            "update order_change_action set amount=?, raw_amount=? where reference_id=?",
            values,
          );
        }
        const shown = async (id: string) =>
          (await api.get(`/admin/orders/${id}/preview`, { headers: owner, ...ok })).data.order as {
            items: { id: string; title: string; actions?: { id: string; action: string }[] }[];
            shipping_methods: { id: string; actions?: { id: string; action: string }[] }[];
          };
        const typedItem = async (id: string) =>
          (await shown(id)).items.find((i) => i.title === fee.title)!;
        const delivery = async (id: string) => (await shown(id)).shipping_methods[0]!;
        const everyone = async (path: string, body: object) => {
          for (const headers of [owner, manager, typist]) {
            expect([path, ...said(await post(path, body, headers))]).toEqual([path, ...ZERO]);
          }
        };

        it("a draft: on every route, for everyone; 0 stays possible", async () => {
          const { id, edit } = await draft();
          await everyone(`${edit}/items`, { items: [{ ...fee, unit_price: -900 }] });
          await everyone(`${edit}/items`, { items: [fee, { ...fee, quantity: -1 }] });
          await everyone(`${edit}/items`, item(-1));
          await everyone(`${edit}/items`, item(undefined, -1));
          expect((await post(`${edit}/items`, { items: [fee] }, manager)).status).toBe(200);
          const line = await typedItem(id);
          const action = line.actions!.find((a) => a.action === "ITEM_ADD")!.id;
          await everyone(`${edit}/items/${action}`, { quantity: 1, unit_price: -900 });
          await everyone(`${edit}/items/${action}`, { quantity: -1 });

          const delivered = { shipping_option_id: option };
          const methods = `${edit}/shipping-methods`;
          await everyone(methods, { ...delivered, custom_amount: -900 });
          const free = { ...delivered, custom_amount: 0 };
          expect((await post(methods, free, manager)).status).toBe(200);
          const pending = (await delivery(id)).actions!.find(
            (a) => a.action === "SHIPPING_ADD",
          )!.id;
          await everyone(`${methods}/${pending}`, { ...delivered, custom_amount: -900 });
          const zero = { quantity: 1, unit_price: 0 };
          expect((await post(`${edit}/items/${action}`, zero, manager)).status).toBe(200);
          expect(said(await post(`${edit}/confirm`, {}, manager))).toEqual([200, undefined]);

          // The same lines, now saved.
          expect((await post(edit, {}, owner)).status).toBe(200);
          const saved = `${edit}/items/item/${line.id}`;
          await everyone(saved, { quantity: 1, unit_price: -900 });
          const method = `${methods}/method/${(await delivery(id)).id}`;
          await everyone(method, { ...delivered, custom_amount: -900 });
        });

        it("an order edit: on every route, for everyone", async () => {
          const { id, line } = await order();
          const edit = `/admin/order-edits/${id}`;
          await post("/admin/order-edits", { order_id: id }, owner);
          await everyone(`${edit}/items`, item(-1));
          await everyone(`${edit}/items/item/${line}`, { quantity: 1, unit_price: -900 });
          expect((await post(`${edit}/items`, item(1500, 1, cable), manager)).status).toBe(200);
          const action = (await shown(id)).items.find((i) => i.title === "Cable")!.actions![0]!.id;
          await everyone(`${edit}/items/${action}`, { unit_price: -1 });
          const method = { shipping_option_id: option };
          await everyone(`${edit}/shipping-method`, { ...method, custom_amount: -200 });
          expect((await post(`${edit}/shipping-method`, method, manager)).status).toBe(200);
          const pending = (await delivery(id)).actions![0]!.id;
          await everyone(`${edit}/shipping-method/${pending}`, { custom_amount: -200 });
          expect(said(await post(`${edit}/confirm`, {}, manager))).toEqual([200, undefined]);
        });

        it("a draft made in one request: no amount below 0, no other currency, only numbers", async () => {
          const path = "/admin/draft-orders";
          const minus = [-900, "-900", { value: "-900", precision: 20 }];
          const sent = (amount: unknown) => ({
            shipping_methods: [{ name: "Home", shipping_option_id: option, amount }],
          });
          for (const amount of minus) {
            await everyone(path, made([{ ...fee, unit_price: amount }]));
            await everyone(path, made([], sent(amount)));
          }
          await everyone(path, made([{ ...fee, quantity: -1 }]));
          for (const amount of ["", "abc", " 5", "0x10", "Infinity"]) {
            for (const body of [
              made([{ ...fee, unit_price: amount }]),
              made([{ variant_id: camera, quantity: 1, unit_price: amount }]),
              made([], sent(amount)),
            ]) {
              expect(said(await post(path, body, manager))).toEqual([400, NOT_AN_AMOUNT]);
            }
          }
          const regions = container.resolve(Modules.REGION);
          const abroad = await regions.createRegions({ name: "Abroad", currency_code: "usd" });
          for (const extra of [{ currency_code: "usd" }, { region_id: abroad.id }]) {
            for (const items of [[], item(1200).items]) {
              const other = await post(path, made(items, extra), owner);
              expect(said(other)).toEqual([400, OTHER_CURRENCY]);
            }
          }
          expect(await container.resolve(Modules.ORDER).listOrders({})).toEqual([]);
          const fine = made([{ ...fee, unit_price: "0" }], { ...sent("0"), currency_code: "BDT" });
          expect(said(await post(path, fine, manager))).toEqual([200, undefined]);
        });

        it("a draft that already has one: Confirm waits until it is taken out", async () => {
          const { id, edit } = await draft();
          await post(`${edit}/items`, { items: [fee] }, owner);
          await post(`${edit}/shipping-methods`, { shipping_option_id: option }, owner);
          await post(`${edit}/confirm`, {}, owner);
          const line = (await typedItem(id)).id;
          const method = (await delivery(id)).id;
          await rewriteItem(line, -900);
          await rewriteDelivery(method, -50);

          await post(edit, {}, owner);
          expect((await post(`${edit}/items`, item(1500), manager)).status).toBe(200);
          const confirm = () => post(`${edit}/confirm`, {}, owner);
          expect(said(await confirm())).toEqual(ZERO);
          // Medusa's page sends the price along.
          const out = { quantity: 0, unit_price: -900 };
          expect((await post(`${edit}/items/item/${line}`, out, manager)).status).toBe(200);
          expect(said(await confirm())).toEqual(ZERO);
          const removed = await api.delete(`${edit}/shipping-methods/method/${method}`, {
            headers: manager,
            ...ok,
          });
          expect(removed.status).toBe(200);
          expect(said(await confirm())).toEqual([200, undefined]);
          expect((await saved(id)).filter((l) => l.quantity && l.unit_price < 0)).toEqual([]);
        });

        it("a draft that already has one is not made an order, for anybody, until it is out", async () => {
          const REFUSED = [400, NOT_CONVERTED];
          const begin = async () => {
            const { id, edit } = await draft();
            await post(`${edit}/items`, { items: [fee, ...item().items] }, owner);
            await post(`${edit}/shipping-methods`, { shipping_option_id: option }, owner);
            await post(`${edit}/confirm`, {}, owner);
            await post(
              `/admin/draft-orders/${id}/payment-method`,
              { payment_method: "cod" },
              owner,
            );
            return { id, edit, line: (await typedItem(id)).id, method: (await delivery(id)).id };
          };
          const convert = (id: string, headers = owner) =>
            post(`/admin/draft-orders/${id}/convert-to-order`, {}, headers);
          const isDraft = async (id: string) => {
            const order = await container.resolve(Modules.ORDER).retrieveOrder(id);
            return (order as unknown as { is_draft_order: boolean }).is_draft_order;
          };

          const first = await begin();
          await rewriteItem(first.line, -900);
          for (const headers of [owner, manager, typist]) {
            expect(said(await convert(first.id, headers))).toEqual(REFUSED);
          }
          // Nothing else turns it into an order either.
          await post(`/admin/orders/${first.id}/complete`, {}, owner);
          await post(`/admin/orders/${first.id}/archive`, { order_id: first.id }, owner);
          await post(
            `/admin/orders/${first.id}/fulfillments`,
            { items: [{ id: first.line, quantity: 1 }] },
            owner,
          );
          expect(await isDraft(first.id)).toBe(true);

          const second = await begin();
          await sql("update order_item set quantity=-1, raw_quantity=? where item_id=?", [
            raw(-1),
            second.line,
          ]);
          expect(said(await convert(second.id))).toEqual(REFUSED);

          const third = await begin();
          await rewriteDelivery(third.method, -50);
          expect(said(await convert(third.id))).toEqual(REFUSED);
          await rewriteDelivery(third.method, 0);
          await rewriteItem(third.line, -900);
          await post(third.edit, {}, owner);
          const out = { quantity: 0, unit_price: -900 };
          await post(`${third.edit}/items/item/${third.line}`, out, manager);
          expect(said(await post(`${third.edit}/confirm`, {}, manager))).toEqual([200, undefined]);
          expect(said(await convert(third.id, manager))).toEqual([200, undefined]);
          expect(await isDraft(third.id)).toBe(false);
        });

        it("an open order edit: one typed earlier is refused at Confirm, until it is taken out", async () => {
          const { id } = await order();
          const edit = `/admin/order-edits/${id}`;
          await post("/admin/order-edits", { order_id: id }, owner);
          await post(`${edit}/items`, item(1500, 1, cable), owner);
          await post(`${edit}/shipping-method`, { shipping_option_id: option }, owner);
          const line = (await shown(id)).items.find((i) => i.title === "Cable")!;
          const method = await delivery(id);
          await rewriteItem(line.id, -900);
          await rewriteDelivery(method.id, -200);
          const confirm = () => post(`${edit}/confirm`, {}, owner);
          expect(said(await confirm())).toEqual(ZERO);
          const take = async (path: string) =>
            expect((await api.delete(path, { headers: manager, ...ok })).status).toBe(200);
          await take(`${edit}/items/${line.actions![0]!.id}`);
          expect(said(await confirm())).toEqual(ZERO);
          await take(`${edit}/shipping-method/${method.actions![0]!.id}`);
          await post(`${edit}/items`, item(1500, 1, cable), owner);
          expect(said(await confirm())).toEqual([200, undefined]);
        });

        it("a placed order that already has one: editable while it stays as it is", async () => {
          const { id, edit: first } = await draft();
          await post(`${first}/items`, { items: [fee, ...item().items] }, owner);
          await post(`${first}/shipping-methods`, { shipping_option_id: option }, owner);
          await post(`${first}/confirm`, {}, owner);
          await container
            .resolve(Modules.ORDER)
            .updateOrders(id, { is_draft_order: false, status: "pending" } as never);
          const line = (await typedItem(id)).id;
          await rewriteItem(line, -900);
          await rewriteDelivery((await delivery(id)).id, -50);

          const edit = `/admin/order-edits/${id}`;
          const change = `${edit}/items/item/${line}`;
          const begin = () => post("/admin/order-edits", { order_id: id }, owner);
          await begin();
          await post(`${edit}/items`, item(1500, 1, cable), manager);
          const same = { quantity: 1, unit_price: -900 };
          expect((await post(change, same, manager)).status).toBe(200);
          for (const body of [{ quantity: 2 }, { quantity: 1, unit_price: -901 }]) {
            await everyone(change, body);
          }
          expect(said(await post(`${edit}/confirm`, {}, manager))).toEqual([200, undefined]);

          await begin();
          expect((await post(change, { quantity: 0 }, manager)).status).toBe(200);
          expect(said(await post(`${edit}/confirm`, {}, manager))).toEqual([200, undefined]);
        });
      });

      it("fewer pieces of a website order with a coupon: nobody typed a price", async () => {
        await promotion(600, { type: "fixed" });
        const { result: deal } = await createPriceListsWorkflow(container).run({
          input: {
            price_lists_data: [
              {
                title: "Deal",
                description: "Deal",
                status: "active" as never,
                prices: [{ variant_id: camera, currency_code: "bdt", amount: 1100 }],
              },
            ],
          },
        });
        const {
          order: { id },
        } = await placeOrder(api as never, container, {
          option: DELIVERY_DHAKA,
          provider: "pp_system_default",
          variantId: camera,
          quantity: 3,
        });
        expect(await saved(id)).toMatchObject([{ quantity: 3, unit_price: 1100 }]);
        await container.resolve(Modules.PRICING).deletePriceLists(deal.map((d) => d.id));
        const edit = `/admin/order-edits/${id}`;
        const [line] = await saved(id);
        const change = `${edit}/items/item/${line!.id}`;
        for (const body of [{ quantity: 2 }, { quantity: 1, unit_price: 1100 }]) {
          await post("/admin/order-edits", { order_id: id }, manager);
          expect(answer(await post(change, body, manager))).toEqual(SAVED);
          expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(SAVED);
        }
        // A price typed on it later counts from then on.
        await post("/admin/order-edits", { order_id: id }, owner);
        await post(change, { quantity: 1, unit_price: 1090 }, owner);
        expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(BELOW);
      });

      it("fewer pieces at a typed price with a fixed coupon: still looked at", async () => {
        await promotion(600, { type: "fixed" });
        const { id, edit, line } = await agreed(1100, 9);
        expect(answer(await post(line, { quantity: 1, unit_price: 1100 }, manager))).toEqual(SAVED);
        expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(BELOW);
        await api.delete(edit, { headers: owner });
        await container
          .resolve(Modules.ORDER)
          .updateOrders(id, { is_draft_order: false, status: "pending" } as never);
        await post("/admin/order-edits", { order_id: id }, owner);
        const placed = `/admin/order-edits/${id}`;
        const change = `${placed}/items/item/${line.split("/").pop()}`;
        expect(answer(await post(change, { quantity: 1 }, manager))).toEqual(SAVED);
        expect(answer(await post(`${placed}/confirm`, {}, manager))).toEqual(BELOW);
      });

      it("one taka of rounding is let through once, not at each of ten edits", async () => {
        await promotion(76, { type: "fixed" });
        const { edit, line, id } = await agreed(1000);
        const promotions = container.resolve(Modules.PROMOTION);
        const [found] = await promotions.listPromotions(
          { code: ["OFF76"] },
          { relations: ["application_method"] },
        );
        const paid = async () => {
          const order = await container
            .resolve(Modules.ORDER)
            .retrieveOrder(id, { relations: ["items", "items.adjustments"] });
          return order.items![0]!.adjustments!.map((a) => Number(a.amount));
        };
        expect(await paid()).toEqual([76]);
        const results = [];
        for (let n = 1; n <= 10; n++) {
          await promotions.updatePromotions({
            id: found!.id,
            application_method: { id: found!.application_method!.id, value: 76 + n },
          } as never);
          await post(line, { quantity: 1, unit_price: 1000 }, manager);
          results.push((await post(`${edit}/confirm`, {}, manager)).status);
          if (results.at(-1) !== 200) await api.delete(edit, { headers: owner });
          await post(edit, {}, owner);
        }
        expect(results).toEqual([200, ...Array(9).fill(409)]);
        expect(await paid()).toEqual([77]);
        // The Owner may go on; the line left alone is then no reason to stop.
        await post(line, { quantity: 1, unit_price: 1000 }, owner);
        const confirm = `${edit}/confirm`;
        expect(answer(await post(confirm, { below_margin_reason: REASON }, owner))).toEqual(SAVED);
        expect(await paid()).toEqual([86]);
        await post(edit, {}, owner);
        await post(`${edit}/items`, item(1500, 1, cable), manager);
        expect(answer(await post(confirm, {}, manager))).toEqual(SAVED);
      });

      it("more pieces at an earlier price: the answer says how, and only then", async () => {
        const { id, edit, line } = await agreed(900);
        const more = { quantity: 2, unit_price: 900 };
        const [low, hidden] = [await post(line, more, manager), await post(line, more, typist)];
        expect(low.data.message).toBe(
          `${orderBelowMarginMessage("Dome camera (DOME-CAMERA)")} ${MORE_PIECES}`,
        );
        expect(hidden.data.message).toBe(`${ORDER_NEEDS_COST_VIEW} ${MORE_PIECES}`);
        const lower = await post(line, { quantity: 2, unit_price: 890 }, manager);
        expect(lower.data.message).not.toContain(MORE_PIECES);
        expect(answer(await post(`${edit}/items`, item(), typist))).toEqual(SAVED);
        expect(answer(await post(`${edit}/confirm`, {}, typist))).toEqual(SAVED);
        expect((await saved(id)).map((l) => l.unit_price).sort()).toEqual([1500, 900]);
      });

      it("fewer pieces at a bulk price: the answer says how, and that way works", async () => {
        const { id, edit, line } = await agreed(undefined, 10);
        const nine = { quantity: 9 };
        const hidden = await post(line, nine, typist);
        expect(answer(hidden)).toEqual(HIDDEN);
        expect(hidden.data.message).toBe(`${ORDER_NEEDS_COST_VIEW} ${FEWER_PIECES}`);
        expect((await post(line, nine, manager)).data.message).toBe(
          `${orderBelowMarginMessage("Dome camera (DOME-CAMERA)")} ${FEWER_PIECES}`,
        );
        // A lower price typed with it is the cause then.
        const typed = await post(line, { quantity: 9, unit_price: 890 }, typist);
        expect(typed.data.message).toBe(ORDER_NEEDS_COST_VIEW);

        expect(answer(await post(line, { quantity: 0 }, typist))).toEqual(SAVED);
        expect(answer(await post(`${edit}/items`, item(undefined, 9), typist))).toEqual(SAVED);
        expect(answer(await post(`${edit}/confirm`, {}, typist))).toEqual(SAVED);
        expect((await saved(id)).filter((l) => l.quantity)).toMatchObject([
          { quantity: 9, unit_price: 1500 },
        ]);
      });

      it("more pieces of one item and fewer of another in one edit: both ways are named", async () => {
        const { id, edit } = await draft();
        await post(`${edit}/items`, item(undefined, 10), owner);
        await post(`${edit}/items`, item(900, 1), owner);
        await post(`${edit}/confirm`, { below_margin_reason: REASON }, owner);
        await post(edit, {}, owner);
        for (const l of await saved(id)) {
          const quantity = l.quantity === 10 ? 9 : 2;
          expect(answer(await post(`${edit}/items/item/${l.id}`, { quantity }, owner))).toEqual(
            SAVED,
          );
        }
        const res = await post(`${edit}/confirm`, {}, typist);
        expect(res.data.message).toBe(`${ORDER_NEEDS_COST_VIEW} ${MORE_PIECES} ${FEWER_PIECES}`);
      });

      it("an item with packed pieces cannot be taken out: only the Owner or a manager is named", async () => {
        const { id, edit, line } = await agreed(undefined, 10);
        await api.delete(edit, { headers: owner });
        await container
          .resolve(Modules.ORDER)
          .updateOrders(id, { is_draft_order: false, status: "pending" } as never);
        const item_id = line.split("/").pop()!;
        const packed = await post(
          `/admin/orders/${id}/fulfillments`,
          { items: [{ id: item_id, quantity: 4 }] },
          owner,
        );
        expect(packed.status).toBe(200);
        await post("/admin/order-edits", { order_id: id }, owner);
        const change = `/admin/order-edits/${id}/items/item/${item_id}`;
        // "Remove" on Medusa's page lowers the number to the packed pieces.
        for (const quantity of [9, 4]) {
          const res = await post(change, { quantity }, typist);
          expect([res.status, res.data.message]).toEqual([409, ORDER_NEEDS_COST_VIEW]);
        }
        expect((await post(change, { quantity: 0 }, owner)).status).toBe(400);
      });

      it("a pending price set to 0: Confirm sees it, whoever typed it", async () => {
        const { edit, id } = await draft();
        await post(`${edit}/items`, item(1200), owner);
        const shown = await api.get(`/admin/orders/${id}/preview`, { headers: owner, ...ok });
        const action = shown.data.order.items[0].actions[0].id;
        const free = { quantity: 1, unit_price: 0 };
        expect((await post(`${edit}/items/${action}`, free, owner)).status).toBe(200);
        expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(BELOW);
        expect(answer(await post(`${edit}/confirm`, {}, owner))).toEqual(BELOW);
      });

      it("a bulk price kept with fewer pieces counts as typed", async () => {
        const { id, edit, line } = await agreed(undefined, 10);
        expect(await saved(id)).toMatchObject([{ quantity: 10, unit_price: 900 }]);
        for (const body of [{ quantity: 1 }, { quantity: 1, unit_price: 900 }]) {
          expect(answer(await post(line, body, manager))).toEqual(BELOW);
          expect(answer(await post(line, body, typist))).toEqual(HIDDEN);
        }
        expect(answer(await post(line, { quantity: 9, unit_price: 1000 }, manager))).toEqual(SAVED);
        expect(answer(await post(line, { quantity: 1, unit_price: 900 }, owner))).toEqual(SAVED);
        expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(BELOW);
        const done = await post(`${edit}/confirm`, { below_margin_reason: REASON }, owner);
        expect(answer(done)).toEqual(SAVED);
        expect(await entry(id, 2)).toMatchObject({
          typed_prices: [{ quantity: 1, was: 900, now: 900 }],
        });
      });

      it("items typed by hand are in the log, marked when a product has that name or SKU", async () => {
        const { id, edit } = await draft();
        const items = ["Installation", " dome CAMERA ", "Cable", "dome-camera", "100%_\\"].map(
          (title) => ({ title, quantity: 2, unit_price: 50 }),
        );
        expect((await post(`${edit}/items`, { items }, manager)).status).toBe(200);
        expect((await post(`${edit}/confirm`, {}, manager)).status).toBe(200);
        const { typed_prices } = (await entry(id)) as { typed_prices: object[] };
        expect(typed_prices).toHaveLength(5);
        for (const [n, known] of [false, true, true, true, false].entries()) {
          const title = items[n]!.title.trim();
          expect(typed_prices).toContainEqual(
            expect.objectContaining({ title, quantity: 2, now: 50, named_as_product: known }),
          );
        }

        const one = await post(
          "/admin/draft-orders",
          made([{ title: "Box", sku: "DOME-CAMERA", quantity: 1, unit_price: "70" }]),
          manager,
        );
        expect(one.status).toBe(200);
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        let after = "";
        for (let i = 0; i < 100 && !after.includes("Box"); i++) {
          const rows = await audit.listAuditEntries({ action: "draft-orders.create" });
          after = JSON.stringify(rows.map((r) => r.after));
          await new Promise((r) => setTimeout(r, 50));
        }
        expect(after).toContain('"title":"Box"');
        expect(after).toContain('"named_as_product":true');
      });

      it("the log keeps the items named as a product, however long the names or the list", async () => {
        const plain = (n: number) => ({ title: `Part ${n}`, quantity: 1, unit_price: 50 });
        const named = { title: "Dome camera", quantity: 1, unit_price: 50 };
        const long = (letter: string, n: number) => ({ ...plain(0), title: letter.repeat(n) });
        for (const [items, kept, left] of [
          [[long("x", 17_000), named], 2, undefined],
          [[...Array.from({ length: 120 }, (_, n) => plain(n)), named], 50, 71],
          // Long in the stored text: quotes and control characters.
          [
            [...Array.from({ length: 60 }, (_, n) => long(n % 2 ? '"' : "\u0001", 250)), named],
            0,
            0,
          ],
        ] as const) {
          const { id, edit } = await draft();
          expect((await post(`${edit}/items`, { items }, manager)).status).toBe(200);
          expect((await post(`${edit}/confirm`, {}, manager)).status).toBe(200);
          const after = (await entry(id)) as {
            _truncated?: boolean;
            typed_prices: { title: string }[];
            typed_items_left_out?: number;
          };
          expect(after._truncated).toBeUndefined();
          expect(after.typed_prices[0]).toMatchObject({
            title: "Dome camera",
            named_as_product: true,
          });
          const shown = after.typed_prices.length;
          if (kept) expect([shown, after.typed_items_left_out]).toEqual([kept, left]);
          else expect(shown + after.typed_items_left_out!).toBe(items.length);
          expect(Math.max(...after.typed_prices.map((t) => t.title.length))).toBeLessThanOrEqual(
            200,
          );
        }
      });

      it("the log keeps places for products, the lowest price of each kind first", async () => {
        const { id, edit } = await draft();
        const named = Array.from({ length: 70 }, (_, n) => ({
          title: "Dome camera",
          quantity: 1,
          unit_price: 100 - n,
        }));
        // Each price of its own: 1400 down to 1376.
        const cameras = Array.from({ length: 25 }, (_, n) => item(1400 - n).items[0]!);
        expect((await post(`${edit}/items`, { items: named }, manager)).status).toBe(200);
        for (const camera of cameras) {
          expect((await post(`${edit}/items`, { items: [camera] }, manager)).status).toBe(200);
        }
        expect(answer(await post(`${edit}/confirm`, {}, manager))).toEqual(SAVED);
        const after = (await entry(id)) as {
          typed_prices: { variant_id?: string; now: number }[];
          typed_items_left_out: number;
        };
        const kept = (product: boolean) =>
          after.typed_prices.filter((t) => !!t.variant_id === product).map((t) => t.now);
        expect(kept(true)).toEqual(Array.from({ length: 20 }, (_, n) => 1376 + n));
        expect(kept(false)).toEqual(Array.from({ length: 30 }, (_, n) => 31 + n));
        expect(after.typed_items_left_out).toBe(45);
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
