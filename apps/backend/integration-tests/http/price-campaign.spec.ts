import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import {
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
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";

jest.setTimeout(240 * 1000);

// Issue 2391: a sale price list filled from brands, categories (with subcategories) and hand-picked
// products. Minimum margin 10%. 15% off:
// - "Dome" (Dahua, IP cameras ⊂ Cameras): 1,000 → 850, cost 800 needs 889: below the margin.
// - "Bullet" (Dahua, Cameras): 2,000 → 1,700, cost 1,000: margin 41.2%.
// - "Hik" (Hikvision, IP cameras): another brand, not in the campaign.
// - "Asked" (Dahua, IP cameras): call for price.
// - "Draft" (Dahua, Cameras): not published.
// - "Cable" (no brand, no category): hand-picked, 500 → 425, no cost.
const ok = { validateStatus: () => true };
const [client] = loadAllClients();

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("sale campaigns", () => {
      let container: MedusaContainer;
      let owner: Record<string, string>;
      let manager: Record<string, string>;
      let showroom: Record<string, string>;
      const product: Record<string, string> = {};
      const variant: Record<string, string> = {};
      let cameras: string;
      let dahua: string;

      const post = (path: string, body: object, headers = owner) =>
        api.post(`/admin/${path}`, body, { headers, ...ok });

      beforeEach(async () => {
        container = getContainer();
        await seedStore(container, client!);
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        manager = (await staffUser(container, "manager")).headers; // prices.edit, cost.view
        showroom = (await staffUser(container, "sales_showroom")).headers; // prices.view only
        const { result: roots } = await createProductCategoriesWorkflow(container).run({
          input: { product_categories: [{ name: "Cameras", is_active: true }] },
        });
        cameras = roots[0]!.id;
        const { result: subs } = await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [
              { name: "IP cameras", is_active: true, parent_category_id: cameras },
            ],
          },
        });
        const ip = subs[0]!.id;
        const make = (title: string, amount: number, more: object = {}) => ({
          title,
          status: ProductStatus.PUBLISHED,
          options: [{ title: "Default", values: ["Default"] }],
          variants: [
            {
              title: "Default",
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount }],
            },
          ],
          ...more,
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              make("Dome", 1000, { category_ids: [ip] }),
              make("Bullet", 2000, { category_ids: [cameras] }),
              make("Hik", 3000, { category_ids: [ip] }),
              make("Asked", 4000, { category_ids: [ip] }),
              make("Draft", 5000, { category_ids: [cameras], status: ProductStatus.DRAFT }),
              make("Cable", 500),
            ] as never,
          },
        });
        for (const p of result) {
          product[p.title] = p.id;
          variant[p.title] = p.variants[0]!.id;
        }
        dahua = (await post("brands", { name: "Dahua" })).data.brand.id;
        const hik = (await post("brands", { name: "Hikvision" })).data.brand.id;
        for (const [title, brand] of [
          ["Dome", dahua],
          ["Bullet", dahua],
          ["Asked", dahua],
          ["Draft", dahua],
          ["Hik", hik],
        ]) {
          const res = await post(`products/${product[title!]}`, {
            additional_data: { brand_id: brand },
          });
          expect(res.status).toBe(200);
        }
        expect(
          (
            await post(`variants/${variant.Asked}/pricing`, {
              card_amount: null,
              call_for_price: true,
            })
          ).status,
        ).toBe(200);
        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantCosts([
            { variant_id: variant.Dome!, cost_amount: 800, source: "manual" as const },
            { variant_id: variant.Bullet!, cost_amount: 1000, source: "manual" as const },
          ]);
        expect((await post("settings/pricing", { value: { min_margin_pct: 10 } })).status).toBe(
          200,
        );
      });

      const scope = () => ({
        brand_ids: [dahua],
        category_ids: [cameras],
        product_ids: [product.Cable!],
        type: "percentage",
        value: 15,
      });
      const newList = async () =>
        (
          await post("price-lists", {
            title: "Eid sale",
            description: "Eid sale",
            type: "sale",
            status: "active",
          })
        ).data.price_list.id as string;
      const listPrices = async (id: string) =>
        (
          await container
            .resolve(Modules.PRICING)
            .listPrices({ price_list_id: [id] }, { take: null })
        )
          .map((p) => Number(p.amount))
          .sort((a, b) => a - b);

      it("previews the scope: brand and category with subcategories, plus hand-picked", async () => {
        const res = await post("price-campaigns/preview", scope(), manager);
        expect(res.status).toBe(200);
        expect(res.data.campaign).toMatchObject({
          products: 2,
          variants: 2,
          lines_cut: false,
          skipped: { below_margin: 1, call_for_price: 1, no_price: 0, too_big: 0, sold_out: 0 },
          below_margin_products: [{ product_id: product.Dome, title: "Dome" }],
          lowest_margin_pct: 41.2,
          not_checked: 1,
        });
        expect(
          res.data.campaign.lines.map((l: { title: string; price: number; sale: number }) => [
            l.title,
            l.price,
            l.sale,
          ]),
        ).toEqual([
          ["Bullet", 2000, 1700],
          ["Cable", 500, 425],
        ]);

        // Prices without costs: no preview at all.
        expect((await post("price-campaigns/preview", scope(), showroom)).status).toBe(403);

        // The Owner's override, previewed: Owner only, and Dome is in.
        const over = { ...scope(), include_below_margin: true };
        expect((await post("price-campaigns/preview", over, manager)).status).toBe(403);
        const all = (await post("price-campaigns/preview", over)).data.campaign;
        expect(all).toMatchObject({ products: 3, skipped: { below_margin: 0 } });

        const none = await post("price-campaigns/preview", { type: "percentage", value: 10 });
        expect(none.status).toBe(400);
      });

      it.each(["0", "not set"])(
        "a minimum margin of %s: below cost is left out, the Owner can include it",
        async (minimum) => {
          if (minimum === "0") {
            const res = await post("settings/pricing", { value: { min_margin_pct: 0 } });
            expect(res.status).toBe(200);
          } else {
            const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
            const [row] = await settings.listShopSettings({ key: "pricing" });
            await settings.deleteShopSettings(row!.id);
          }
          // Dome: 1000, cost 800. Cable has no cost price.
          const fill = async (value: number, more: object = {}, by = manager) => {
            const id = await newList();
            const campaign = {
              product_ids: [product.Dome!, product.Cable!],
              type: "percentage",
              value,
            };
            const res = await post(`price-lists/${id}/campaign`, { campaign, ...more }, by);
            return [res.status, await listPrices(id)];
          };
          expect(await fill(20)).toEqual([200, [400, 800]]);
          expect(await fill(21)).toEqual([200, [395]]);
          expect(await fill(21, { below_margin_reason: "Clear old stock" }, owner)).toEqual([
            200,
            [395, 790],
          ]);
        },
      );

      it("fills the list, keeps the scope, audits; the Owner alone includes below the margin", async () => {
        const id = await newList();
        expect(
          (await post(`price-lists/${id}/campaign`, { campaign: scope() }, showroom)).status,
        ).toBe(403);

        const filled = await post(`price-lists/${id}/campaign`, { campaign: scope() }, manager);
        expect(filled.status).toBe(200);
        expect(filled.data.campaign).toMatchObject({ products: 2, variants: 2 });
        expect(await listPrices(id)).toEqual([425, 1700]);
        const [list] = await container
          .resolve(Modules.PRICING)
          .listPriceLists({ id: [id] }, { select: ["id", "metadata"] });
        expect(list!.metadata).toMatchObject({
          price_campaign: { ...scope(), include_below_margin: false },
        });

        const reason = { campaign: scope(), below_margin_reason: "Clear old stock" };
        expect((await post(`price-lists/${id}/campaign`, reason, manager)).status).toBe(403);
        const forced = await post(`price-lists/${id}/campaign`, reason);
        expect(forced.status).toBe(200);
        // Replaced, not added to: one price per variant.
        expect(await listPrices(id)).toEqual([425, 850, 1700]);

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({
          entity_id: id,
          action: "price_list.campaign.update",
        });
        expect(entries).toHaveLength(2);
        expect(entries.map((e) => (e.after as { reason?: string }).reason).sort()).toEqual([
          "Clear old stock",
          undefined,
        ]);
        // The reason and the discount (first in the entry, for the size cut: unit spec).
        const forcedEntry = entries.find((e) => (e.after as { reason?: string }).reason)!;
        expect(forcedEntry.after).toMatchObject({
          reason: "Clear old stock",
          discount: { type: scope().type, value: scope().value },
          products: 3,
        });
        // A "started" entry before each fill, and the prices before and after.
        expect(
          await audit.listAuditEntries({ entity_id: id, action: "price_list.campaign.started" }),
        ).toHaveLength(2);
        // Two fills of one part each: the first adds 2 prices, the second replaces them and adds
        // the one below the margin.
        const rows = (
          await audit.listAuditEntries({ entity_id: id, action: "price_list.campaign.prices" })
        ).map((e) => (e.after as { prices: { was: number | null; now: number | null }[] }).prices);
        const shape = (r: { was: number | null; now: number | null }[]) =>
          r.map((p) => [p.was, p.now]).sort((a, b) => Number(a[1]) - Number(b[1]));
        expect(rows.map(shape).sort((a, b) => a.length - b.length)).toEqual([
          [
            [null, 425],
            [null, 1700],
          ],
          [
            [425, 425],
            [null, 850],
            [1700, 1700],
          ],
        ]);
      });

      it("the same campaign filled twice keeps its prices (issue 2436)", async () => {
        const id = await newList();
        for (let i = 0; i < 2; i++) {
          const res = await post(`price-lists/${id}/campaign`, { campaign: scope() }, manager);
          expect(res.status).toBe(200);
          expect(await listPrices(id)).toEqual([425, 1700]);
        }
      });

      it("refuses a campaign that gives nothing, and a list that is not a sale", async () => {
        const id = await newList();
        const nothing = await post(`price-lists/${id}/campaign`, {
          campaign: { product_ids: [product.Asked], type: "amount", value: 100 },
        });
        expect(nothing.status).toBe(400);
        expect(await listPrices(id)).toEqual([]);

        const override = (
          await post("price-lists", {
            title: "Dealer",
            description: "Dealer",
            type: "override",
            status: "active",
          })
        ).data.price_list.id;
        expect((await post(`price-lists/${override}/campaign`, { campaign: scope() })).status).toBe(
          400,
        );
      });

      it("gives a sold-out flash product's kept prices the new discount, and drops one left out", async () => {
        const pricing = container.resolve(Modules.PRICING);
        const id = await newList();
        const first = {
          product_ids: [product.Bullet, product.Cable],
          type: "percentage",
          value: 20,
        };
        expect((await post(`price-lists/${id}/campaign`, { campaign: first })).status).toBe(200);
        expect(await listPrices(id)).toEqual([400, 1600]);
        // Bullet sold out (as sync-flash-deal-sold-out does): its prices move to the kept copy; Hik
        // has a stale copy though it is not in the campaign.
        const prices = await pricing.listPrices({ price_list_id: [id] }, { take: null });
        const bullet = prices.find((p) => Number(p.amount) === 1600)!;
        await pricing.removePrices([bullet.id]);
        const copy = (variant_id: string, amount: number) => [
          { variant_id, amount, currency_code: "bdt" },
        ];
        await pricing.updatePriceLists([
          {
            id,
            metadata: {
              flash_sold_out: {
                [product.Bullet!]: copy(variant.Bullet!, 1600),
                [product.Hik!]: copy(variant.Hik!, 100),
              },
            },
          },
        ]);

        const tenth = { ...first, value: 10 };
        const res = await post(`price-lists/${id}/campaign`, { campaign: tenth }, manager);
        expect(res.status).toBe(200);
        expect(res.data.campaign).toMatchObject({ products: 1, skipped: { sold_out: 1 } });
        // Bullet stays out of the list; its copy now has 10% off, and Hik's copy is gone.
        expect(await listPrices(id)).toEqual([450]);
        const [list] = await pricing.listPriceLists({ id: [id] }, { select: ["id", "metadata"] });
        expect(list!.metadata?.flash_sold_out).toEqual({
          [product.Bullet!]: copy(variant.Bullet!, 1800),
        });
        // The log has their old and new amounts as well (issue 2428).
        const logged = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries(
            { entity_id: id, action: "price_list.campaign.prices" },
            { order: { created_at: "DESC" }, take: 1 },
          );
        const rows = (logged[0]!.after as { prices: { variant_id: string }[] }).prices;
        expect(rows).toHaveLength(3);
        expect(rows).toEqual(
          expect.arrayContaining([
            { variant_id: variant.Cable, was: 400, now: 450 },
            { variant_id: variant.Bullet, was: 1600, now: 1800, kept: true },
            { variant_id: variant.Hik, was: 100, now: null, kept: true },
          ]),
        );
      });

      it("shortened log entries follow the same field rules", async () => {
        const id = await newList();
        // Over 16 KB of product ids: the entry is stored shortened, its start as text.
        const many = Array.from(
          { length: 1500 },
          (_, i) => `prod_NOPE${String(i).padStart(20, "0")}`,
        );
        const big = { ...scope(), product_ids: [product.Cable!, ...many] };
        expect((await post(`price-lists/${id}/campaign`, { campaign: big })).status).toBe(200);

        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const custom = await rbac.createRoles({
          key: "custom_audit_2391",
          name: { en: "Log reader", bn: "লগ পাঠক" },
          description: { en: "", bn: "" },
          base_role_key: "support_readonly",
        });
        await rbac.createRolePermissions({ role_id: custom.id, permission_key: "audit.view" });
        const reader = (await staffUser(container, "custom_audit_2391")).headers;
        const res = await api.get(`/admin/audit?entity_id=${id}`, { headers: reader, ...ok });
        expect(res.status).toBe(200);
        const main = res.data.entries.find(
          (e: { action: string }) => e.action === "price_list.campaign.update",
        );
        expect(main.after).toEqual({ _truncated: true, _size: expect.any(Number) });
        expect(JSON.stringify(res.data)).not.toMatch(/price_campaign|below_margin/);
        // The Owner reads the start.
        const full = await api.get(`/admin/audit?entity_id=${id}`, { headers: owner, ...ok });
        const ownerMain = full.data.entries.find(
          (e: { action: string }) => e.action === "price_list.campaign.update",
        );
        expect(ownerMain.after.head).toContain("price_campaign");
      });

      it("returns the campaign settings only to roles that can use campaigns", async () => {
        const id = await newList();
        expect((await post(`price-lists/${id}/campaign`, { campaign: scope() })).status).toBe(200);
        const roles = [
          "owner",
          "manager",
          "order_manager",
          "sales_showroom",
          "warehouse_stock",
          "accounts",
          "content_seo",
          "writer",
          "support_readonly",
          "developer",
        ];
        for (const role of roles) {
          const headers = (await staffUser(container, role)).headers;
          for (const path of [
            "price-lists",
            `price-lists/${id}`,
            "price-lists?fields=id,metadata",
            `price-lists/${id}?fields=id,metadata`,
            `price-lists/${id}?fields=%2Bmetadata`,
          ]) {
            const res = await api.get(`/admin/${path}`, { headers, ...ok });
            if (res.status === 403) continue; // no prices.view: nothing at all
            expect(res.status).toBe(200);
            const text = JSON.stringify(res.data);
            const sees = ["owner", "manager", "accounts", "developer"].includes(role);
            expect([role, path, text.includes("price_campaign")]).toEqual([role, path, sees]);
          }
        }
      });

      it("a failed fill logs what is there now, checked, not assumed", async () => {
        const id = await newList();
        expect((await post(`price-lists/${id}/campaign`, { campaign: scope() })).status).toBe(200);
        const before = await listPrices(id);
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const pricing = container.resolve(Modules.PRICING);
        // A kept price of a sold-out product, which no failed fill below changes. Rows that are not
        // a price change nothing.
        const kept = { variant_id: variant.Hik, amount: 100, currency_code: "bdt" };
        await pricing.updatePriceLists([
          { id, metadata: { flash_sold_out: { [product.Hik!]: [null, kept] } } },
        ]);
        // The fill's own log entry (its last step) fails: the workflow undoes its steps.
        const real = audit.createAuditEntries.bind(audit);
        let calls = 0;
        const write = jest.spyOn(audit, "createAuditEntries").mockImplementation(((
          data: unknown,
        ) => {
          calls += 1;
          if (calls === 2) return Promise.reject(new Error("audit down"));
          return real(data as never);
        }) as never);
        const logged = async (action: string) =>
          (
            await audit.listAuditEntries(
              { entity_id: id, action: `price_list.campaign.${action}` },
              { order: { created_at: "ASC" } },
            )
          ).map((e) => e.after as Record<string, unknown>);
        const failed = async () =>
          (await logged("failed")).map(({ changed, readable, differs }) => ({
            changed,
            readable,
            differs,
          }));
        const clean = { changed: false, readable: true, differs: [] };
        try {
          const other = { campaign: { ...scope(), value: 10 } };
          // Undone cleanly: nothing changed.
          expect((await post(`price-lists/${id}/campaign`, other)).status).toBeGreaterThanOrEqual(
            400,
          );
          expect(await listPrices(id)).toEqual(before);
          expect(await failed()).toEqual([clean]);

          // An undo fails too: the removed prices cannot come back. Logged as changed, with
          // what is there now.
          calls = 0;
          const restore = jest
            .spyOn(pricing, "restorePrices")
            .mockRejectedValue(new Error("restore failed") as never);
          try {
            expect((await post(`price-lists/${id}/campaign`, other)).status).toBeGreaterThanOrEqual(
              400,
            );
          } finally {
            restore.mockRestore();
          }
          expect(await listPrices(id)).not.toEqual(before);
          const now = await listPrices(id);
          expect(await failed()).toEqual([
            clean,
            { changed: true, readable: true, differs: ["prices"] },
          ]);
          // Every variant with its price before and now (issue 2428), without the unchanged kept one.
          const [entry] = (await logged("prices")).filter((a) => a.state === "after_failed_fill");
          const rows = entry!.prices as { was: number | null; now: number | null }[];
          const sorted = (of: "was" | "now") =>
            rows.flatMap((r) => r[of] ?? []).sort((a, b) => a - b);
          expect([sorted("was"), sorted("now")]).toEqual([before, now]);

          // The list's settings cannot be read: said, whatever the prices are. And the first try of
          // both entries fails: they are written a moment later, in the same order.
          calls = 9; // no write fails: the list gets prices again
          expect((await post(`price-lists/${id}/campaign`, other)).status).toBe(200);
          calls = 0;
          const lists = pricing.listPriceLists.bind(pricing);
          const broken = jest
            .spyOn(pricing, "listPriceLists")
            .mockImplementation(((...args: Parameters<typeof lists>) =>
              calls >= 2 ? Promise.reject(new Error("no answer")) : lists(...args)) as never);
          const tried: string[] = [];
          write.mockImplementation(((data: { action: string }[]) => {
            calls += 1;
            const action = data[0]?.action ?? "";
            if (calls > 1) tried.push(action.split(".").at(-1)!);
            // The fill's own entry, then the first try of each of the two.
            if (calls === 2 || tried.filter((a) => a === tried.at(-1)).length === 1) {
              return Promise.reject(new Error("audit down"));
            }
            return real(data as never);
          }) as never);
          const entries = (await logged("prices")).length;
          try {
            expect((await post(`price-lists/${id}/campaign`, other)).status).toBeGreaterThanOrEqual(
              400,
            );
          } finally {
            broken.mockRestore();
          }
          const until = Date.now() + 5000;
          while ((await logged("prices")).length === entries && Date.now() < until) {
            await new Promise((r) => setTimeout(r, 50));
          }
          expect((await failed()).at(-1)).toMatchObject({ changed: true, readable: false });
          expect(await logged("prices")).toHaveLength(entries + 1);
          expect(tried.slice(1)).toEqual(["failed", "failed", "prices", "prices"]);
        } finally {
          write.mockRestore();
        }
      });

      it("a failed fill logged late, after a newer fill, says when it was checked", async () => {
        const id = await newList();
        const fill = (value: number) =>
          post(`price-lists/${id}/campaign`, { campaign: { ...scope(), value } });
        expect((await fill(20)).status).toBe(200);
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = (action: string) =>
          audit.listAuditEntries(
            { entity_id: id, action: `price_list.campaign.${action}` },
            { order: { created_at: "ASC" } },
          );
        // Away once the next fill has started; then only for its late entry.
        let log: "up" | "away" | "late" = "up";
        const real = audit.createAuditEntries.bind(audit);
        const write = jest.spyOn(audit, "createAuditEntries").mockImplementation(((
          data: { action: string } | { action: string }[],
        ) => {
          const { action } = [data].flat()[0]!;
          if (log === "away" || (log === "late" && action === "price_list.campaign.failed")) {
            return Promise.reject(new Error("audit down"));
          }
          if (log === "up" && action === "price_list.campaign.started") log = "away";
          return real(data as never);
        }) as never);
        // The undo fails too, so the prices are logged as well.
        const restore = jest
          .spyOn(container.resolve(Modules.PRICING), "restorePrices")
          .mockRejectedValue(new Error("restore failed") as never);
        try {
          expect((await fill(10)).status).toBeGreaterThanOrEqual(400);
          restore.mockRestore();
          await new Promise((r) => setTimeout(r, 500));
          log = "late";
          expect((await fill(15)).status).toBe(200);
          const newer = new Date((await entries("update")).at(-1)!.created_at);
          expect(await entries("failed")).toEqual([]);
          log = "up";

          const late = async () => [
            ...(await entries("failed")),
            ...(await entries("prices")).filter(
              (e) => (e.after as { state?: string }).state === "after_failed_fill",
            ),
          ];
          const until = Date.now() + 10_000;
          while ((await late()).length < 2 && Date.now() < until) {
            await new Promise((r) => setTimeout(r, 50));
          }
          const logged = await late();
          expect(logged).toHaveLength(2);
          for (const e of logged) {
            expect(new Date(e.created_at).getTime()).toBeGreaterThan(newer.getTime());
            const { checked_at } = e.after as { checked_at: string };
            expect(new Date(checked_at).getTime()).toBeLessThan(newer.getTime());
          }
        } finally {
          write.mockRestore();
          restore.mockRestore();
        }
      });

      it("never touches the bulk prices, a customer group's prices or a hand-priced list", async () => {
        const pricing = container.resolve(Modules.PRICING);
        const made = async (title: string, more: object) => {
          const [list] = await pricing.createPriceLists([
            { title, description: title, type: "sale", status: "active", ...more } as never,
          ]);
          const res = await post(`price-lists/${list!.id}/prices/batch`, {
            create: [{ variant_id: variant.Bullet, amount: 1900, currency_code: "bdt" }],
          });
          expect(res.status).toBe(200);
          return list!.id;
        };
        const bulk = await made("Bulk pricing", { metadata: { bulk_pricing: true } });
        const group = await made("Dealers", {
          rules: { "customer.groups.id": ["cusgroup_dealers"] },
        });
        const byHand = await made("Old sale", {});
        // A hand-priced flash deal whose products are all sold out: no prices, kept aside.
        const [soldOut] = await pricing.createPriceLists([
          {
            title: "Old flash",
            description: "Old flash",
            type: "sale",
            status: "active",
            metadata: {
              flash_deal: true,
              flash_sold_out: {
                [product.Bullet!]: [
                  { variant_id: variant.Bullet, amount: 1500, currency_code: "bdt" },
                ],
              },
            },
          } as never,
        ]);
        const kept = await post(`price-lists/${soldOut!.id}/campaign`, { campaign: scope() });
        expect(kept.status).toBe(400);
        expect(kept.data.message).toMatch(/prices set by hand/);
        const single = await made("Dome sale", {
          metadata: { single_sale: { variant_id: variant.Bullet, product_id: product.Bullet } },
        });
        // Sold out: its prices are out of the list, and it is still refused.
        await pricing.removePrices(
          (await pricing.listPrices({ price_list_id: [single] }, { take: null })).map((p) => p.id),
        );
        const sold = await post(`price-lists/${single}/campaign`, { campaign: scope() });
        expect(sold.status).toBe(400);
        expect(sold.data.message).toMatch(/one product's own sale/);
        expect(await listPrices(single)).toEqual([]);
        // A campaign's list with a price for one region only, added in the old admin.
        const oneRegion = await made("Winter campaign", {
          metadata: { price_campaign: { type: "percentage", value: 10 } },
        });
        const [price] = await pricing.listPrices({ price_list_id: [oneRegion] }, { take: 1 });
        await pricing.updatePriceListPrices([
          {
            price_list_id: oneRegion,
            prices: [
              {
                id: price!.id,
                price_set_id: price!.price_set_id,
                rules: { region_id: "reg_other" },
              },
            ],
          } as never,
        ]);
        for (const [id, words] of [
          [oneRegion, /one customer group or one region/],
          [bulk, /bulk price list/],
          [group, /some customers only/],
          [byHand, /prices set by hand/],
        ] as const) {
          const res = await post(`price-lists/${id}/campaign`, { campaign: scope() });
          expect(res.status).toBe(400);
          expect(res.data.message).toMatch(words);
          expect(await listPrices(id)).toEqual([1900]);
        }
      });
    });
  },
});
