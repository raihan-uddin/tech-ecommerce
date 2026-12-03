import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { meili, meiliConfig, searchIndex, type MeiliConfig } from "../../src/lib/search/meili";
import { reindexSearch } from "../../src/lib/search/sync";
import { BRAND_MODULE } from "../../src/modules/brand";
import type BrandModuleService from "../../src/modules/brand/service";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// A throwaway index on the compose / CI Meilisearch (master key locally and in CI).
// Jest runs the suites in one process (--runInBand): restore the env afterwards.
const savedEnv = { ...process.env };
process.env.MEILISEARCH_HOST ??= "http://localhost:7700";
process.env.MEILISEARCH_API_KEY ??= "local-dev-master-key-change-me";
process.env.MEILISEARCH_INDEX = `products_test_${Date.now()}`;

const [client] = loadAllClients();
const options = (values: string[]) =>
  values.map((value) => ({ value })) as unknown as Record<string, unknown>;

type Hit = Record<string, unknown>;

async function waitFor<T>(fn: () => Promise<T | undefined>, timeoutMs = 30_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 250));
  }
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Meilisearch products index (#161, #155) and store stock state (#182)", () => {
      let cfg: MeiliConfig;
      let seeded: SeedStoreResult;
      let productId: string;
      let variantId: string;
      let inventoryItemId: string;

      const search = (q: string, extra: object = {}) =>
        searchIndex<{ hits: Hit[]; facetDistribution?: Record<string, Record<string, number>> }>(
          cfg,
          { q, ...extra },
        );
      const doc = (id: string) =>
        meili<Hit>(cfg, "GET", `/indexes/${cfg.index}/documents/${id}`).catch(() => undefined);

      async function setStock(container: MedusaContainer, qty: number) {
        const inventory = container.resolve(Modules.INVENTORY);
        const [level] = await inventory.listInventoryLevels({
          inventory_item_id: inventoryItemId,
          location_id: seeded.locationIds[0]!,
        });
        if (level) {
          await inventory.updateInventoryLevels([
            {
              inventory_item_id: inventoryItemId,
              location_id: seeded.locationIds[0]!,
              stocked_quantity: qty,
            },
          ]);
        } else {
          await inventory.createInventoryLevels([
            {
              inventory_item_id: inventoryItemId,
              location_id: seeded.locationIds[0]!,
              stocked_quantity: qty,
            },
          ]);
        }
      }

      beforeEach(async () => {
        cfg = meiliConfig()!;
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);

        const products = container.resolve(Modules.PRODUCT);
        const [root] = await products.createProductCategories([
          { name: "CCTV", handle: "cctv", is_active: true, metadata: { name_bn: "সিসিটিভি" } },
        ]);
        const [leaf] = await products.createProductCategories([
          {
            name: "IP Camera",
            handle: "ip-camera",
            is_active: true,
            parent_category_id: root!.id,
            metadata: { name_bn: "আইপি ক্যামেরা" },
          },
        ]);
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Uniview 4MP Bullet IP Camera",
                handle: "uniview-ipc3612lb-af28k-dl",
                status: ProductStatus.PUBLISHED,
                metadata: { model_number: "IPC3612LB-AF28K-DL" },
                category_ids: [leaf!.id],
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: "UNV-1",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 5200 }],
                  },
                ],
              },
            ],
          },
        });
        productId = result[0]!.id;
        variantId = result[0]!.variants[0]!.id;
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product_variant",
          fields: ["inventory_items.inventory_item_id"],
          filters: { id: variantId },
        });
        inventoryItemId = (data[0] as { inventory_items: { inventory_item_id: string }[] })
          .inventory_items[0]!.inventory_item_id;
        await setStock(container, 10);

        const brand = await container
          .resolve<BrandModuleService>(BRAND_MODULE)
          .createBrands({ name: "Uniview", handle: "uniview" });
        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.PRODUCT]: { product_id: productId },
          [BRAND_MODULE]: { brand_id: brand.id },
        });
        const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const [mp, power, nv] = await attributes.createAttributes([
          {
            key: "resolution_mp",
            label: { en: "Resolution", bn: "রেজোলিউশন" },
            type: "number",
            unit: "MP",
          },
          {
            key: "power",
            label: { en: "Power", bn: "পাওয়ার" },
            type: "enum_multi",
            options: options(["PoE", "12V"]),
          },
          { key: "night_vision", label: { en: "Night vision", bn: "নাইট ভিশন" }, type: "boolean" },
        ]);
        await attributes.createProductAttributeValues([
          { product_id: productId, attribute_id: mp!.id, value_number: 4 },
          { product_id: productId, attribute_id: power!.id, value_list: ["PoE", "12V"] },
          { product_id: productId, attribute_id: nv!.id, value_bool: true },
        ]);
        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantCosts({ variant_id: variantId, cost_amount: 4321, source: "manual" });

        await reindexSearch(container);
      });

      afterAll(async () => {
        if (cfg) await meili(cfg, "DELETE", `/indexes/${cfg.index}`).catch(() => undefined);
        for (const k of ["MEILISEARCH_HOST", "MEILISEARCH_API_KEY", "MEILISEARCH_INDEX"]) {
          if (savedEnv[k] === undefined) delete process.env[k];
          else process.env[k] = savedEnv[k];
        }
      });

      it("document: public fields, category path EN + বাংলা, typed attrs; never cost or quantity", async () => {
        const d = (await doc(productId))!;
        expect(d).toMatchObject({
          id: productId,
          handle: "uniview-ipc3612lb-af28k-dl",
          title: "Uniview 4MP Bullet IP Camera",
          model_number: "IPC3612LB-AF28K-DL",
          model_compact: "ipc3612lbaf28kdl",
          brand: "Uniview",
          brand_handle: "uniview",
          category_handles: ["cctv", "ip-camera"],
          category_names_en: ["CCTV", "IP Camera"],
          category_names_bn: ["সিসিটিভি", "আইপি ক্যামেরা"],
          category_paths: ["CCTV > IP Camera"],
          attrs: { resolution_mp: 4, power: ["PoE", "12V"], night_vision: true },
          price: 5200,
          call_for_price: false,
          stock_state: "in_stock",
          in_stock: true,
          stock_rank: 0,
          seo_noindex: false,
        });
        const text = JSON.stringify(d);
        expect(text).not.toMatch(/cost|margin|4321|inventory_quantity|stocked|reserved/);
        expect(text).not.toMatch(/"10"|:10[,}]/);
      });

      it("search: ipc3612 finds IPC3612LB-AF28K-DL; typos and synonyms work; facets", async () => {
        for (const q of ["ipc3612", "IPC3612LB", "IPC3612LB-AF28K-DL", "univew", "cc camera"]) {
          const res = await search(q);
          expect([q, res.hits.map((h) => h.id)]).toEqual([q, [productId]]);
        }
        expect((await search("সিসিটিভি")).hits.map((h) => h.id)).toEqual([productId]);
        const faceted = await search("", {
          filter: ['category_handles = "cctv"', "attrs.resolution_mp >= 4", 'attrs.power = "PoE"'],
          facets: ["brand_handle", "stock_state", "attrs.power", "attrs.resolution_mp"],
        });
        expect(faceted.hits.map((h) => h.id)).toEqual([productId]);
        expect(faceted.facetDistribution).toMatchObject({
          brand_handle: { uniview: 1 },
          stock_state: { in_stock: 1 },
          "attrs.power": { PoE: 1, "12V": 1 },
        });
      });

      it("sync: a price change re-indexes within 30 s (admin route)", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const res = await api.post(
          `/admin/products/${productId}/variants/${variantId}`,
          { prices: [{ currency_code: "bdt", amount: 4999 }] },
          { headers: owner.headers, validateStatus: () => true },
        );
        expect(res.status).toBe(200);
        await waitFor(async () => ((await doc(productId))?.price === 4999 ? true : undefined));
      });

      it("sync: stock goes low then out (state only), call for price hides the price", async () => {
        const container = getContainer();
        await setStock(container, 2);
        await waitFor(async () =>
          (await doc(productId))?.stock_state === "low_stock" ? true : undefined,
        );
        await setStock(container, 0);
        const out = await waitFor(async () => {
          const d = await doc(productId);
          return d?.stock_state === "out_of_stock" ? d : undefined;
        });
        expect(out).toMatchObject({ in_stock: false, stock_rank: 2 });

        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantPriceInfos({ variant_id: variantId, call_for_price: true });
        await container.resolve(Modules.PRODUCT).updateProducts(productId, { subtitle: "x" });
        await reindexSearch(container); // price_info has no event of its own: reindex repairs
        expect(await doc(productId)).toMatchObject({ call_for_price: true, price: null });
      });

      it("sync: unpublishing removes the document; reindex is idempotent and drops strays", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        await api.post(
          `/admin/products/${productId}`,
          { status: "draft" },
          { headers: owner.headers },
        );
        await waitFor(async () => ((await doc(productId)) ? undefined : true));

        await meili(cfg, "POST", `/indexes/${cfg.index}/documents`, [{ id: "prod_stray" }]);
        await new Promise((r) => setTimeout(r, 500));
        const first = await reindexSearch(container);
        const second = await reindexSearch(container);
        expect(first).toEqual({ indexed: 0, removed: 1 });
        expect(second).toEqual({ indexed: 0, removed: 0 });
      });

      it("store products: stock_state (+ low_stock_qty when low), never inventory_quantity", async () => {
        const container = getContainer();
        const headers = { "x-publishable-api-key": seeded.publishableKey };
        const get = () =>
          api.get(
            `/store/products/${productId}?fields=+variants.inventory_quantity,+attribute_values.*,+attribute_values.attribute.*`,
            { headers },
          );
        let res = await get();
        expect(res.data.product.stock_state).toBe("in_stock");
        expect(res.data.product.low_stock_qty).toBeUndefined();
        expect(res.data.product.variants[0].stock_state).toBe("in_stock");
        expect(JSON.stringify(res.data)).not.toContain("inventory_quantity");
        const power = res.data.product.attribute_values.find(
          (v: { attribute: { key: string } }) => v.attribute.key === "power",
        );
        expect(power.attribute.options).toEqual([{ value: "PoE" }, { value: "12V" }]);

        await setStock(container, 3);
        res = await get();
        expect(res.data.product).toMatchObject({ stock_state: "low_stock", low_stock_qty: 3 });
        await setStock(container, 0);
        const list = await api.get(`/store/products?fields=+variants.inventory_quantity`, {
          headers,
        });
        const p = list.data.products.find((x: { id: string }) => x.id === productId);
        expect(p.stock_state).toBe("out_of_stock");
        expect(JSON.stringify(list.data)).not.toContain("inventory_quantity");
      });
    });
  },
});
