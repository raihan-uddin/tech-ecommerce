import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow, updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { JOB_ALERT } from "../../src/lib/job-alerts";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import {
  allDocumentIds,
  deleteDocuments,
  meili,
  meiliConfig,
  searchIndex,
  updateSettings,
  upsertDocuments,
  type MeiliConfig,
} from "../../src/lib/search/meili";
import importPageContent from "../../src/scripts/import-page-content";
import { banglaQuery } from "../../src/lib/search/bangla";
import { flushSearch, resetSearchGathering, searchGathered } from "../../src/lib/search/gather";
import {
  reindexSearch,
  searchSettingsApplied,
  wantedSearchSettings,
} from "../../src/lib/search/sync";
import { BRAND_MODULE } from "../../src/modules/brand";
import type BrandModuleService from "../../src/modules/brand/service";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";
import { createWorkflow, WorkflowResponse } from "@medusajs/framework/workflows-sdk";
import { syncSearchStep } from "../../src/workflows/search/sync-search-step";
import searchReindexJob, { config as searchJobConfig } from "../../src/jobs/search-reindex";
import searchReindexScript from "../../src/scripts/search-reindex";
import searchSettingsJob, { config as settingsJobConfig } from "../../src/jobs/search-settings";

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
      let leafId: string;
      let brandId: string;
      let attrIds: Record<string, string>;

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
        leafId = leaf!.id;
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
        brandId = brand.id;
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
        attrIds = { mp: mp!.id, power: power!.id, nv: nv!.id };
        await attributes.createProductAttributeValues([
          { product_id: productId, attribute_id: mp!.id, value_number: 4 },
          { product_id: productId, attribute_id: power!.id, value_list: ["PoE", "12V"] },
          { product_id: productId, attribute_id: nv!.id, value_bool: true },
        ]);
        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantCosts({ variant_id: variantId, cost_amount: 4321, source: "manual" });

        // A write cut off by the clean-up after the test before pauses the next ones for a minute.
        await flushSearch(container, { force: true });
        resetSearchGathering();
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
          stock_state: "in",
          in_stock: true,
          stock_rank: 0,
          seo_noindex: false,
          per_metre: false,
        });
        const text = JSON.stringify(d);
        expect(text).not.toMatch(/cost|margin|\b4321\b|inventory_quantity|stocked|reserved/);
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
          stock_state: { in: 1 },
          "attrs.power": { PoE: 1, "12V": 1 },
        });
        // The storefront's price sort (§2.1): Meilisearch rejects a sort on a non-sortable field.
        const sorted = await search("", { sort: ["in_stock:desc", "price:asc"] });
        expect(sorted.hits.map((h) => h.id)).toEqual([productId]);
      });

      it('relevance: "cc", "cct", "cctv" and Bangla find the CCTV camera before CCA cables and stands; a model number first', async () => {
        const container = getContainer();
        const products = container.resolve(Modules.PRODUCT);
        const [cable, accessories] = await products.createProductCategories([
          { name: "Network Cable", handle: "network-cable", is_active: true },
          { name: "Accessories", handle: "accessories", is_active: true },
        ]);
        const item = (title: string, handle: string, category: string, extra: object = {}) => ({
          title,
          handle,
          status: ProductStatus.PUBLISHED,
          thumbnail: `https://media.test/${handle}.png`,
          category_ids: [category],
          options: [{ title: "Default", values: ["Default"] }],
          sales_channels: [{ id: seeded.salesChannelId }],
          variants: [
            {
              title: "Default",
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount: 28 }],
            },
          ],
          ...extra,
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              item("Hikvision DS-1LN6UU/CCA Cat 6 U/UTP Network Cable", "hik-cca-1", cable!.id, {
                metadata: { model_number: "DS-1LN6UU/CCA" },
              }),
              item("CCA Cat 6 Cable 305m", "cca-305", cable!.id),
              item("CCTV Camera Wall Mount Stand", "cctv-stand", accessories!.id),
            ],
          },
        });
        const cableId = result[0]!.id;
        await reindexSearch(container);
        await waitFor(async () => ((await search("stand")).hits.length ? true : undefined));

        // The camera (in the CCTV category) comes first for short and full queries, in Bangla too.
        for (const q of ["cc", "cct", "cctv", "সিসিটিভি", "সিসি ক্যামেরা"]) {
          const res = await search(q);
          expect([q, res.hits[0]?.id]).toEqual([q, productId]);
        }
        // The stand still matches "cct", after the camera.
        expect((await search("cct")).hits.map((h) => h.id)).toContain(result[2]!.id);
        // A model number: that product first, whatever else matches its words.
        for (const q of ["DS-1LN6UU/CCA", "ds-1ln6uu"]) {
          expect([q, (await search(q)).hits[0]?.id]).toEqual([q, cableId]);
        }
      });

      // Products with a title, a model and one or more SKUs, in the leaf category.
      async function addProducts(rows: { title: string; model?: string; skus: string[] }[]) {
        const container = getContainer();
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: rows.map(({ title, model, skus }, i) => ({
              title,
              handle: `added-${i}-${skus[0]!.toLowerCase()}`,
              status: ProductStatus.PUBLISHED,
              ...(model ? { metadata: { model_number: model } } : {}),
              category_ids: [leafId],
              options: [{ title: "Size", values: skus }],
              sales_channels: [{ id: seeded.salesChannelId }],
              variants: skus.map((sku) => ({
                title: sku,
                sku,
                options: { Size: sku },
                manage_inventory: false,
                prices: [{ currency_code: "bdt", amount: 900 }],
              })),
            })),
          },
        });
        await reindexSearch(container);
        return result.map((p) => p.id);
      }
      const firstHit = async (q: string, extra: object = {}) =>
        (await search(q, extra)).hits[0]?.id;

      it("SKU (issue 2103): every variant's product number finds its product first, in any writing; a model that looks like one keeps its place", async () => {
        const [two, lookalike] = await addProducts([
          { title: "Cat 6 Patch Cord", skus: ["SHOP-0188", "SHOP-0301"] },
          { title: "Fibre Patch Cord", model: "SHOP-0189", skus: ["FPC-77"] },
        ]);
        const indexed = (await doc(two!)) as { skus: string[]; skus_compact: string[] };
        expect([...indexed.skus].sort()).toEqual(["SHOP-0188", "SHOP-0301"]);
        expect([...indexed.skus_compact].sort()).toEqual(["shop0188", "shop0301"]);
        for (const q of [
          "SHOP-0188",
          "shop-0188",
          "shop0188",
          "SHOP 0188",
          "shop_0188",
          "SHOP-0301", // the second variant
          "shop0301",
          "SHOP-03", // its beginning
          "shop03",
        ]) {
          expect([q, await firstHit(q)]).toEqual([q, two]);
        }
        // The product whose model is written like a SKU is still found by it first, and by its
        // own SKU; the first product of the suite by its SKU too.
        for (const q of ["SHOP-0189", "shop0189", "FPC-77", "fpc77"]) {
          expect([q, await firstHit(q)]).toEqual([q, lookalike]);
        }
        for (const q of ["UNV-1", "unv1"]) expect([q, await firstHit(q)]).toEqual([q, productId]);
        // Names, models and brands as before.
        for (const q of ["ipc3612", "IPC3612LB-AF28K-DL", "uniview", "bullet ip camera"]) {
          expect([q, await firstHit(q)]).toEqual([q, productId]);
        }
        expect(await firstHit("cat 6 patch cord")).toBe(two);
      });

      it("Bangla spellings (issue 2104): brands and product words written in Bangla find the English names; one unknown word does not empty a search", async () => {
        const [hik, dahua, sw, ups, bell, dvr, pen] = await addProducts([
          { title: "Hikvision DS-2CV2Q21 5MP WiFi PT Camera", skus: ["B-1"] },
          { title: "Dahua Wi-Fi Dome Camera", skus: ["B-2"] },
          { title: "TP-Link 8 Port PoE Switch", skus: ["B-3"] },
          { title: "Offline UPS 650VA", skus: ["B-4"] },
          { title: "Wireless Video Doorbell", skus: ["B-5"] },
          { title: "8CH Turbo HD DVR", skus: ["B-6"] },
          { title: "USB Pen Drive 64GB", skus: ["B-7"] },
        ]);
        const found = async (q: string, extra: object = {}) =>
          (await search(banglaQuery(q.normalize("NFC")), extra)).hits.map((h) => h.id);
        // The searches of the customer test, each with the products it must show first.
        for (const [q, ...expected] of [
          ["ওয়াইফাই", hik, dahua],
          ["ওয়াই-ফাই", hik, dahua],
          ["ওয়াই ফাই", hik, dahua],
          ["ও\u09df\u09beইফাই", hik, dahua], // য় as one letter
          ["ও\u09af\u09bc\u09beইফাই", hik, dahua], // য় as য + dot
          ["ওয়াইফাই ক্যামেরা", hik, dahua],
          ["হিকভিশন", hik],
          ["হিকভিসন", hik],
          ["হিকভিশন ক্যামেরা", hik],
          ["দাহুয়া", dahua],
          ["ডাহুয়া", dahua],
          ["দাহু\u09dfা", dahua],
          ["পিওই সুইচ", sw],
          ["টিপি লিংক", sw],
          ["টিপি-লিংক", sw],
          ["টিপিলিংক", sw],
          ["ইউপিএস", ups],
          ["ডোরবেল", bell],
          ["কলিং বেল", bell],
          // A size and its unit, which names write as one word.
          ["5 মেগাপিক্সেল ক্যামেরা", hik],
          ["৮ চ্যানেল ডিভিআর", dvr],
          ["64 গিগাবাইট পেনড্রাইভ", pen],
          ["৬৪ জিবি পেনড্রাইভ", pen],
          // The price words shoppers add are no product word: the rest still answers.
          ["হিকভিশন ক্যামেরার দাম", hik],
          ["ইউপিএস প্রাইস", ups],
          ["doorbell price", bell],
        ] as [string, ...string[]][]) {
          const ids = await found(q);
          expect([q, ids.slice(0, expected.length).sort()]).toEqual([q, [...expected].sort()]);
        }
        // One word the shop does not have, in front: Meilisearch's own rule finds nothing, the
        // storefront's second try (`matchingStrategy: frequency`) finds the rest.
        for (const [q, id] of [
          ["অজানাশব্দ ডোরবেল", bell],
          ["দাম ইউপিএস", ups],
          ["xyzzy doorbell", bell],
          ["price doorbell", bell],
        ] as const) {
          expect([q, await found(q)]).toEqual([q, []]);
          expect([q, (await found(q, { matchingStrategy: "frequency" }))[0]]).toEqual([q, id]);
        }
        // English searches are not changed by a Bangla spelling.
        expect(await found("wifi")).toContain(hik);
        // The category's own Bangla name still finds its products.
        expect(await found("আইপি ক্যামেরা")).toContain(productId);
      });

      it("after an update the index gets the new settings and fields by itself; a rebuild that fails is repeated, one that changes nothing is not (issues 2103, 2104)", async () => {
        const container = getContainer();
        const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
        const settings = `/indexes/${cfg.index}/settings`;
        const applied = async () =>
          searchSettingsApplied(cfg, await wantedSearchSettings(container));
        const differs = async () => ((await applied()) ? undefined : true);
        // An index as the version before left it: no SKU in the search, no Bangla spellings.
        const asBefore = async () => {
          const now = await meili<{ searchableAttributes: string[] }>(cfg, "GET", settings);
          await meili(cfg, "PATCH", settings, {
            searchableAttributes: now.searchableAttributes.filter((a) => !a.startsWith("skus")),
            synonyms: { সিসিটিভি: ["cctv"] },
          });
          await waitFor(differs);
        };
        // The search server, with one request that fails once.
        const realFetch = globalThis.fetch;
        const failOnce = (method: string, urlPart: string) => {
          let failed = false;
          return jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
            if (!failed && (init?.method ?? "GET") === method && String(input).includes(urlPart)) {
              failed = true;
              throw new Error("search server not reachable");
            }
            return realFetch(input as never, init);
          });
        };

        expect(await applied()).toBe(true);
        await asBefore();
        await searchSettingsJob(container);
        expect(await applied()).toBe(true);
        expect(await firstHit("UNV-1")).toBe(productId);
        expect(await firstHit("ইউনিভিউ")).toBe(productId);

        // Writing the documents fails once: the settings stay as before, so the next round
        // repeats the rebuild.
        await asBefore();
        const errors = jest.spyOn(logger, "error");
        let spy = failOnce("POST", "/documents?");
        await searchSettingsJob(container);
        spy.mockRestore();
        expect(errors.mock.calls.map((c) => String(c[0])).join("\n")).toContain(
          "[search] settings rebuild failed",
        );
        expect(await applied()).toBe(false);
        await searchSettingsJob(container);
        expect(await applied()).toBe(true);
        expect(await firstHit("UNV-1")).toBe(productId);

        // Writing the settings fails once: repeated too.
        await asBefore();
        spy = failOnce("PATCH", "/settings");
        await searchSettingsJob(container);
        spy.mockRestore();
        expect(await applied()).toBe(false);
        await searchSettingsJob(container);
        expect(await applied()).toBe(true);
        errors.mockRestore();

        // A difference that a rebuild does not remove (the server answers with one synonym
        // less): rebuilt once, then left alone with a warning.
        let writes = 0;
        const warnings = jest.spyOn(logger, "warn");
        spy = jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
          const method = init?.method ?? "GET";
          if (method === "POST" && String(input).includes("/documents?")) writes++;
          const res = await realFetch(input as never, init);
          if (method !== "GET" || !String(input).endsWith("/settings")) return res;
          const body = (await res.json()) as { synonyms: Record<string, string[]> };
          delete body.synonyms["সিসিটিভি"];
          return Response.json(body);
        });
        expect(await applied()).toBe(false);
        await searchSettingsJob(container);
        expect(writes).toBe(1);
        await searchSettingsJob(container);
        await searchSettingsJob(container);
        expect(writes).toBe(1);
        expect(warnings.mock.calls.map((c) => String(c[0])).join("\n")).toContain(
          "still differ after a rebuild",
        );
        spy.mockRestore();
        warnings.mockRestore();
        expect(settingsJobConfig.schedule).toBe("*/5 * * * *");
      });

      describe("Bangla product names (issue 1714)", () => {
        const NAME = "ইউনিভিউ ৪ মেগাপিক্সেল বুলেট আইপি ক্যামেরা";
        const named = (id: string, name: string | undefined) =>
          waitFor(async () => {
            const d = await doc(id);
            return d && d.title_bn === name ? d : undefined;
          });

        it("content route, core update and the page-content import re-index and refresh the pages; found by the name", async () => {
          const container = getContainer();
          const { headers } = await staffUser(container, "owner");
          const post = (url: string, body: object) =>
            api.post(url, body, { headers, validateStatus: () => true });
          // Without one, the document has no such field at all: as before.
          expect(await doc(productId)).not.toHaveProperty("title_bn");
          expect((await search("মেগাপিক্সেল")).hits).toEqual([]);

          const realFetch = global.fetch;
          const refreshed: string[] = [];
          process.env.STOREFRONT_INTERNAL_URL = "http://storefront.test";
          process.env.REVALIDATE_SECRET = `test-${Date.now()}`;
          const spy = jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
            if (!String(url).startsWith("http://storefront.test")) return realFetch(url, init);
            refreshed.push(...(JSON.parse(String(init?.body)) as { tags: string[] }).tags);
            return new Response("{}");
          });
          const pagesRefreshed = async () => {
            await waitFor(async () =>
              refreshed.includes("product:uniview-ipc3612lb-af28k-dl") &&
              refreshed.includes("listing")
                ? true
                : undefined,
            );
            refreshed.length = 0;
          };
          const dir = mkdtempSync(path.join(tmpdir(), "search-bn-"));
          try {
            // 1. The content route. Typed decomposed, indexed composed.
            const route = `/admin/products/${productId}/content`;
            expect((await post(route, { title_bn: NAME.normalize("NFD") })).status).toBe(200);
            const d = await named(productId, NAME.normalize("NFC"));
            expect(d.title).toBe("Uniview 4MP Bullet IP Camera");
            await pagesRefreshed();
            for (const q of [NAME, "মেগাপিক্সেল", "ইউনিভিউ বুলেট", "মেগাপি"]) {
              const hits = (await search(q.normalize("NFC"))).hits;
              expect([q, hits.map((h) => h.id)]).toEqual([q, [productId]]);
            }
            // 2. A core product update.
            const core = await post(`/admin/products/${productId}`, {
              metadata: { title_bn: "ইউনিভিউ নাইট ভিশন ক্যামেরা" },
            });
            expect(core.status).toBe(200);
            await named(productId, "ইউনিভিউ নাইট ভিশন ক্যামেরা".normalize("NFC"));
            await pagesRefreshed();
            expect((await search("ভিশন")).hits.map((h) => h.id)).toEqual([productId]);
            expect((await search("মেগাপিক্সেল")).hits).toEqual([]);
            // 3. The page-content import, which finds products by their ERP id.
            await container
              .resolve(Modules.PRODUCT)
              .updateProducts(productId, { external_id: "erp-1714" });
            const file = path.join(dir, "content.json");
            writeFileSync(
              file,
              JSON.stringify({
                products: [{ external_id: "erp-1714", content: { title_bn: NAME } }],
              }),
            );
            await importPageContent({ container, args: [`file=${file}`] });
            await named(productId, NAME.normalize("NFC"));
            await pagesRefreshed();
            // Cleared: the field goes and the product is no longer found by it.
            expect((await post(route, { title_bn: "" })).status).toBe(200);
            await named(productId, undefined);
            await pagesRefreshed();
            expect((await search("মেগাপিক্সেল")).hits).toEqual([]);
          } finally {
            spy.mockRestore();
            rmSync(dir, { recursive: true, force: true });
            for (const k of ["STOREFRONT_INTERNAL_URL", "REVALIDATE_SECRET"]) {
              if (savedEnv[k] === undefined) delete process.env[k];
              else process.env[k] = savedEnv[k];
            }
          }
        });

        it("English searches return the same products in the same order with and without Bangla names", async () => {
          const container = getContainer();
          const products = container.resolve(Modules.PRODUCT);
          const [rec, acc] = await products.createProductCategories([
            {
              name: "Recorder",
              handle: "recorder",
              is_active: true,
              metadata: { name_bn: "রেকর্ডার" },
            },
            { name: "Accessories", handle: "accessories", is_active: true },
          ]);
          // Names that put a synonym of an English word ("ক্যামেরা", "ডিভিআর", "হার্ডডিস্ক") on
          // products that are not one.
          const rows: [string, string, string, string][] = [
            [
              "Hikvision DS-2CD1043G2-LIU 4MP Bullet IP Camera",
              "DS-2CD1043G2-LIU",
              leafId,
              "হিকভিশন ৪ মেগাপিক্সেল বুলেট আইপি ক্যামেরা",
            ],
            [
              "Hikvision DS-2CD1123G2-LIU 2MP Dome IP Camera",
              "DS-2CD1123G2-LIU",
              leafId,
              "হিকভিশন ২ মেগাপিক্সেল ডোম আইপি ক্যামেরা",
            ],
            [
              "Dahua DH-IPC-HFW1230S1 2MP Bullet Network Camera",
              "DH-IPC-HFW1230S1",
              leafId,
              "ডাহুয়া Bullet IP ক্যামেরা",
            ],
            [
              "Hikvision DS-7104HGHI-K1 4-Channel Turbo HD DVR",
              "DS-7104HGHI-K1",
              rec!.id,
              "হিকভিশন ৪ ক্যামেরার জন্য ডিভিআর, Hikvision ক্যামেরা রেকর্ডার",
            ],
            [
              "Dahua DHI-NVR2108HS-S3 8-Channel NVR",
              "DHI-NVR2108HS-S3",
              rec!.id,
              "ডাহুয়া ৮ ক্যামেরা এনভিআর, হার্ডডিস্ক ছাড়া",
            ],
            [
              "Seagate SkyHawk 2TB Surveillance Hard Disk",
              "ST2000VX017",
              acc!.id,
              "সিগেট ২ টেরাবাইট সিসিটিভি ক্যামেরা হার্ডডিস্ক",
            ],
            ["CCTV Camera Wall Mount Stand", "ST-10", acc!.id, "সিসিটিভি ক্যামেরা স্ট্যান্ড"],
            ["12V 2A Power Supply Adapter", "AD-1202", acc!.id, "ক্যামেরা ও ডিভিআর Adapter"],
          ];
          const { result } = await createProductsWorkflow(container).run({
            input: {
              products: rows.map(([title, model, category]) => ({
                title,
                handle: model.toLowerCase(),
                status: ProductStatus.PUBLISHED,
                metadata: { model_number: model },
                category_ids: [category],
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 2800 }],
                  },
                ],
              })),
            },
          });
          await reindexSearch(container);
          const queries = [
            "camera",
            "cctv",
            "cc camera",
            "hikvision",
            "hikvision camera",
            "dahua bullet camera",
            "dvr",
            "nvr",
            "hdd",
            "hard disk",
            "adapter",
            "camera stand",
            "DS-7104HGHI-K1",
            "ds-2cd1123",
            "hikvison dome",
          ];
          const answers = async () => {
            const out: [string, unknown[]][] = [];
            for (const q of queries) out.push([q, (await search(q)).hits.map((h) => h.title)]);
            return out;
          };
          const before = await answers();
          expect(before.every(([, titles]) => titles.length > 0)).toBe(true);

          // Before the re-index of a deploy (synonyms without numbers) only the typed number is
          // found, so the storefront asks for it when the first query finds nothing.
          const channels = "4 চ্যানেল DVR";
          const titles = async (q: string) => (await search(q)).hits.map((h) => h.title);
          const synonymsPath = `/indexes/${cfg.index}/settings/synonyms`;
          const synonyms = await meili<Record<string, string[]>>(cfg, "GET", synonymsPath);
          expect(await titles(banglaQuery(channels))).toEqual([rows[3]![0]]);
          await meili(
            cfg,
            "PUT",
            synonymsPath,
            // Neither the numbers nor the sizes with a unit ("৪ চ্যানেল", issue 2104).
            Object.fromEntries(Object.entries(synonyms).filter(([k]) => !/^[০-৯]+( |$)/.test(k))),
          );
          await waitFor(async () =>
            (await titles(banglaQuery(channels))).length ? undefined : true,
          );
          expect(await titles(channels)).toEqual([rows[3]![0]]);

          for (const [i, p] of result.entries())
            await products.updateProducts(p.id, {
              metadata: { ...p.metadata, title_bn: rows[i]![3] },
            });
          await reindexSearch(container);
          expect((await doc(result[0]!.id))?.title_bn).toBe(rows[0]![3].normalize("NFC"));
          expect(await answers()).toEqual(before);
          // Numbers beside Bangla words, in either digits, through the storefront's query rule.
          const first = async (q: string) => (await search(banglaQuery(q))).hits[0]?.title;
          for (const [q, i] of [
            ["4 মেগাপিক্সেল", 0],
            ["৪ মেগাপিক্সেল", 0],
            ["হিকভিশন 2 মেগাপিক্সেল ডোম", 1],
            ["4 চ্যানেল DVR", 3], // the number is in the English title only
            ["2 টেরাবাইট হার্ডডিস্ক", 5],
            ["2 TB হার্ডডিস্ক", 5],
            ["হিকভিশন 4 MP ক্যামেরা", 0],
          ] as const) {
            expect([q, await first(q)]).toEqual([q, rows[i]![0]]);
          }
          // Zero-width joiners typed or not: the same word.
          await products.updateProducts(result[7]!.id, {
            metadata: { ...result[7]!.metadata, title_bn: "র\u200d্যাম" },
          });
          await reindexSearch(container);
          for (const q of ["র\u200d্যাম", "র\u200c্যাম", "র্যাম"]) {
            expect([q, await first(q)]).toEqual([q, rows[7]![0]]);
          }
          // The Bangla name does find its product.
          expect((await search("সিগেট")).hits.map((h) => h.id)).toEqual([result[5]!.id]);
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
          (await doc(productId))?.stock_state === "low" ? true : undefined,
        );
        await setStock(container, 0);
        const out = await waitFor(async () => {
          const d = await doc(productId);
          return d?.stock_state === "out" ? d : undefined;
        });
        expect(out).toMatchObject({ in_stock: false, stock_rank: 2 });

        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantPriceInfos({ variant_id: variantId, call_for_price: true });
        await container.resolve(Modules.PRODUCT).updateProducts(productId, { subtitle: "x" });
        await reindexSearch(container); // price_info has no event of its own: reindex repairs
        expect(await doc(productId)).toMatchObject({ call_for_price: true, price: null });
      });

      it("per metre: metadata.unit = m reaches the document (issue 839)", async () => {
        const container = getContainer();
        await container.resolve(Modules.PRODUCT).updateProducts(productId, {
          metadata: { model_number: "IPC3612LB-AF28K-DL", unit: "m", sell_by_length: true },
        });
        await reindexSearch(container);
        expect(await doc(productId)).toMatchObject({ per_metre: true });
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
        expect(first).toEqual({ indexed: 0, removed: 1, refused: [] });
        expect(second).toEqual({ indexed: 0, removed: 0, refused: [] });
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
        expect(res.data.product.stock_state).toBe("in");
        expect(res.data.product.low_stock_qty).toBeUndefined();
        expect(res.data.product.variants[0].stock_state).toBe("in");
        expect(JSON.stringify(res.data)).not.toContain("inventory_quantity");
        const power = res.data.product.attribute_values.find(
          (v: { attribute: { key: string } }) => v.attribute.key === "power",
        );
        expect(power.attribute.options).toEqual([{ value: "PoE" }, { value: "12V" }]);

        await setStock(container, 3);
        res = await get();
        expect(res.data.product).toMatchObject({ stock_state: "low", low_stock_qty: 3 });
        await setStock(container, 0);
        const list = await api.get(`/store/products?fields=+variants.inventory_quantity`, {
          headers,
        });
        const p = list.data.products.find((x: { id: string }) => x.id === productId);
        expect(p.stock_state).toBe("out");
        expect(JSON.stringify(list.data)).not.toContain("inventory_quantity");
      });

      it('store payload contract: stock_state "in" and no inventory_quantity', async () => {
        const res = await api.get(`/store/products/${productId}`, {
          headers: { "x-publishable-api-key": seeded.publishableKey },
        });
        expect(res.data.product.stock_state).toBe("in");
        expect(res.data.product).not.toHaveProperty("inventory_quantity");
        for (const v of res.data.product.variants)
          expect(v).not.toHaveProperty("inventory_quantity");
      });

      it("admin low-stock threshold: changes the store state and the search index; Owner only, audited (#314)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const headers = { "x-publishable-api-key": seeded.publishableKey };
        const product = async () =>
          (await api.get(`/store/products/${productId}`, { headers })).data.product;
        const save = (min: number, staff: { headers: object }) =>
          api.post(
            "/admin/settings/stock",
            { value: { in_stock_min: min } },
            { headers: staff.headers, validateStatus: () => true },
          );
        await setStock(container, 3);
        expect(await product()).toMatchObject({ stock_state: "low", low_stock_qty: 3 });
        await waitFor(async () =>
          (await doc(productId))?.stock_state === "low" ? true : undefined,
        );

        expect((await save(2, manager)).status).toBe(403);
        expect((await save(0, owner)).status).toBe(400);
        expect((await save(2, owner)).status).toBe(200);
        expect((await product()).stock_state).toBe("in");
        expect(await product()).not.toHaveProperty("low_stock_qty");
        await waitFor(async () =>
          (await doc(productId))?.stock_state === "in" ? true : undefined,
        );

        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.stock.update" });
        expect(entry).toMatchObject({
          actor_user_id: owner.user.id,
          before: null,
          after: { in_stock_min: 2 },
        });
      });

      it("discontinued by the maker: set with catalogue.edit, audited, reaches the store API (#314)", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const sales = await staffUser(container, "sales_showroom");
        const flag = (staff: { headers: object }) =>
          api.post(
            `/admin/products/${productId}`,
            { metadata: { manufacturer_discontinued: true } },
            { headers: staff.headers, validateStatus: () => true },
          );
        expect((await flag(sales)).status).toBe(403);
        expect((await flag(manager)).status).toBe(200);
        const res = await api.get(`/store/products/${productId}?fields=+metadata`, {
          headers: { "x-publishable-api-key": seeded.publishableKey },
        });
        expect(res.data.product.metadata).toMatchObject({
          manufacturer_discontinued: true,
          model_number: "IPC3612LB-AF28K-DL", // other keys are kept
        });
        expect(res.data.product.stock_state).toBe("in"); // a flag, not a state: still on sale
        const entry = await waitFor(async () => {
          const [e] = await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "products.update", entity_id: productId });
          return e;
        });
        expect(entry.actor_user_id).toBe(manager.user.id);
      });

      it("GET /store/categories/:handle/facets: facet definitions in order, with option labels", async () => {
        const attributes = getContainer().resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        await attributes.updateAttributes({
          id: attrIds.power!,
          options: [
            { value: "PoE", label: { en: "PoE", bn: "পিওই" } },
            { value: "12V", label: { en: "12 V DC", bn: "১২ ভোল্ট" } },
          ] as unknown as Record<string, unknown>,
        });
        await attributes.createCategoryAttributes([
          { category_id: leafId, attribute_id: attrIds.mp!, rank: 2, display: "range" },
          { category_id: leafId, attribute_id: attrIds.power!, rank: 1 },
          { category_id: leafId, attribute_id: attrIds.nv!, rank: 0, is_facet: false },
        ]);
        const headers = { "x-publishable-api-key": seeded.publishableKey };
        const res = await api.get("/store/categories/ip-camera/facets", { headers });
        expect(res.status).toBe(200);
        expect(res.data).toEqual({
          category: { id: leafId, handle: "ip-camera" },
          facets: [
            {
              key: "power",
              label: { en: "Power", bn: "পাওয়ার" },
              type: "enum_multi",
              unit: null,
              display: "checkbox",
              options: [
                { value: "PoE", label: { en: "PoE", bn: "পিওই" } },
                { value: "12V", label: { en: "12 V DC", bn: "১২ ভোল্ট" } },
              ],
            },
            {
              key: "resolution_mp",
              label: { en: "Resolution", bn: "রেজোলিউশন" },
              type: "number",
              unit: "MP",
              display: "range",
              options: null,
            },
          ],
          prices_updated_at: expect.any(String),
        });
        // A category without attributes: empty list (brand, price, stock facets are generic).
        expect((await api.get("/store/categories/cctv/facets", { headers })).data.facets).toEqual(
          [],
        );
        const missing = await api.get("/store/categories/nope/facets", {
          headers,
          validateStatus: () => true,
        });
        expect(missing.status).toBe(404);
        const noKey = await api.get("/store/categories/ip-camera/facets", {
          validateStatus: () => true,
        });
        expect(noKey.status).toBe(400);
      });

      it("GET /store/categories/:handle/facets: prices_updated_at comes from real variant price.updated_at across sub-categories (issue 976)", async () => {
        const container = getContainer();
        const headers = { "x-publishable-api-key": seeded.publishableKey };
        const query = container.resolve(ContainerRegistrationKeys.QUERY);

        const variantPriceUpdatedAt = async () => {
          const { data } = await query.graph({
            entity: "product_variant",
            fields: ["id", "prices.updated_at"],
            filters: { id: variantId },
          });
          const rows = data as { prices?: { updated_at?: string | Date }[] }[];
          const ts = rows[0]?.prices?.[0]?.updated_at;
          return ts ? new Date(ts).toISOString() : null;
        };

        const initial = await variantPriceUpdatedAt();
        expect(initial).toEqual(expect.any(String));

        // Both the leaf category and its parent report the exact real price.updated_at.
        const leafRes = await api.get("/store/categories/ip-camera/facets", { headers });
        const rootRes = await api.get("/store/categories/cctv/facets", { headers });
        expect(leafRes.data.prices_updated_at).toBe(initial);
        expect(rootRes.data.prices_updated_at).toBe(initial);

        // An empty category (or one with only a draft product) returns null.
        const [emptyCat] = await container
          .resolve(Modules.PRODUCT)
          .createProductCategories([{ name: "Empty", handle: "empty-cat", is_active: true }]);
        expect(
          (await api.get("/store/categories/empty-cat/facets", { headers })).data.prices_updated_at,
        ).toBeNull();

        await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Draft Camera",
                handle: "draft-camera",
                status: ProductStatus.DRAFT,
                category_ids: [emptyCat!.id],
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: "DRAFT-1",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 9999 }],
                  },
                ],
              },
            ],
          },
        });
        expect(
          (await api.get("/store/categories/empty-cat/facets", { headers })).data.prices_updated_at,
        ).toBeNull();

        // Updating the published variant's price advances prices_updated_at on both leaf and parent.
        await new Promise((r) => setTimeout(r, 30));
        await updateProductVariantsWorkflow(container).run({
          input: {
            selector: { id: variantId },
            update: { prices: [{ currency_code: "bdt", amount: 5400 }] },
          },
        });
        const updated = await variantPriceUpdatedAt();
        expect(updated).not.toBe(initial);
        expect(new Date(updated!).getTime()).toBeGreaterThan(new Date(initial!).getTime());

        const leafAfter = await api.get("/store/categories/ip-camera/facets", { headers });
        const rootAfter = await api.get("/store/categories/cctv/facets", { headers });
        expect(leafAfter.data.prices_updated_at).toBe(updated);
        expect(rootAfter.data.prices_updated_at).toBe(updated);
      });

      it("sync step (brand edits) and the nightly job keep the index current", async () => {
        const container = getContainer();
        await container
          .resolve<BrandModuleService>(BRAND_MODULE)
          .updateBrands({ id: brandId, name: "Uniview Tech" });
        const wf = createWorkflow("test-brand-sync", (input: { brand_ids: string[] }) => {
          syncSearchStep(input);
          return new WorkflowResponse(undefined);
        });
        await wf(container).run({ input: { brand_ids: [brandId] } });
        expect((await doc(productId))?.brand).toBe("Uniview Tech");

        await meili(cfg, "POST", `/indexes/${cfg.index}/documents`, [{ id: "prod_stray2" }]);
        await new Promise((r) => setTimeout(r, 500));
        await searchReindexJob(container);
        expect(await doc("prod_stray2")).toBeUndefined();
        expect(searchJobConfig.schedule).toBe("0 21 * * *");
      });

      it("one product the search server refuses does not stop a full reindex (issue 2199)", async () => {
        const container = getContainer();
        const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
        const products = container.resolve(Modules.PRODUCT);
        // Meilisearch takes no space in a document's id: it refuses the whole write with it.
        const bad = "prod_refused one";
        const ids = [...Array(20).keys()].map((i) => `prod_among_${i}`);
        ids.splice(7, 0, bad);
        await products.createProducts(
          ids.map((id) => ({
            id,
            title: id,
            handle: id.replace(/[_ ]/g, "-"),
            status: "published",
          })) as never,
        );
        // Marked by the events of the creation: written by the gatherer, not by this test.
        await waitFor(async () => ((await searchGathered()) ? true : undefined));
        const good = [productId, ...ids.filter((id) => id !== bad)].sort();
        const inIndex = async () => (await allDocumentIds(cfg)).sort();
        const onlyStray = async () => {
          await deleteDocuments(cfg, good);
          await upsertDocuments(cfg, [{ id: "prod_stray3" }]);
        };
        const errors = jest.spyOn(logger, "error");
        const said = () => errors.mock.calls.map((c) => String(c[0]));
        const alert = (run: string) =>
          `${JOB_ALERT} search: ${run}: 21 products written, 1 not written: ids=${bad}`;

        // At night: the others are written, what is gone is removed, one alert names the product.
        await onlyStray();
        errors.mockClear();
        await searchReindexJob(container);
        expect(await inIndex()).toEqual(good);
        expect(said()).toEqual([alert("nightly reindex")]);

        // By hand: the same, and the command fails.
        await onlyStray();
        await expect(searchReindexScript({ container, args: [] })).rejects.toThrow(
          `21 products written, 1 not written: ids=${bad}`,
        );
        expect(await inIndex()).toEqual(good);

        // After an update that changed the settings: they are applied, and the rebuild is not
        // repeated every five minutes because of one product.
        await searchSettingsJob(container); // nothing to do: forgets what another test left
        await onlyStray();
        await updateSettings(cfg, { synonyms: { a: ["b"] } });
        errors.mockClear();
        await searchSettingsJob(container);
        await searchSettingsJob(container);
        expect(await inIndex()).toEqual(good);
        expect(await searchSettingsApplied(cfg, await wantedSearchSettings(container))).toBe(true);
        expect(said()).toEqual([alert("rebuild after an update")]);

        // Every product is refused (22 here): the run fails, the settings stay as they were, and
        // the next round tries again.
        await onlyStray();
        await updateSettings(cfg, { synonyms: { a: ["b"] } });
        errors.mockClear();
        const realFetch = globalThis.fetch;
        let writes = 0;
        const spy = jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
          if (init?.method !== "POST" || !String(input).includes("/documents?"))
            return realFetch(input as never, init);
          writes += 1;
          const docs = JSON.parse(String(init.body)) as { id: string }[];
          const body = JSON.stringify(docs.map((d) => ({ ...d, id: `${d.id} x` })));
          return realFetch(input as never, { ...init, body });
        });
        await searchSettingsJob(container);
        spy.mockRestore();
        expect(writes).toBeLessThanOrEqual(43);
        expect(said()).toEqual([
          expect.stringMatching(
            /^\[search\] settings rebuild failed: more than 20 products refused, the first: .*invalid_document_id$/,
          ),
        ]);
        expect(await searchSettingsApplied(cfg, await wantedSearchSettings(container))).toBe(false);
        expect(await inIndex()).toEqual(["prod_stray3"]);
        await searchSettingsJob(container);
        expect(await inIndex()).toEqual(good);
        expect(await searchSettingsApplied(cfg, await wantedSearchSettings(container))).toBe(true);
        errors.mockRestore();
      });
    });
  },
});
