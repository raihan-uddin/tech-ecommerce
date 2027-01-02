import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import {
  NEEDS_COST_VIEW,
  PRICE_NOT_HERE,
  PRICE_TWICE,
  RULED_PRICE,
  TOO_MANY_PRICES,
} from "../../src/lib/price-margin-text";
import { specialPriceMessage } from "../../src/lib/special-prices";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { endWaitingImports } from "../helpers/imports";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Bulk prices are on for one client only: the quantity price route needs them.
const client = loadAllClients().find(
  (c) => (c as unknown as { features?: { quantityPrices?: boolean } }).features?.quantityPrices,
)!;
process.env.CLIENT = client.id;
const ok = { validateStatus: () => true };
const REASON = "Clearing old stock";
const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

// Cost 800, minimum margin 20%: the lowest price anyone but the Owner saves is 1000.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Prices below the minimum margin: only the Owner, with a reason (issue 2435)", () => {
      type Headers = Record<string, string>;
      let productId: string;
      let camera: string;
      let other: string; // no cost price
      let regionId: string;
      let owner: Headers;
      let manager: Headers;
      let pricer: Headers; // prices.edit, never costs

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        regionId = (await seedStore(container, client)).regionId;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Dome camera",
                handle: "dome",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Size", values: ["A", "B"] }],
                variants: ["A", "B"].map((size) => ({
                  title: size,
                  sku: `CAM-${size}`,
                  options: { Size: size },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: 1500 }],
                })),
              },
            ],
          },
        });
        productId = result[0]!.id;
        camera = result[0]!.variants.find((v) => v.title === "A")!.id;
        other = result[0]!.variants.find((v) => v.title === "B")!.id;
        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantCosts([{ variant_id: camera, cost_amount: 800, source: "manual" }]);
        await setMinimum(20);
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const role = await rbac.createRoles({
          key: "custom_pricer",
          name: { en: "Pricer", bn: "Pricer" },
          description: { en: "", bn: "" },
          base_role_key: "support_readonly",
        });
        for (const permission_key of ["prices.view", "prices.edit", "catalogue.edit"]) {
          await rbac.createRolePermissions({ role_id: role.id, permission_key });
        }
        owner = (await staffUser(container, "owner")).headers;
        manager = (await staffUser(container, "manager")).headers;
        pricer = (await staffUser(container, "custom_pricer")).headers;
      });

      async function setMinimum(min_margin_pct: number) {
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const [row] = await settings.listShopSettings({ key: "pricing" });
        if (row) await settings.updateShopSettings({ id: row.id, value: { min_margin_pct } });
        else await settings.createShopSettings({ key: "pricing", value: { min_margin_pct } });
      }
      const post = (path: string, body: object, headers: Headers) =>
        api.post(path, body, { headers, ...ok });
      const answer = (r: { status: number; data: { code?: string } }) => [r.status, r.data.code];
      const BELOW = [409, "below_margin"];
      const HIDDEN = [409, "needs_cost_view"];
      const SAVED = [200, undefined];

      /** The variant's own prices: `amount`, or `region:amount` for a price with rules. */
      async function prices(variant = camera) {
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "product_variant",
            fields: ["prices.id", "prices.amount", "prices.rules_count"],
            filters: { id: variant },
          });
        return (
          data[0] as unknown as { prices: { id: string; amount: number; rules_count: number }[] }
        ).prices;
      }
      const amounts = async (variant = camera) => (await prices(variant)).map((p) => p.amount);
      async function lastEntry(action: string) {
        // Core writes are audited as the answer goes out.
        for (let i = 0; i < 50; i++) {
          const [entry] = await getContainer()
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action }, { order: { created_at: "DESC" }, take: 1 });
          if (entry) return entry as unknown as { id: string; after: Record<string, unknown> };
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error(`no ${action} entry`);
      }
      /** Nobody below the margin; the Owner only with a reason; the reason is in the entry. */
      async function onlyTheOwner(path: string, body: object, action: string) {
        expect(answer(await post(path, body, pricer))).toEqual(HIDDEN);
        const refused = await post(path, body, manager);
        expect(answer(refused)).toEqual(BELOW);
        expect(refused.data.message).toContain("Dome camera (CAM-A)");
        expect(answer(await post(path, body, owner))).toEqual(BELOW);
        const withReason = { ...body, below_margin_reason: REASON };
        expect((await post(path, withReason, manager)).status).toBe(403);
        expect((await post(path, withReason, pricer)).status).toBe(403);
        expect((await post(path, { ...body, below_margin_reason: "no" }, owner)).status).toBe(400);
        return async () => {
          expect(answer(await post(path, withReason, owner))).toEqual(SAVED);
          expect((await lastEntry(action)).after.below_margin_reason).toBe(REASON);
        };
      }

      it("shop price: refused below the margin, the Owner goes on with a reason", async () => {
        const path = `/admin/variants/${camera}/shop-price`;
        const goOn = await onlyTheOwner(path, { amount: 999 }, "price.update");
        expect(await amounts()).toEqual([1500]);
        expect(answer(await post(path, { amount: 1000 }, manager))).toEqual(SAVED);
        await goOn();
        expect(await amounts()).toEqual([999]);
        // Already below: the same and a higher one are free, a lower one is not.
        expect(answer(await post(path, { amount: 999 }, manager))).toEqual(SAVED);
        expect(answer(await post(path, { amount: 1001 }, pricer))).toEqual(SAVED);
        // A reason that was not needed is not logged.
        await post(path, { amount: 1200, below_margin_reason: REASON }, owner);
        expect((await lastEntry("price.update")).after).not.toHaveProperty("below_margin_reason");
      });

      it("without cost.view the answer never depends on the cost, and the reason is not shown", async () => {
        const path = `/admin/variants/${camera}/shop-price`;
        const high = await post(path, { amount: 1499 }, pricer);
        const low = await post(path, { amount: 1 }, pricer);
        expect(answer(high)).toEqual(HIDDEN);
        expect(low.data).toEqual(high.data);
        expect(Object.keys(high.data).sort()).toEqual(["code", "message", "type"]);
        expect(answer(await post(path, { amount: 1501 }, pricer))).toEqual(SAVED);
        // No cost price: as before.
        const free = `/admin/variants/${other}/shop-price`;
        expect(answer(await post(free, { amount: 1 }, pricer))).toEqual(SAVED);

        await post(path, { amount: 900, below_margin_reason: REASON }, owner);
        const rbac = getContainer().resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const [role] = await rbac.listRoles({ key: "custom_pricer" });
        await rbac.createRolePermissions({ role_id: role!.id, permission_key: "audit.view" });
        const log = await api.get(`/admin/audit?entity_id=${camera}`, { headers: pricer, ...ok });
        expect(log.status).toBe(200);
        expect(JSON.stringify(log.data)).toContain("900");
        expect(JSON.stringify(log.data)).not.toContain(REASON);
      });

      it("quantity prices: a new or lower one below the margin; rows that were there are free", async () => {
        const path = `/admin/variants/${camera}/quantity-prices`;
        const tier = (min_quantity: number, amount: number) => ({ min_quantity, amount });
        const goOn = await onlyTheOwner(path, { tiers: [tier(10, 950)] }, "price.bulk.update");
        expect(answer(await post(path, { tiers: [tier(30, 1100)] }, manager))).toEqual(SAVED);
        await goOn();
        // From a higher quantity, or with a good new row above it: not lower for anybody.
        expect(answer(await post(path, { tiers: [tier(12, 950)] }, manager))).toEqual(SAVED);
        const more = { tiers: [tier(5, 1200), tier(20, 950)] };
        expect(answer(await post(path, more, manager))).toEqual(SAVED);
        expect(answer(await post(path, { tiers: [tier(10, 950)] }, manager))).toEqual(BELOW);
        expect(answer(await post(path, { tiers: [] }, pricer))).toEqual(SAVED);
      });

      it.each(["variant", "variant batch", "product", "product batch"])(
        "Medusa's own %s save",
        async (route) => {
          const variants = [{ id: camera, prices: [{ currency_code: "bdt", amount: 900 }] }];
          const [path, bodyOf, action] = {
            variant: [
              `/admin/products/${productId}/variants/${camera}`,
              (v: typeof variants) => ({ prices: v[0]!.prices }),
              "price.update",
            ],
            "variant batch": [
              `/admin/products/${productId}/variants/batch`,
              (v: typeof variants) => ({ update: v }),
              "price.batch",
            ],
            product: [
              `/admin/products/${productId}`,
              (v: typeof variants) => ({ variants: [...v, { id: other }] }),
              "products.update",
            ],
            "product batch": [
              "/admin/products/batch",
              (v: typeof variants) => ({
                update: [{ id: productId, variants: [...v, { id: other }] }],
              }),
              "price.batch",
            ],
          }[route] as [string, (v: typeof variants) => object, string];
          const goOn = await onlyTheOwner(path, bodyOf(variants), action);
          expect(await amounts()).toEqual([1500]);
          // Without an amount, and for nothing.
          const free = [{ id: camera, prices: [{ currency_code: "bdt", amount: 0 }] }];
          expect(answer(await post(path, bodyOf(free), manager))).toEqual(BELOW);
          await goOn();
          expect(await amounts()).toEqual([900]);
          // The edit form sends the price back with its id.
          const [now] = await prices();
          const same = [
            { id: camera, prices: [{ id: now!.id, currency_code: "bdt", amount: 900 }] },
          ];
          expect(answer(await post(path, bodyOf(same), manager))).toEqual(SAVED);
          expect(answer(await post(path, bodyOf(same), pricer))).toEqual(SAVED);
        },
      );

      it("Price Bangladesh: setting it low, and taking it away from over a low price", async () => {
        const path = `/admin/products/${productId}/variants/${camera}`;
        const bdt = (amount: number) => ({ currency_code: "bdt", amount });
        const inRegion = (amount: number) => ({ ...bdt(amount), rules: { region_id: regionId } });
        const low = { prices: [bdt(1500), inRegion(900)] };
        expect(answer(await post(path, low, manager))).toEqual(BELOW);
        const hidden = { prices: [bdt(900), inRegion(1500)], below_margin_reason: REASON };
        expect(answer(await post(path, hidden, owner))).toEqual(SAVED);
        expect(answer(await post(path, { prices: [bdt(900)] }, manager))).toEqual(BELOW);
        expect(await amounts()).toHaveLength(2);
        const box = { amount: 900, remove_region: true };
        expect(answer(await post(`/admin/variants/${camera}/shop-price`, box, manager))).toEqual(
          BELOW,
        );
      });

      it("Price Bangladesh under a higher Price BDT: a raise, or the same, with it removed", async () => {
        const path = `/admin/products/${productId}/variants/${camera}`;
        const box = `/admin/variants/${camera}/shop-price`;
        const bdt = (amount: number) => ({ currency_code: "bdt", amount });
        const inRegion = (amount: number) => ({ ...bdt(amount), rules: { region_id: regionId } });
        const set = async (shop: number, region: number) => {
          const body = { prices: [bdt(shop), inRegion(region)], below_margin_reason: REASON };
          expect(answer(await post(path, body, owner))).toEqual(SAVED);
        };
        const remove = (amount: number) => ({ amount, remove_region: true });
        const whole = `/admin/products/${productId}`;
        const batch = `/admin/products/${productId}/variants/batch`;

        // The Price box, and Medusa's forms with the region cell emptied.
        for (const save of [
          (amount: number, by: Headers) => post(box, remove(amount), by),
          (amount: number, by: Headers) => post(path, { prices: [bdt(amount)] }, by),
          (amount: number, by: Headers) =>
            post(whole, { variants: [{ id: camera, prices: [bdt(amount)] }, { id: other }] }, by),
          (amount: number, by: Headers) =>
            post(batch, { update: [{ id: camera, prices: [bdt(amount)] }] }, by),
        ]) {
          await set(1500, 950);
          expect(answer(await save(940, manager))).toEqual(BELOW);
          expect(answer(await save(960, manager))).toEqual(SAVED);
          expect(await amounts()).toEqual([960]);
          await set(5000, 4500);
          expect(answer(await save(4499, pricer))).toEqual(HIDDEN);
          expect(answer(await save(4500, pricer))).toEqual(SAVED);
          await set(5000, 4500);
          expect(answer(await save(4600, pricer))).toEqual(SAVED);
          // From over a low price: what customers pay goes down.
          await set(900, 1500);
          expect(answer(await save(900, manager))).toEqual(BELOW);
          expect(answer(await save(950, manager))).toEqual(BELOW);
          expect(answer(await save(1400, pricer))).toEqual(HIDDEN);
          expect(await amounts()).toHaveLength(2);
        }
        // Another region's price is not what customers here pay.
        const elsewhere = await getContainer()
          .resolve(Modules.REGION)
          .createRegions({ name: "Elsewhere", currency_code: "bdt" });
        const there = { ...bdt(500), rules: { region_id: elsewhere.id } };
        const two = { prices: [bdt(1500), there], below_margin_reason: REASON };
        expect(answer(await post(path, two, owner))).toEqual(SAVED);
        expect(answer(await post(path, { prices: [bdt(500)] }, manager))).toEqual(BELOW);
        expect(answer(await post(box, remove(500), manager))).toEqual(BELOW);
        expect((await amounts()).sort()).toEqual([1500, 500]);
        // It stays: everyone else would pay less than now.
        await set(1500, 950);
        expect(answer(await post(box, { amount: 960 }, manager))).toEqual(BELOW);
      });

      it("a group's price in the region and one from an order total stay out of it (issue 2444)", async () => {
        const box = `/admin/variants/${camera}/shop-price`;
        const bdt = (amount: number, rules?: object) => ({ currency_code: "bdt", amount, rules });
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "product_variant",
            fields: ["price_set.id"],
            filters: { id: camera },
          });
        await getContainer()
          .resolve(Modules.PRICING)
          .addPrices({
            priceSetId: (data[0] as unknown as { price_set: { id: string } }).price_set.id,
            prices: [
              bdt(950, { region_id: regionId }),
              // Both below the margin already; no save here touches them.
              bdt(700, { region_id: regionId, "customer.groups.id": "cusgroup_dealers" }),
              bdt(900, { item_total: [{ operator: "gte", value: 5000 }] }),
            ] as never,
          });
        // Lower for everyone than the region's price: refused. Higher: a raise.
        expect(answer(await post(box, { amount: 940, remove_region: true }, manager))).toEqual(
          BELOW,
        );
        expect(answer(await post(box, { amount: 960, remove_region: true }, manager))).toEqual(
          SAVED,
        );
        expect((await amounts()).sort()).toEqual([700, 900, 960]);
        expect(answer(await post(box, { amount: 970 }, pricer))).toEqual(SAVED);
        expect(answer(await post(box, { amount: 965 }, manager))).toEqual(BELOW);
      });

      it("the region's row named twice, over a low Price BDT: refused (issue 2444)", async () => {
        const product = `/admin/products/${productId}`;
        const bdt = (amount: number, more: object = {}) => ({
          currency_code: "bdt",
          amount,
          ...more,
        });
        const region = { rules: { region_id: regionId } };
        const first = { prices: [bdt(1500), bdt(1400, region)] };
        expect(answer(await post(`${product}/variants/${camera}`, first, manager))).toEqual(SAVED);
        const before = await prices();
        const row = (amount: number) => before.find((p) => p.amount === amount)!.id;
        // Medusa saves the region's row as the group's: everyone in the region would pay 500.
        const sent = [
          bdt(500, { id: row(1500) }),
          bdt(1400, { id: row(1400) }),
          bdt(1400, { id: row(1400), rules: { "customer.groups.id": "cusgroup_dealers" } }),
        ];
        const variants = [{ id: camera, prices: sent }, { id: other }];
        for (const [path, body] of [
          [`${product}/variants/${camera}`, { prices: sent }],
          [`${product}/variants/batch`, { update: [variants[0]] }],
          [product, { variants }],
          ["/admin/products/batch", { update: [{ id: productId, variants }] }],
        ] as [string, object][]) {
          const res = await post(path, body, manager);
          expect([res.status, res.data.message]).toEqual([400, PRICE_TWICE]);
          expect(await prices()).toEqual(before);
        }
      });

      it("a save through Medusa's routes keeps every special price, or is refused (issue 2444)", async () => {
        const [query, pricing] = [
          getContainer().resolve(ContainerRegistrationKeys.QUERY),
          getContainer().resolve(Modules.PRICING),
        ];
        const { data } = await query.graph({
          entity: "product_variant",
          fields: ["price_set.id"],
          filters: { id: camera },
        });
        const setId = (data[0] as unknown as { price_set: { id: string } }).price_set.id;
        const bdt = (amount: number, more: { id?: string; [key: string]: unknown } = {}) => ({
          currency_code: "bdt",
          amount,
          ...more,
        });
        await pricing.addPrices({
          priceSetId: setId,
          prices: [
            bdt(1400, { rules: { "customer.groups.id": "cusgroup_dealers" } }),
            bdt(1300, { rules: { item_total: [{ operator: "gte", value: 5000 }] } }),
            bdt(1200, { min_quantity: 10 }),
          ] as never,
        });
        const stored = async () => {
          const rows = await pricing.listPrices(
            { price_set_id: [setId] },
            { relations: ["price_rules"], take: null },
          );
          return rows
            .map((row) => {
              const p = row as unknown as {
                id: string;
                amount: unknown;
                min_quantity: unknown;
                price_rules: { attribute: string; operator: string; value: string }[];
              };
              const rules = p.price_rules.map((r) => `${r.attribute} ${r.operator} ${r.value}`);
              return {
                id: p.id,
                price: [Number(p.amount), Number(p.min_quantity ?? 0), ...rules].join(" | "),
              };
            })
            .sort((a, b) => a.price.localeCompare(b.price));
        };
        const before = await stored();
        expect(before).toHaveLength(4);
        const normal = before.find((p) => p.price.startsWith("1500"))!;

        const product = `/admin/products/${productId}`;
        const routes = (prices: object[]): [string, object][] => [
          [`${product}/variants/${camera}`, { prices }],
          [`${product}/variants/batch`, { update: [{ id: camera, prices }] }],
          [product, { variants: [{ id: camera, prices }, { id: other }] }],
          [
            "/admin/products/batch",
            { update: [{ id: productId, variants: [{ id: camera, prices }, { id: other }] }] },
          ],
        ];
        // What Medusa's "Edit prices" sends when nothing was changed: one price per currency.
        for (const [path, body] of routes([{ ...bdt(1400), id: normal.id }])) {
          for (const [by, extra] of [
            [manager, {}],
            [pricer, {}],
            [owner, { below_margin_reason: REASON }],
          ] as [Headers, object][]) {
            const res = await post(path, { ...body, ...extra }, by);
            expect([res.status, res.data]).toEqual([
              409,
              {
                type: "not_allowed",
                code: "special_price",
                // Only the variant that has one, the same for a role without costs.
                message: specialPriceMessage("Dome camera (CAM-A)"),
              },
            ]);
          }
          expect(await stored()).toEqual(before);
        }
        // One row named twice: Medusa saves only the last line.
        const dealer = before.find((p) => p.price.includes("customer.groups.id"))!;
        const rest = before.filter((p) => p !== dealer);
        const group = { rules: { "customer.groups.id": "cusgroup_dealers" } };
        const back = rest.map((p) => bdt(Number(p.price.split(" | ")[0]), { id: p.id }));
        const line = (amount: number, more: object = {}) => bdt(amount, { id: dealer.id, ...more });
        for (const twice of [
          // The dealer's price, then the same one for everyone; and the other way round.
          [...back, line(1400), line(1400, { rules: {} })],
          [...back, line(1400, { rules: {} }), line(1400)],
          // Below the margin.
          [...back, line(1400), line(500, group)],
        ]) {
          for (const [path, body] of routes(twice)) {
            const res = await post(path, body, manager);
            expect([res.status, res.data.message]).toEqual([400, PRICE_TWICE]);
            expect(await stored()).toEqual(before);
          }
        }
        // Everything sent back, with a new normal price; and a save without prices.
        const amounts = before.map((p) => bdt(Number(p.price.split(" | ")[0]), { id: p.id }));
        for (const [i, [path]] of routes([]).entries()) {
          const all = amounts.map((p) => (p.id === normal.id ? { ...p, amount: 1510 + i } : p));
          expect(answer(await post(path, routes(all)[i]![1], manager))).toEqual(SAVED);
          expect(await stored()).toEqual([
            ...before.filter((p) => p !== normal),
            { id: normal.id, price: `${1510 + i} | 0` },
          ]);
        }
        expect(answer(await post(product, { title: "Dome camera 2" }, manager))).toEqual(SAVED);
        expect(
          answer(await post(`${product}/variants/${camera}`, { title: "A" }, manager)),
        ).toEqual(SAVED);
        expect(await stored()).toHaveLength(4);

        // On purpose, as the staff guide says: call for price on and off, then the normal price.
        const info = (call_for_price: boolean, card_amount: number | null = null) =>
          post(`/admin/variants/${camera}/pricing`, { card_amount, call_for_price }, manager);
        expect(answer(await info(false, 1600))).toEqual(SAVED);
        expect((await info(true, 1600)).status).toBe(400); // the card price goes first
        expect(await stored()).toHaveLength(4);
        expect(answer(await info(true))).toEqual(SAVED);
        expect(await stored()).toEqual([]);
        expect(answer(await info(false))).toEqual(SAVED);
        const box = `/admin/variants/${camera}/shop-price`;
        expect(answer(await post(box, { amount: 1500 }, manager))).toEqual(SAVED);
        expect((await stored()).map((p) => p.price)).toEqual(["1500 | 0"]);
      });

      it("a new product or variant has no cost price yet: free", async () => {
        const variant = {
          title: "C",
          options: { Size: "A" },
          prices: [{ currency_code: "bdt", amount: 1 }],
        };
        const made = await post(
          "/admin/products",
          { title: "New", options: [{ title: "Size", values: ["A"] }], variants: [variant] },
          pricer,
        );
        expect(made.status).toBe(200);
      });

      describe("price lists", () => {
        const line = (amount: number, variant_id = camera) => ({
          variant_id,
          currency_code: "bdt",
          amount,
        });
        const list = (more: object = {}) => ({
          title: "Eid",
          description: "Eid",
          type: "sale",
          status: "active",
          prices: [line(900), line(1, other)],
          ...more,
        });
        const draft = async (more: object = {}, by = manager) => {
          const res = await post("/admin/price-lists", list({ status: "draft", ...more }), by);
          expect(res.status).toBe(200);
          return `/admin/price-lists/${res.data.price_list.id}`;
        };

        it("made switched on, or for later; a draft sells nothing", async () => {
          const goOn = await onlyTheOwner("/admin/price-lists", list(), "price-lists.create");
          const later = list({ starts_at: at(HOUR), ends_at: at(2 * HOUR) });
          expect(answer(await post("/admin/price-lists", later, manager))).toEqual(BELOW);
          await goOn();
          await draft({}, pricer);
        });

        it("switched on, open for longer, for more customers, or prices a sold-out deal gets back", async () => {
          const path = await draft({ ends_at: at(HOUR) });
          const goOn = await onlyTheOwner(path, { status: "active" }, "price-lists.update");
          expect((await api.get(path, { headers: owner })).data.price_list.status).toBe("draft");
          await goOn();
          // Running: other edits, a shorter time and switching it off are free.
          for (const body of [
            { title: "Eid sale", status: "active" },
            { ends_at: at(HOUR / 2) },
            { starts_at: at(-HOUR) },
          ]) {
            expect(answer(await post(path, body, manager))).toEqual(SAVED);
          }
          expect(answer(await post(path, { ends_at: null }, manager))).toEqual(BELOW);
          const kept = { [productId]: [line(500)] };
          const back = { metadata: { flash_sold_out: kept } };
          expect(answer(await post(path, back, manager))).toEqual(BELOW);
          expect(answer(await post(path, { status: "draft" }, manager))).toEqual(SAVED);
          expect(answer(await post(path, { status: "active" }, manager))).toEqual(BELOW);

          const group = await draft({ rules: { "customer.groups.id": ["cusgroup_1"] } });
          const on = { status: "active", below_margin_reason: REASON };
          expect(answer(await post(group, on, owner))).toEqual(SAVED);
          expect(answer(await post(group, { rules: {} }, manager))).toEqual(BELOW);
        });

        it("prices added to or changed in a list that is on", async () => {
          const path = await draft({ prices: [line(1200)] });
          const batch = `${path}/prices/batch`;
          expect(answer(await post(path, { status: "active" }, manager))).toEqual(SAVED);
          const [price] = await getContainer()
            .resolve(Modules.PRICING)
            .listPrices({ price_list_id: [path.split("/").at(-1)!] });
          const change = (amount: number) => ({
            update: [{ id: price!.id, variant_id: camera, amount }],
          });
          const goOn = await onlyTheOwner(batch, change(900), "price_list.prices");
          const tier = { create: [{ ...line(900), min_quantity: 10 }] };
          expect(answer(await post(batch, tier, manager))).toEqual(BELOW);
          await goOn();
          expect(answer(await post(batch, change(900), pricer))).toEqual(SAVED);
          expect(answer(await post(batch, change(950), manager))).toEqual(SAVED);
          expect(answer(await post(batch, { create: [line(1, other)] }, pricer))).toEqual(SAVED);
        });
      });

      it("only the prices of the list itself can be changed or deleted through it", async () => {
        const path = `/admin/products/${productId}/variants/${camera}`;
        const bdt = (amount: number) => ({ currency_code: "bdt", amount });
        const region = { ...bdt(1500), rules: { region_id: regionId } };
        const low = { prices: [bdt(900), region], below_margin_reason: REASON };
        expect(answer(await post(path, low, owner))).toEqual(SAVED);
        const regionRow = (await prices()).find((p) => p.rules_count)!.id;
        const list = (status: string) => ({
          title: status,
          description: status,
          type: "sale",
          status,
          prices: [{ variant_id: camera, ...bdt(1400) }],
        });
        const idOf = async (status: string) =>
          (await post("/admin/price-lists", list(status), manager)).data.price_list.id as string;
        const [draft, live] = [await idOf("draft"), await idOf("active")];
        const rowOf = async (id: string) =>
          (
            await getContainer()
              .resolve(Modules.PRICING)
              .listPrices({ price_list_id: [id] })
          ).map((p) => p.id);
        const [liveRow] = await rowOf(live);
        for (const list of [draft, live]) {
          for (const body of [
            { delete: [regionRow] },
            { update: [{ id: regionRow, variant_id: camera, amount: 1500 }] },
            { create: [{ variant_id: camera, ...bdt(1300) }], delete: ["price_none"] },
          ]) {
            const res = await post(`/admin/price-lists/${list}/prices/batch`, body, manager);
            expect([res.status, res.data.message]).toEqual([400, PRICE_NOT_HERE]);
          }
        }
        const moved = { update: [{ id: liveRow, variant_id: camera, amount: 1 }] };
        const batch = `/admin/price-lists/${draft}/prices/batch`;
        expect((await post(batch, moved, manager)).status).toBe(400);
        expect(await rowOf(live)).toEqual([liveRow]);
        expect((await amounts()).sort()).toEqual([1500, 900]);
        // Its own.
        const [own] = await rowOf(draft);
        expect(answer(await post(batch, { delete: [own] }, manager))).toEqual(SAVED);
        const missing = "/admin/price-lists/plist_none/prices/batch";
        expect((await post(missing, { delete: [regionRow] }, manager)).status).toBe(404);

        // The same through a save of two variants: the row would move to the other one.
        const rows = await prices();
        const update = [
          { id: camera, prices: rows.map((p) => ({ id: p.id })) },
          { id: other, prices: [{ id: regionRow, ...bdt(1500) }] },
        ];
        const whole = `/admin/products/${productId}`;
        // A new product does not take it: Medusa leaves the id out.
        const made = await post(
          "/admin/products",
          {
            title: "New",
            options: [{ title: "Size", values: ["A"] }],
            variants: [
              { title: "A", options: { Size: "A" }, prices: [{ id: regionRow, ...bdt(1) }] },
            ],
          },
          manager,
        );
        expect(made.status).toBe(200);
        for (const [to, body] of [
          [`${whole}/variants/batch`, { update }],
          [whole, { variants: update }],
          ["/admin/products/batch", { update: [{ id: productId, variants: update }] }],
        ] as [string, object][]) {
          const res = await post(to, body, manager);
          expect([res.status, res.data.message]).toEqual([400, PRICE_NOT_HERE]);
        }
        expect((await amounts()).sort()).toEqual([1500, 900]);
      });

      it.each([
        ["sale", "active", {}],
        ["sale", "draft", {}],
        ["bulk", "active", { metadata: { bulk_pricing: true } }],
      ])(
        "a %s list (%s): a price for one group or region is not changed, an ordinary one is, and each can be deleted",
        async (_kind, status, over) => {
          const from5 = { currency_code: "bdt", min_quantity: 5, max_quantity: null };
          const line = (amount: number, rules?: object) => ({
            ...{ ...from5, variant_id: camera, amount },
            ...(rules ? { rules } : {}),
          });
          const pricing = getContainer().resolve(Modules.PRICING);
          const made = await post(
            "/admin/price-lists",
            {
              ...{ title: "List", description: "List", type: "sale", status },
              prices: [
                line(1450),
                line(1100, { "customer.groups.id": "cusgroup_1" }),
                line(1200, { region_id: regionId }),
              ],
              ...over,
            },
            manager,
          );
          const list = made.data.price_list.id as string;
          const batch = `/admin/price-lists/${list}/prices/batch`;
          const rows = async () =>
            (
              (await pricing.listPrices(
                { price_list_id: [list] },
                { relations: ["price_rules"] },
              )) as unknown as {
                id: string;
                amount: number;
                price_rules: { attribute: string }[];
              }[]
            )
              .map((p) => ({
                id: p.id,
                amount: Number(p.amount),
                rules: p.price_rules.map((r) => r.attribute),
              }))
              .sort((a, b) => b.amount - a.amount);
          const before = await rows();
          const [everyone, region, group] = before;
          expect(before.map((r) => r.rules)).toEqual([[], ["region_id"], ["customer.groups.id"]]);

          // As Medusa's page sends them: only what was changed, a group's price without its rule.
          for (const update of [
            [
              { ...line(1400), id: everyone!.id },
              { ...line(1300), id: group!.id },
            ],
            [{ ...line(1300), id: group!.id }],
            [{ ...line(1300, { region_id: regionId }), id: region!.id }],
          ]) {
            for (const who of [manager, owner]) {
              const res = await post(batch, { update }, who);
              expect([res.status, res.data.message]).toEqual([400, RULED_PRICE]);
            }
          }
          expect(await rows()).toEqual(before);

          const change = { update: [{ ...line(1400), id: everyone!.id }] };
          expect(answer(await post(batch, change, manager))).toEqual(SAVED);
          expect(await rows()).toEqual([{ ...everyone, amount: 1400 }, region, group]);
          const gone = { delete: [group!.id, region!.id] };
          expect(answer(await post(batch, gone, manager))).toEqual(SAVED);
          expect(await rows()).toEqual([{ ...everyone, amount: 1400 }]);
        },
      );

      describe("removed, changed and added in one save of a price list", () => {
        type Line = {
          amount: number;
          rules?: Record<string, string>;
          min_quantity?: number | null;
        };
        const all = { min_quantity: null, max_quantity: null };
        const tier = { min_quantity: 5, max_quantity: 9 };
        const line = (over: Line) => ({
          variant_id: camera,
          currency_code: "bdt",
          ...all,
          ...over,
        });
        const pricing = () => getContainer().resolve(Modules.PRICING);
        const region = () => ({ region_id: regionId });

        /** A running price list with these prices, whatever they are. */
        async function listOf(...prices: Line[]) {
          const body = { title: "List", description: "List", type: "sale", status: "active" };
          const made = await post("/admin/price-lists", body, manager);
          const id = made.data.price_list.id as string;
          const { data } = await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({
              entity: "product_variant",
              fields: ["price_set.id"],
              filters: { id: camera },
            });
          const price_set_id = (data[0] as unknown as { price_set: { id: string } }).price_set.id;
          await pricing().addPriceListPrices([
            {
              price_list_id: id,
              prices: prices.map((p) => ({ price_set_id, currency_code: "bdt", ...all, ...p })),
            },
          ]);
          const rows = async () =>
            (
              (await pricing().listPrices(
                { price_list_id: [id] },
                { relations: ["price_rules"] },
              )) as unknown as {
                id: string;
                amount: number;
                min_quantity: number | null;
                rules_count: number;
                price_rules: { attribute: string; value: string }[];
              }[]
            )
              .map((p) => ({
                id: p.id,
                amount: Number(p.amount),
                from: Number(p.min_quantity ?? 1),
                rules: p.price_rules.map((r) => `${r.attribute} ${r.value}`).sort(),
                count: p.rules_count,
              }))
              .sort((x, y) => x.amount - y.amount);
          const pays = async () =>
            Number(
              (
                await pricing().calculatePrices(
                  { id: [price_set_id] },
                  { context: { currency_code: "bdt", region_id: regionId } },
                )
              )[0]!.calculated_amount,
            );
          const save = (body: object, who = manager) =>
            post(`/admin/price-lists/${id}/prices/batch`, body, who);
          return { rows, pays, save };
        }

        it.each([
          ["a quantity price, the same", tier, false, 1300],
          ["a quantity price, raised", tier, false, 1350],
          ["a quantity price of a region", tier, true, 1350],
          ["a region's price", all, true, 1350],
        ])("%s: it is there afterwards", async (_name, range, ruled, amount) => {
          const over = { ...range, ...(ruled ? { rules: region() } : {}) };
          const { rows, save } = await listOf({ amount: 1400 }, { amount: 1300, ...over });
          const old = (await rows())[0]!;
          const body = { create: [line({ amount, ...over })], delete: [old.id] };
          expect(answer(await save(body))).toEqual(SAVED);
          const now = await rows();
          expect(now.map((r) => ({ ...r, id: "" }))).toEqual([
            { ...old, id: "", amount },
            { id: "", amount: 1400, from: 1, rules: [], count: 0 },
          ]);
          expect(now[0]!.id).not.toBe(old.id);
        });

        it("a region's price over a low one stays what its customers pay; taken away it is refused", async () => {
          const { rows, pays, save } = await listOf(
            { amount: 500 },
            { amount: 1300, rules: region() },
            { amount: 1450, ...tier },
          );
          const [, high, spare] = await rows();
          expect(await pays()).toBe(1300);
          expect(answer(await save({ delete: [high!.id] }))).toEqual(BELOW);
          // One price named twice: only one of the two lines would be saved.
          const before = await rows();
          const other = { id: spare!.id, ...line({ amount: 1300, rules: region() }) };
          const back = { id: spare!.id, ...line({ amount: 1450, rules: {} }) };
          for (const body of [
            { update: [other], delete: [high!.id, spare!.id] },
            { update: [other, back], delete: [high!.id] },
            { update: [back, other] },
            { update: [back], delete: [spare!.id] },
          ]) {
            const res = await save(body);
            expect([res.status, res.data.message]).toEqual([400, PRICE_TWICE]);
          }
          expect(await rows()).toEqual(before);
          expect(await pays()).toBe(1300);

          const again = { create: [line({ amount: 1300, rules: region() })], delete: [high!.id] };
          expect(answer(await save(again))).toEqual(SAVED);
          expect(await pays()).toBe(1300);
        });

        it("a save that fails leaves every price as it was", async () => {
          const { rows, save } = await listOf({ amount: 1400 }, { amount: 1300, ...tier });
          const before = await rows();
          const [low, high] = before;
          const res = await save({
            update: [{ id: high!.id, ...line({ amount: 1450 }) }],
            delete: [low!.id],
            create: [
              line({ amount: 1350, ...tier }),
              { ...line({ amount: 1 }), variant_id: "none" },
            ],
          });
          expect(res.status).toBe(400);
          expect(await rows()).toEqual(before);
        });

        it("a price is another one's only with the same rules, in any order", async () => {
          const both = { "customer.groups.id": "vip", ...region() };
          const { rows, save } = await listOf({ amount: 1200, rules: both });
          const [old] = await rows();
          const like = { "customer.groups.id": `vip,region_id=${regionId}` };
          expect(answer(await save({ create: [line({ amount: 1300, rules: like })] }))).toEqual(
            SAVED,
          );
          expect(await rows()).toEqual([old, expect.objectContaining({ amount: 1300, count: 1 })]);
          const turned = { ...region(), "customer.groups.id": "vip" };
          expect(answer(await save({ create: [line({ amount: 1250, rules: turned })] }))).toEqual(
            SAVED,
          );
          expect((await rows())[0]).toEqual({ ...old, amount: 1250 });
          expect(await rows()).toHaveLength(2);
        });
      });

      it("more prices than one variant can have: 400 at once", async () => {
        const path = `/admin/products/${productId}/variants/${camera}`;
        const many = (n: number) =>
          Array.from({ length: n }, (_, i) => ({
            currency_code: "bdt",
            amount: 2000 - i,
            min_quantity: i + 1,
          }));
        for (const minimum of [20, 0]) {
          await setMinimum(minimum);
          const res = await post(path, { prices: many(51) }, manager);
          expect([res.status, res.data.message]).toEqual([400, TOO_MANY_PRICES]);
          expect(answer(await post(path, { prices: many(50) }, manager))).toEqual(SAVED);
        }
      });

      it("many saves at once: none waits for another variant, and the shop still answers", async () => {
        const { result } = await createProductsWorkflow(getContainer()).run({
          input: {
            products: [
              {
                title: "Many",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "N", values: Array.from({ length: 30 }, (_, i) => `n${i}`) }],
                variants: Array.from({ length: 30 }, (_, i) => ({
                  title: `n${i}`,
                  options: { N: `n${i}` },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: 1500 }],
                })),
              },
            ],
          },
        });
        const ids = result[0]!.variants.map((v) => v.id);
        // More than the connections of the pool, through both kinds of route.
        const save = (id: string, i: number) =>
          i % 2
            ? post(`/admin/variants/${id}/shop-price`, { amount: 1600 }, manager)
            : post(
                `/admin/products/${result[0]!.id}/variants/${id}`,
                { prices: [{ currency_code: "bdt", amount: 1600 }] },
                manager,
              );
        const start = Date.now();
        const saves = Promise.all(ids.map(save));
        await new Promise((r) => setTimeout(r, 50));
        const other = await api.get(`/admin/products/${productId}?fields=id`, {
          headers: owner,
          ...ok,
        });
        expect(other.status).toBe(200);
        expect((await saves).map((r) => r.status)).toEqual(ids.map(() => 200));
        expect(Date.now() - start).toBeLessThan(20_000);
      });

      it("two saves of one variant at once: the second one is checked against the first", async () => {
        const path = `/admin/products/${productId}/variants/${camera}`;
        const box = `/admin/variants/${camera}/shop-price`;
        const body = (amount: number) => ({ prices: [{ currency_code: "bdt", amount }] });
        // Alone, each of them is a raise for a role without the cost; after the higher one the
        // lower one is not.
        const all = await Promise.all([
          post(path, body(1600), pricer),
          post(box, { amount: 1700 }, pricer),
        ]);
        const now = await amounts();
        expect(now).toEqual([1700]);
        expect(all.map(answer)).toEqual(all[0]!.status === 200 ? [SAVED, SAVED] : [HIDDEN, SAVED]);
      });

      it("two saves at once: a list switched on while a low price goes in", async () => {
        const made = await post(
          "/admin/price-lists",
          { title: "Race", description: "Race", type: "sale", status: "draft" },
          manager,
        );
        const path = `/admin/price-lists/${made.data.price_list.id}`;
        const low = { create: [{ variant_id: camera, currency_code: "bdt", amount: 900 }] };
        const [on, priced] = await Promise.all([
          post(path, { status: "active" }, manager),
          post(`${path}/prices/batch`, low, manager),
        ]);
        expect([on.status, priced.status].sort()).toEqual([200, 409]);
      });

      // Cost 800 and no minimum margin: the cost itself is the limit.
      describe.each(["0", "not set"])("a minimum margin of %s: not below cost", (minimum) => {
        beforeEach(async () => {
          if (minimum === "0") return setMinimum(0);
          const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
          const [row] = await settings.listShopSettings({ key: "pricing" });
          await settings.deleteShopSettings(row!.id);
        });

        type Save = (variant: string, amount: number) => Promise<[path: string, body: object]>;
        const bdt = (amount: number) => [{ currency_code: "bdt", amount }];
        const both = (variant: string, amount: number) => [
          { id: variant, prices: bdt(amount) },
          { id: variant === camera ? other : camera },
        ];
        const line = (variant_id: string, amount: number) => ({ variant_id, ...bdt(amount)[0] });
        const list = (status: string, prices: object[]) => ({
          title: "Eid",
          description: "Eid",
          type: "sale",
          status,
          prices,
        });
        const saved = async (body: object) => {
          const res = await post("/admin/price-lists", body, owner);
          expect(res.status).toBe(200);
          return `/admin/price-lists/${res.data.price_list.id}`;
        };
        const entries: Record<string, Save> = {
          "the Price box": async (v, amount) => [`/admin/variants/${v}/shop-price`, { amount }],
          "bulk prices": async (v, amount) => [
            `/admin/variants/${v}/quantity-prices`,
            { tiers: [{ min_quantity: 10, amount }] },
          ],
          variant: async (v, amount) => [
            `/admin/products/${productId}/variants/${v}`,
            { prices: bdt(amount) },
          ],
          "variant batch": async (v, amount) => [
            `/admin/products/${productId}/variants/batch`,
            { update: [{ id: v, prices: bdt(amount) }] },
          ],
          product: async (v, amount) => [
            `/admin/products/${productId}`,
            { variants: both(v, amount) },
          ],
          "product batch": async (v, amount) => [
            "/admin/products/batch",
            { update: [{ id: productId, variants: both(v, amount) }] },
          ],
          "a price list made switched on": async (v, amount) => [
            "/admin/price-lists",
            list("active", [line(v, amount)]),
          ],
          "a price list switched on": async (v, amount) => [
            await saved(list("draft", [line(v, amount)])),
            { status: "active" },
          ],
          "a price in a list that is on": async (v, amount) => [
            `${await saved(list("active", []))}/prices/batch`,
            { create: [line(v, amount)] },
          ],
          "the kept price of a sold-out deal": async (v, amount) => [
            await saved(list("active", [])),
            { metadata: { flash_sold_out: { [productId]: [line(v, amount)] } } },
          ],
        };

        it.each(Object.keys(entries))("%s", async (name) => {
          const save = async (by: Headers, variant: string, amount: number, reason?: string) => {
            const [path, body] = await entries[name]!(variant, amount);
            return post(path, { ...body, ...(reason && { below_margin_reason: reason }) }, by);
          };
          // A role that sees no costs: one answer below and above it.
          const hidden = await save(pricer, camera, 799);
          expect(answer(hidden)).toEqual(HIDDEN);
          expect((await save(pricer, camera, 1100)).data).toEqual(hidden.data);
          // A manager: the cost itself, and any price without a known cost.
          expect(answer(await save(manager, camera, 799))).toEqual(BELOW);
          expect(answer(await save(manager, camera, 800))).toEqual(SAVED);
          expect(answer(await save(manager, other, 1))).toEqual(SAVED);
          expect(answer(await save(owner, camera, 799))).toEqual(BELOW);
          expect((await save(manager, camera, 799, REASON)).status).toBe(403);
          expect(answer(await save(owner, camera, 799, REASON))).toEqual(SAVED);
        });

        it.each(["/admin/products/import", "/admin/products/imports"])("%s", async (route) => {
          /** The camera for `amount`, the variant without a cost price for 1. */
          const confirm = async (amount: number, by: Headers, body: object = {}) =>
            post(
              await uploadCsv(
                route,
                [
                  `${productId},dome,Dome camera,${camera},A,CAM-A,${amount}`,
                  `${productId},dome,Dome camera,${other},B,CAM-B,1`,
                ],
                manager,
              ),
              body,
              by,
            );
          const written = async (amount: number) => {
            for (let i = 0; i < 100 && !(await amounts()).includes(amount); i++) {
              await new Promise((r) => setTimeout(r, 100));
            }
            expect([await amounts(), await amounts(other)]).toEqual([[amount], [1]]);
          };
          const refused = await confirm(799, manager);
          expect(answer(refused)).toEqual(BELOW);
          expect(refused.data.problems).toMatchObject([{ kind: "margin", sku: "CAM-A" }]);
          expect((await confirm(800, manager)).status).toBe(202);
          await written(800);
          expect(answer(await confirm(799, owner))).toEqual(BELOW);
          expect((await confirm(799, owner, { below_margin_reason: REASON })).status).toBe(202);
          await written(799);
          await endWaitingImports(getContainer());
        });
      });

      /** Uploads a product file; gives the path that starts the import. */
      async function uploadCsv(route: string, rows: string[], headers: Headers) {
        const csv = [
          "Product Id,Product Handle,Product Title,Variant Id,Variant Title,Variant Sku,Variant Price BDT",
          ...rows,
        ].join("\n");
        let body: object;
        if (route.endsWith("import")) {
          body = new FormData();
          (body as FormData).append("file", new Blob([csv], { type: "text/csv" }), "p.csv");
        } else {
          const file = await getContainer().resolve(Modules.FILE).createFiles({
            filename: "p.csv",
            mimeType: "text/csv",
            content: csv,
            access: "private",
          });
          body = {
            file_key: file.id,
            originalname: "p.csv",
            extension: "csv",
            size: csv.length,
            mime_type: "text/csv",
          };
        }
        const res = await post(route, body, headers);
        expect(res.status).toBe(202);
        return `${route}/${res.data.transaction_id}/confirm`;
      }

      it.each(["/admin/products/batch", "/admin/products/import", "/admin/products/imports"])(
        "%s: the reason is only on the products that are below (issue 2443)",
        async (route) => {
          const { result } = await createProductsWorkflow(getContainer()).run({
            input: {
              products: [
                {
                  title: "Cable",
                  handle: "cable",
                  options: [{ title: "Size", values: ["A"] }],
                  variants: [
                    {
                      title: "A",
                      sku: "CAB-A",
                      options: { Size: "A" },
                      manage_inventory: false,
                      prices: [{ currency_code: "bdt", amount: 1500 }],
                    },
                  ],
                },
              ],
            },
          });
          const cable = result[0]!;
          const size = cable.variants[0]!.id;
          await getContainer()
            .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
            .createVariantCosts([{ variant_id: size, cost_amount: 800, source: "manual" }]);
          const save = async (amount: number) => {
            const reason = { below_margin_reason: REASON };
            if (!route.endsWith("batch")) {
              const rows = [
                `${productId},dome,Dome camera,${camera},A,CAM-A,${amount}`,
                `${productId},dome,Dome camera,${other},B,CAM-B,1500`,
                `${cable.id},cable,Cable,${size},A,CAB-A,1400`,
              ];
              return post(await uploadCsv(route, rows, owner), reason, owner);
            }
            const prices = (price: number) => [{ currency_code: "bdt", amount: price }];
            const update = [
              {
                id: productId,
                variants: [{ id: camera, prices: prices(amount) }, { id: other }],
              },
              { id: cable.id, variants: [{ id: size, prices: prices(1400) }] },
            ];
            return post(route, { update, ...reason }, owner);
          };
          /** The reason on the last entry of each product. */
          const reasons = async (many: number) => {
            const last = async (id: string) => {
              for (let i = 0; i < 100; i++) {
                const { data } = await api.get(`/admin/audit?product_id=${id}`, {
                  headers: owner,
                });
                // The count and the entries are two queries: an entry can come in between.
                if (data.count === many && data.entries.length === many)
                  return data.entries[0].after?.below_margin_reason ?? null;
                await new Promise((r) => setTimeout(r, 50));
              }
              throw new Error(`no ${many} entries`);
            };
            return [await last(productId), await last(cable.id)];
          };
          expect((await save(900)).status).toBeLessThan(300);
          expect(await reasons(1)).toEqual([REASON, null]);
          // Without `cost.view` nothing tells which product was below, in the log or its file.
          const reader = (await staffUser(getContainer(), "accounts")).headers;
          const rbac = getContainer().resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
          const [accounts] = await rbac.listRoles({ key: "accounts" });
          const [right] = await rbac.listRolePermissions({
            role_id: accounts!.id,
            permission_key: "cost.view",
          });
          await rbac.deleteRolePermissions(right!.id);
          const shown = async (id: string) => {
            const [log, file] = await Promise.all(
              ["/admin/audit", "/admin/audit/export"].map((path) =>
                api.get(`${path}?product_id=${id}`, { headers: reader }),
              ),
            );
            expect(JSON.stringify([log!.data, file!.data])).not.toMatch(/margin|Clearing/);
            const after = log!.data.entries[0].after;
            return route.endsWith("batch")
              ? Object.keys(after)
              : [after, String(file!.data).split("\r\n")[1]!.split(",").slice(-1)];
          };
          expect(await shown(productId)).toEqual(await shown(cable.id));
          if (!route.endsWith("batch")) return; // one import at a time
          // A reason that was not needed is on none of them, as in a save of one product.
          expect((await save(1200)).status).toBe(200);
          expect(await reasons(2)).toEqual([null, null]);
        },
      );

      it.each(["/admin/products/import", "/admin/products/imports"])(
        "the confirm of %s",
        async (route) => {
          const upload = (amount: number) =>
            uploadCsv(
              route,
              [
                `${productId},dome,Dome camera,${camera},A,CAM-A,${amount}`,
                `${productId},dome,Dome camera,${other},B,CAM-B,1500`,
              ],
              manager,
            );
          const written = async (amount: number) => {
            for (let i = 0; i < 100 && !(await amounts()).includes(amount); i++) {
              await new Promise((r) => setTimeout(r, 100));
            }
            expect(await amounts()).toEqual([amount]);
          };
          const low = await upload(900);
          expect(answer(await post(low, {}, manager))).toEqual(BELOW);
          expect(answer(await post(low, {}, owner))).toEqual(BELOW);
          expect(await amounts()).toEqual([1500]);
          // The refused import still waits: the Owner starts it.
          const res = await post(low, { below_margin_reason: REASON }, owner);
          expect(res.status).toBe(202);
          await written(900);
          expect(
            (await lastEntry("products.import" + (route.endsWith("s") ? "s" : ""))).after,
          ).toBeTruthy();
          // The product's own log has the import, with the reason (issue 2443).
          const { data } = await api.get(`/admin/audit?product_id=${productId}`, {
            headers: owner,
          });
          expect(data.entries).toMatchObject([
            { entity_id: productId, after: { below_margin_reason: REASON } },
          ]);
          // The same file again, now that the price is there.
          const again = await upload(900);
          expect((await post(again, {}, manager)).status).toBe(202);
        },
      );

      it.each(["/admin/products/import", "/admin/products/imports"])(
        "%s lists every product below the margin, and tells a role without costs nothing (issue 2439)",
        async (route) => {
          // More than one page of Medusa's lists.
          const sizes = Array.from({ length: 30 }, (_, i) => String(i + 1));
          const { result } = await createProductsWorkflow(getContainer()).run({
            input: {
              products: [
                {
                  title: "Cable",
                  handle: "cable",
                  options: [{ title: "Size", values: sizes }],
                  variants: sizes.map((size) => ({
                    title: size,
                    // The last one has no SKU: its name is given.
                    sku: size === "30" ? undefined : `CAB-${size}`,
                    options: { Size: size },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 1500 }],
                  })),
                },
              ],
            },
          });
          const cable = result[0]!;
          const variants = sizes.map((size) => cable.variants.find((v) => v.title === size)!);
          await getContainer()
            .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
            .createVariantCosts(
              variants.map((v) => ({
                variant_id: v.id,
                cost_amount: 800,
                source: "manual" as const,
              })),
            );
          /** Number 2 gets its own price. */
          const upload = (amount: number, second = amount) =>
            uploadCsv(
              route,
              variants.map(
                (v, i) =>
                  `${cable.id},cable,Cable,${v.id},${v.title},${v.sku ?? ""},${i === 1 ? second : amount}`,
              ),
              manager,
            );
          const some = await upload(900, 1200);
          const refused = await post(some, {}, manager);
          expect(answer(refused)).toEqual(BELOW);
          expect(refused.data).toMatchObject({
            problems: sizes
              .filter((size) => size !== "2")
              .map((size) => ({
                kind: "margin",
                product: "Cable",
                variant: size,
                ...(size === "30" ? {} : { sku: `CAB-${size}` }),
              })),
            more: 0,
          });
          // The same answer whether most, all or none of the new prices are below the margin.
          const hidden = { type: "not_allowed", code: "needs_cost_view", message: NEEDS_COST_VIEW };
          for (const file of [some, await upload(900)]) {
            expect((await post(file, {}, pricer)).data).toEqual(hidden);
          }
          const none = await upload(1200);
          const res = await post(none, {}, pricer);
          expect([res.status, res.data]).toEqual([409, hidden]);
          expect((await post(none, {}, manager)).status).toBe(202);
          await endWaitingImports(getContainer());
        },
      );
    });
  },
});
