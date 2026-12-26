import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  importCatalogue,
  type ImportCategory,
  type ImportProduct,
  reportCsv,
} from "../../src/lib/import-catalogue";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
  seedStore,
} from "../../src/lib/seed-store";
import type { CategoryFacet } from "../../src/lib/category-facets";
import { categoryAttributeLinkWorkflow } from "../../src/workflows/attribute/category-attribute-link";
import { updateAttributeWorkflow } from "../../src/workflows/attribute/update-attribute";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(120 * 1000);

// CLIENT=<id> picks the store the suite seeds (default: the first in clients/), so it can be run
// once per client (issue 113).
const clients = loadAllClients();
const client = clients.find((c) => c.id === process.env.CLIENT) ?? clients[0];

const categories: ImportCategory[] = [
  { handle: "cctv-camera", parent: null, name: "CCTV Camera", name_bn: "সিসিটিভি ক্যামেরা" },
  { handle: "ip-camera", parent: "cctv-camera", name: "IP Camera", name_bn: "আইপি ক্যামেরা" },
];

async function categoryMeta(container: MedusaContainer) {
  const cats = await container.resolve(Modules.PRODUCT).listProductCategories({});
  return Object.fromEntries(cats.map((c) => [c.handle, c.metadata ?? null]));
}

function product(erpId: number, overrides: Partial<ImportProduct> = {}): ImportProduct {
  return {
    erp_id: erpId,
    external_id: String(erpId),
    sku: `SKU-${erpId}`,
    handle: `test-camera-${erpId}`,
    name: `Test camera ${erpId}`,
    erp_name: `TEST CAMERA ${erpId}`,
    model_number: `TC-${erpId}`,
    mpn: `TC-${erpId}`,
    brand: { name: "Uniview", handle: "uniview" },
    category: { handle: "ip-camera", path: "cctv-camera/ip-camera", is_leaf: true },
    prices: { cash: 5000, card: null, cost: 4200.4 },
    call_for_price: false,
    metadata: {},
    warranty: 2,
    content: { short_description: "A camera.", key_specs: { Lens: "2.8 mm" }, features: [] },
    research: { confidence: "high" },
    attributes: { resolution_mp: 4, signal: "ip" },
    needs_check: false,
    status: "published",
    published: true,
    ...overrides,
  };
}

const fixture: ImportProduct[] = [
  product(1, { attributes: { resolution_mp: 4, power: "PoE/12V" } }),
  product(2, {
    prices: { cash: null, card: null, cost: null },
    call_for_price: true,
    status: "call_for_price",
  }),
  product(3, { status: "draft", published: false, brand: null, attributes: { channels: "many" } }),
  product(4, { status: "excluded", published: false }),
];

async function productRows(container: MedusaContainer) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: [
      "id",
      "external_id",
      "status",
      "handle",
      "categories.handle",
      "brand.handle",
      "attribute_values.value_number",
      "attribute_values.value_list",
      "attribute_values.attribute.key",
      "variants.id",
      "variants.sku",
      "variants.allow_backorder",
      "variants.manage_inventory",
      "variants.prices.amount",
      "variants.inventory_items.inventory.location_levels.stocked_quantity",
    ],
  });
  type Row = {
    id: string;
    external_id: string;
    status: string;
    categories: { handle: string }[];
    brand: { handle: string } | null;
    attribute_values: {
      value_number: number | null;
      value_list: string[] | null;
      attribute: { key: string };
    }[];
    variants: {
      id: string;
      allow_backorder: boolean;
      manage_inventory: boolean;
      prices: { amount: number }[];
      inventory_items: { inventory: { location_levels: { stocked_quantity: number }[] } }[];
    }[];
  };
  return new Map((data as unknown as Row[]).map((r) => [r.external_id, r]));
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("import-catalogue (#64)", () => {
      beforeEach(async () => {
        await seedStore(getContainer(), client!);
      });

      it("dry run reports the plan and writes nothing", async () => {
        const container = getContainer();
        const result = await importCatalogue(
          container,
          { categories, products: fixture },
          { dryRun: true },
        );
        expect(result.counts).toMatchObject({
          create: 3,
          skip: 1,
          categories: 2,
          brands: 1,
          shipping_profiles: 3,
        });
        expect((await productRows(container)).size).toBe(0);
      });

      it("#756: imported products get the default shipping profile; checkout works (delivery + pickup)", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        const result = await importCatalogue(container, { categories, products: fixture });
        expect(result.counts.shipping_profiles).toBe(3);
        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product",
          fields: ["external_id", "shipping_profile.id", "variants.id"],
          filters: { external_id: ["1", "2", "3"] },
        });
        const products = data as {
          external_id: string;
          shipping_profile?: { id: string };
          variants: { id: string }[];
        }[];
        for (const p of products)
          expect([p.external_id, p.shipping_profile?.id]).toEqual([p.external_id, profile!.id]);

        // A product imported before the fix (no profile) gets it on re-import; then nothing to do.
        const p1 = products.find((p) => p.external_id === "1")!;
        const productId = (await productRows(container)).get("1")!.id;
        await container.resolve(ContainerRegistrationKeys.LINK).dismiss({
          [Modules.PRODUCT]: { product_id: productId },
          [Modules.FULFILLMENT]: { shipping_profile_id: profile!.id },
        });
        expect(
          (await importCatalogue(container, { categories, products: fixture })).counts
            .shipping_profiles,
        ).toBe(1);
        expect(
          (await importCatalogue(container, { categories, products: fixture })).counts
            .shipping_profiles,
        ).toBe(0);

        // Stock for the checkout (the loader sets 0 until the go-live count).
        const { data: variants } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product_variant",
          fields: ["inventory_items.inventory_item_id"],
          filters: { id: p1.variants[0]!.id },
        });
        const itemId = (variants[0] as { inventory_items: { inventory_item_id: string }[] })
          .inventory_items[0]!.inventory_item_id;
        await container.resolve(Modules.INVENTORY).updateInventoryLevels([
          {
            inventory_item_id: itemId,
            location_id: seeded.locationIds[0]!,
            stocked_quantity: 10,
          },
        ]);

        const headers = { "x-publishable-api-key": seeded.publishableKey };
        const options = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        for (const [code, provider] of [
          [DELIVERY_DHAKA, COD_PROVIDER],
          [STORE_PICKUP, SHOWROOM_PROVIDER],
        ] as const) {
          const { data: created } = await api.post(
            "/store/carts",
            {
              region_id: seeded.regionId,
              email: "shopper@example.com",
              shipping_address: {
                first_name: "Test",
                last_name: "Shopper",
                address_1: "Road 1",
                city: "Dhaka",
                country_code: "bd",
                phone: "01700000000",
              },
            },
            { headers },
          );
          const cartId = created.cart.id as string;
          await api.post(
            `/store/carts/${cartId}/line-items`,
            { variant_id: p1.variants[0]!.id, quantity: 1 },
            { headers },
          );
          const option = options.find((o) => o.type.code === code)!;
          await api.post(
            `/store/carts/${cartId}/shipping-methods`,
            { option_id: option.id },
            { headers },
          );
          const {
            data: { payment_collection },
          } = await api.post("/store/payment-collections", { cart_id: cartId }, { headers });
          await api.post(
            `/store/payment-collections/${payment_collection.id}/payment-sessions`,
            { provider_id: provider },
            { headers },
          );
          const done = await api.post(
            `/store/carts/${cartId}/` + "complete",
            {},
            {
              headers,
              validateStatus: () => true,
            },
          );
          expect([code, done.data.type, JSON.stringify(done.data.error ?? "")]).toEqual([
            code,
            "order",
            '""',
          ]);
        }
      });

      it("imports products, categories, brands, prices, cost, attributes and stock levels", async () => {
        const container = getContainer();
        const result = await importCatalogue(container, { categories, products: fixture });
        expect(result.counts).toMatchObject({ create: 3, update: 0, skip: 1 });

        const rows = await productRows(container);
        expect([...rows.keys()].sort()).toEqual(["1", "2", "3"]); // excluded row skipped

        const p1 = rows.get("1")!;
        expect(p1.status).toBe("published");
        expect(p1.categories.map((c) => c.handle)).toEqual(["ip-camera"]);
        expect(p1.brand?.handle).toBe("uniview");
        expect(p1.variants[0]!.prices.map((p) => p.amount)).toEqual([5000]);
        expect(p1.variants[0]!.allow_backorder).toBe(false);
        expect(p1.variants[0]!.manage_inventory).toBe(true);
        // Stock is not imported from the ERP: 0 at the showroom until the go-live count.
        expect(
          p1.variants[0]!.inventory_items[0]!.inventory.location_levels.map(
            (l) => l.stocked_quantity,
          ),
        ).toEqual([0]);
        const attrs = Object.fromEntries(
          p1.attribute_values.map((v) => [v.attribute.key, v.value_number ?? v.value_list]),
        );
        expect(attrs).toEqual({ resolution_mp: 4, power: ["poe", "12v"] }); // enum_multi

        // Call for price: no price, flagged; draft stays draft and has no brand.
        expect(rows.get("2")!.variants[0]!.prices).toEqual([]);
        expect(rows.get("3")!.status).toBe("draft");
        expect(rows.get("3")!.brand ?? null).toBeNull();

        const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        const infos = await pricing.listVariantPriceInfos({});
        expect(
          infos.find((i) => i.variant_id === rows.get("2")!.variants[0]!.id)?.call_for_price,
        ).toBe(true);
        const costs = await pricing.listVariantCosts({});
        expect(costs.map((c) => Number(c.cost_amount)).sort()).toEqual([4200, 4200]); // whole taka

        // An invalid attribute value is reported; the product is still imported.
        expect(result.rows.find((r) => r.erp_id === 3)?.notes).toMatch(
          /channels.*must be a number/,
        );
      });

      it("shared catalogue (#113): a file without cost or stock writes no cost and touches neither", async () => {
        const container = getContainer();
        const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        const inventory = container.resolve(Modules.INVENTORY);
        // What a client with `catalogueFrom` gets: no `prices.cost`, the shop's own SKU prefix.
        const shared = [1, 2].map((id) =>
          product(id, { sku: `ARX-000${id}`, prices: { cash: 5000, card: null } }),
        );
        const first = await importCatalogue(container, { categories, products: shared });
        expect(first.counts).toMatchObject({ create: 2, update: 0 });
        expect(await pricing.listVariantCosts({})).toEqual([]);
        const rows = await productRows(container);
        expect(rows.get("1")!.variants[0]!.prices.map((p) => p.amount)).toEqual([5000]);
        expect((rows.get("1")!.variants[0] as unknown as { sku: string }).sku).toBe("ARX-0001");

        // Staff enter their own cost and the go-live count sets the stock; a re-import keeps both.
        const variantId = rows.get("1")!.variants[0]!.id;
        await pricing.createVariantCosts([
          { variant_id: variantId, cost_amount: 3900, source: "manual" },
        ]);
        const levels = await inventory.listInventoryLevels({});
        expect(levels.map((l) => l.stocked_quantity)).toEqual([0, 0]);
        await inventory.updateInventoryLevels(
          levels.map((l) => ({
            inventory_item_id: l.inventory_item_id,
            location_id: l.location_id,
            stocked_quantity: 7,
          })),
        );
        const again = await importCatalogue(container, { categories, products: shared });
        expect(again.counts).toMatchObject({ create: 0, update: 0, unchanged: 2 });
        expect(
          (await pricing.listVariantCosts({})).map((c) => [c.variant_id, Number(c.cost_amount)]),
        ).toEqual([[variantId, 3900]]);
        expect(
          (await inventory.listInventoryLevels({})).map((l) => Number(l.stocked_quantity)),
        ).toEqual([7, 7]);
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        expect(await audit.listAuditEntries({ action: "cost.update" })).toEqual([]);
      });

      it("a second run creates nothing; a changed price is updated", async () => {
        const container = getContainer();
        await importCatalogue(container, { categories, products: fixture });
        const before = await productRows(container);

        const again = await importCatalogue(container, { categories, products: fixture });
        expect(again.counts).toMatchObject({
          create: 0,
          update: 0,
          unchanged: 3,
          categories: 0,
          brands: 0,
        });

        const changed = fixture.map((p) =>
          p.erp_id === 1 ? { ...p, prices: { ...p.prices, cash: 5500, cost: 4300 } } : p,
        );
        const refresh = await importCatalogue(container, { categories, products: changed });
        expect(refresh.counts).toMatchObject({ create: 0, update: 1, unchanged: 2 });

        const after = await productRows(container);
        expect(after.size).toBe(before.size);
        expect(after.get("1")!.variants[0]!.prices.map((p) => p.amount)).toEqual([5500]);
        const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        const [cost] = await pricing.listVariantCosts({
          variant_id: after.get("1")!.variants[0]!.id,
        });
        expect(Number(cost!.cost_amount)).toBe(4300);
        // The refresh is audited as the system, before → after (#294, #67); the first import
        // and the unchanged second run are not.
        const entries = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ source: "system" }, { order: { action: "ASC" } });
        const variantId = after.get("1")!.variants[0]!.id;
        expect(
          entries.map((e) => [e.action, e.entity_id, e.actor_user_id, e.before, e.after]),
        ).toEqual([
          ["cost.update", variantId, null, { cost_amount: 4200 }, { cost_amount: 4300 }],
          [
            "price.update",
            variantId,
            null,
            { amount: 5000, currency_code: "bdt" },
            { amount: 5500, currency_code: "bdt" },
          ],
        ]);
        // Levels are not duplicated by re-runs.
        const levels = await container.resolve(Modules.INVENTORY).listInventoryLevels({});
        expect(levels).toHaveLength(3);
      });

      it("issue 1910: the dry run and the report say that cost or call for price changes, without the amounts", async () => {
        const container = getContainer();
        await importCatalogue(container, { categories, products: fixture });
        const changed = fixture.map((p) =>
          p.erp_id === 1
            ? { ...p, prices: { ...p.prices, cost: 4321 } }
            : p.erp_id === 2
              ? { ...p, call_for_price: false, prices: { ...p.prices, cost: 1234 } }
              : p,
        );
        for (const dryRun of [true, false]) {
          const { counts, rows } = await importCatalogue(
            container,
            { categories, products: changed },
            { dryRun },
          );
          expect(counts).toMatchObject({ update: 2, unchanged: 1 });
          expect(rows.slice(0, 3).map((r) => [r.erp_id, r.action, r.notes])).toEqual(
            expect.arrayContaining([
              [1, "update", "cost changed"],
              [2, "update", "cost added; call for price: yes → no"],
            ]),
          );
          expect(reportCsv(rows)).not.toMatch(/4321|1234|4200/);
        }
        const again = await importCatalogue(container, { categories, products: changed });
        expect(again.counts).toMatchObject({ update: 0, unchanged: 3 });
        // The old call for price stays in the activity log.
        const log = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ source: "system", action: "price.update" });
        const variantId = (await productRows(container)).get("2")!.variants[0]!.id;
        expect(log.map((e) => [e.entity_id, e.before, e.after])).toEqual([
          [variantId, { call_for_price: true }, { call_for_price: false }],
        ]);
      });

      it("issue 1910: a load that stops leaves its new products as drafts; the next one completes and publishes them", async () => {
        const container = getContainer();
        const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const stop = jest
          .spyOn(Object.getPrototypeOf(attributes), "createProductAttributeValues")
          .mockRejectedValueOnce(new Error("stopped"));
        await expect(importCatalogue(container, { categories, products: fixture })).rejects.toThrow(
          "stopped",
        );
        stop.mockRestore();
        const half = await productRows(container);
        expect([1, 2, 3].map((n) => half.get(String(n))!.status)).toEqual([
          "draft",
          "draft",
          "draft",
        ]);

        const next = await importCatalogue(container, { categories, products: fixture });
        expect(next.counts).toMatchObject({ create: 0, update: 3 });
        const after = await productRows(container);
        // 3 is a draft in the file.
        expect([1, 2, 3].map((n) => after.get(String(n))!.status)).toEqual([
          "published",
          "published",
          "draft",
        ]);
        expect(after.get("1")!.attribute_values).toHaveLength(2);
        expect(
          (await importCatalogue(container, { categories, products: fixture })).counts,
        ).toMatchObject({ update: 0, unchanged: 3 });
      });

      it("issue 840: a variant whose Sold by staff set keeps its price and call for price", async () => {
        const container = getContainer();
        await importCatalogue(container, { categories, products: fixture });
        const rows = await productRows(container);
        const coil = rows.get("1")!.variants[0]!.id;
        const plain = rows.get("2")!.variants[0]!.id;
        // Staff turn product 1's variant into a coil at their own price.
        await updateProductVariantsWorkflow(container).run({
          input: {
            selector: { id: coil },
            update: {
              metadata: { sold_by: "piece", metre_min: 1, metre_step: 1 },
              prices: [{ currency_code: "bdt", amount: 15000 }],
            },
          },
        });
        const changed = fixture.map((p) => ({
          ...p,
          call_for_price: true,
          prices: { ...p.prices, cash: 35 },
        }));
        const dry = await importCatalogue(
          container,
          { categories, products: changed },
          { dryRun: true },
        );
        expect(dry.rows.find((r) => r.erp_id === 1)!.notes).toBe("kept: staff sale unit");

        const again = await importCatalogue(container, { categories, products: changed });
        expect(again.rows.find((r) => r.erp_id === 1)).toMatchObject({
          action: "update",
          notes: "kept: staff sale unit",
        });
        const after = await productRows(container);
        expect(after.get("1")!.variants[0]!.prices.map((p) => p.amount)).toEqual([15000]);
        // A variant staff have not configured is refreshed as before.
        expect(after.get("2")!.variants[0]!.prices.map((p) => p.amount)).toEqual([35]);
        const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        const flag = async (variant_id: string) =>
          (await pricing.listVariantPriceInfos({ variant_id }))[0]!.call_for_price;
        expect(await flag(coil)).toBe(false);
        expect(await flag(plain)).toBe(true);
      });

      it("re-import with no cash price removes the price: no calculated price, add-to-cart fails", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        const headers = { "x-publishable-api-key": seeded.publishableKey };
        const one = [product(1)];
        await importCatalogue(container, { categories, products: one });
        const row = (await productRows(container)).get("1")!;
        const variantId = row.variants[0]!.id;

        // Give it stock, so the only reason add-to-cart can fail is the missing price.
        const inventory = container.resolve(Modules.INVENTORY);
        const [level] = await inventory.listInventoryLevels({});
        await inventory.updateInventoryLevels([
          {
            inventory_item_id: level!.inventory_item_id,
            location_id: level!.location_id,
            stocked_quantity: 5,
          },
        ]);
        const addToCart = async () => {
          const cart = await api.post("/store/carts", { region_id: seeded.regionId }, { headers });
          return api.post(
            `/store/carts/${cart.data.cart.id}/line-items`,
            { variant_id: variantId, quantity: 1 },
            { headers, validateStatus: () => true },
          );
        };
        expect((await addToCart()).status).toBe(200);

        const result = await importCatalogue(container, {
          categories,
          products: [product(1, { prices: { cash: null, card: null, cost: null } })],
        });
        expect(result.rows[0]).toMatchObject({ action: "update", notes: "price 5000 → none" });

        const res = await api.get(
          `/store/products/${row.id}?region_id=${seeded.regionId}&fields=*variants.calculated_price`,
          { headers, validateStatus: () => true },
        );
        expect(res.status).toBe(200);
        const storeVariant = res.data.product.variants[0];
        expect(storeVariant.id).toBe(variantId);
        expect(storeVariant.calculated_price?.calculated_amount ?? null).toBeNull();
        expect((await addToCart()).status).toBeGreaterThanOrEqual(400);
      });

      it("noindex reasons: seo_noindex_auto on import, refreshed only while present (#65)", async () => {
        const container = getContainer();
        await seedStore(container, client!);
        const noPhoto = product(1, { metadata: { needs_photo: true, seo_noindex: true } });
        const both = product(2, {
          metadata: { needs_photo: true, seo_noindex: true },
          research: { confidence: "low" },
        });
        await importCatalogue(container, { categories, products: [noPhoto, both] });
        const meta = async (erp: string) => {
          const id = (await productRows(container)).get(erp)!.id;
          const p = await container
            .resolve(Modules.PRODUCT)
            .retrieveProduct(id, { select: ["id", "metadata"] });
          return { id, metadata: p.metadata! };
        };
        expect((await meta("1")).metadata.seo_noindex_auto).toEqual(["no_photo"]);
        expect((await meta("2")).metadata.seo_noindex_auto).toEqual(["no_photo", "unchecked_copy"]);

        // Copy got checked: the re-import refreshes the reasons.
        const checked = product(2, { metadata: { needs_photo: true, seo_noindex: true } });
        const again = await importCatalogue(container, {
          categories,
          products: [noPhoto, checked],
        });
        expect(again.rows.find((r) => r.erp_id === 2)!.notes).toContain(
          "noindex reasons: no_photo",
        );
        expect((await meta("2")).metadata.seo_noindex_auto).toEqual(["no_photo"]);

        // Photos attached (thumbnail set): a re-import no longer counts "no_photo".
        const { id: id2 } = await meta("2");
        await container
          .resolve(Modules.PRODUCT)
          .updateProducts(id2, { thumbnail: "https://media.example.test/products/p2-400.jpg" });
        await importCatalogue(container, { categories, products: [noPhoto, both] });
        expect((await meta("2")).metadata.seo_noindex_auto).toEqual(["unchecked_copy"]);
        await importCatalogue(container, { categories, products: [noPhoto, checked] });
        const lifted = (await meta("2")).metadata;
        expect(lifted).not.toHaveProperty("seo_noindex");
        expect(lifted).not.toHaveProperty("seo_noindex_auto");
        const headers = {
          "x-publishable-api-key": (await seedStore(container, client!)).publishableKey,
        };
        const store = await api.get(`/store/products/${(await meta("1")).id}?fields=+metadata`, {
          headers,
        });
        expect(store.data.product.metadata.seo_noindex).toBe(true);
        expect(store.data.product.metadata).not.toHaveProperty("seo_noindex_auto");

        // Staff saved seo_noindex (the key is gone): a re-import leaves the flag alone.
        const { id } = await meta("1");
        await container
          .resolve(Modules.PRODUCT)
          .updateProducts(id, { metadata: { seo_noindex: false, seo_noindex_auto: "" } });
        await importCatalogue(container, { categories, products: [noPhoto, checked] });
        const staff = (await meta("1")).metadata;
        expect(staff.seo_noindex).toBe(false);
        expect(staff).not.toHaveProperty("seo_noindex_auto");
      });

      it("copyApproved: unchecked_copy is not added, and is removed on re-import", async () => {
        const container = getContainer();
        await seedStore(container, client!);
        const low = (erp: number, needsPhoto: boolean) =>
          product(erp, {
            metadata: { seo_noindex: true, ...(needsPhoto ? { needs_photo: true as const } : {}) },
            research: { confidence: "low" },
          });
        const noCopy = product(4, {
          metadata: { seo_noindex: true },
          content: { short_description: "", key_specs: {}, features: [] },
          research: null,
        });
        const meta = async (erp: string) => {
          const id = (await productRows(container)).get(erp)!.id;
          const p = await container
            .resolve(Modules.PRODUCT)
            .retrieveProduct(id, { select: ["id", "metadata"] });
          return { id, metadata: p.metadata! };
        };
        // Before the approval: 1 and 2 are noindex for unchecked copy; 3 is owned by staff.
        const before = [low(1, false), low(2, true), low(3, false)];
        await importCatalogue(container, { categories, products: before });
        expect((await meta("1")).metadata.seo_noindex_auto).toEqual(["unchecked_copy"]);
        await container.resolve(Modules.PRODUCT).updateProducts((await meta("3")).id, {
          metadata: { seo_noindex: true, seo_noindex_auto: "" },
        });

        await importCatalogue(
          container,
          { categories, products: [...before, noCopy, low(5, false)] },
          { copyApproved: true },
        );
        // Photo + approved copy: indexable. No photo: `no_photo` stays.
        expect((await meta("1")).metadata).not.toHaveProperty("seo_noindex");
        expect((await meta("1")).metadata).not.toHaveProperty("seo_noindex_auto");
        expect((await meta("2")).metadata).toMatchObject({
          seo_noindex: true,
          seo_noindex_auto: ["no_photo"],
        });
        // Staff saved the flag: never overridden.
        expect((await meta("3")).metadata.seo_noindex).toBe(true);
        expect((await meta("3")).metadata).not.toHaveProperty("seo_noindex_auto");
        // No description at all: there is no copy to approve.
        expect((await meta("4")).metadata.seo_noindex_auto).toEqual(["unchecked_copy"]);
        // Created after the approval from a merged file that still carries the flag.
        expect((await meta("5")).metadata).not.toHaveProperty("seo_noindex");
      });

      it("ownCopy: unapproved_copy noindex until the shop's own copy; copy refresh keeps staff edits", async () => {
        const container = getContainer();
        await seedStore(container, client!);
        const shared = (erp: number) =>
          product(erp, {
            metadata: { seo_noindex: true },
            content: {
              short_description: "Shared text.",
              key_specs: { Lens: "2.8 mm" },
              features: [],
            },
          });
        const own = (erp: number, text = "Own text.") =>
          product(erp, {
            name: `Own camera ${erp}`,
            own_copy: true,
            content: {
              short_description: text,
              key_specs: { Channels: "8" },
              features: ["Remote view"],
            },
          });
        const read = async (erp: string) => {
          const id = (await productRows(container)).get(erp)!.id;
          const p = await container
            .resolve(Modules.PRODUCT)
            .retrieveProduct(id, { select: ["id", "handle", "title", "description", "metadata"] });
          return {
            id,
            handle: p.handle,
            title: p.title,
            description: p.description,
            metadata: p.metadata!,
          };
        };
        const rule = { copyApproved: true, ownCopy: true };

        // First load: shared text, noindex for unapproved copy (copyApproved does not count).
        await importCatalogue(
          container,
          { categories, products: [shared(1), shared(2), shared(3)] },
          rule,
        );
        expect((await read("1")).metadata).toMatchObject({
          seo_noindex: true,
          seo_noindex_auto: ["unapproved_copy"],
        });
        // Whose text (issue 303): shared text is not marked.
        expect((await read("1")).metadata).not.toHaveProperty("content_status");
        // Product 4 got the shop's text before this shop wrote its own copy: not marked either.
        await importCatalogue(
          container,
          { categories, products: [own(4)] },
          { copyApproved: true },
        );
        expect((await read("4")).metadata).not.toHaveProperty("content_status");

        const handleBefore = (await read("1")).handle;

        // Staff edit product 2's description: its text is theirs from now on.
        await container
          .resolve(Modules.PRODUCT)
          .updateProducts((await read("2")).id, { description: "Staff text." });

        // The owner approves both: 1 gets the own copy and is indexable; 2 keeps the staff text
        // and stays noindex, as its page does not show the approved words.
        const result = await importCatalogue(
          container,
          // The file now carries another handle for product 1: the name is refreshed, the URL is
          // not (issue 765: a changed name never moves the product's address).
          {
            categories,
            products: [{ ...own(1), handle: "renamed-by-the-file" }, own(2), shared(3), own(4)],
          },
          rule,
        );
        const one = await read("1");
        expect(one).toMatchObject({ title: "Own camera 1", description: "Own text." });
        expect(one.handle).toBe(handleBefore);
        expect(one.metadata).toMatchObject({
          key_specs: { Channels: "8" },
          features: ["Remote view"],
        });
        expect(one.metadata).not.toHaveProperty("seo_noindex");
        expect(one.metadata).not.toHaveProperty("seo_noindex_auto");
        expect(result.rows.find((r) => r.erp_id === 1)!.notes).toContain("copy refreshed");
        // The page shows the shop's own copy: marked as our own text.
        expect(one.metadata.content_status).toBe("unique");
        // 4 already showed these words and nobody had marked it: marked without a text change.
        expect((await read("4")).metadata.content_status).toBe("unique");
        expect(result.rows.find((r) => r.erp_id === 4)!.notes).toContain("marked: own text");
        const two = await read("2");
        expect(two).toMatchObject({ title: "Test camera 2", description: "Staff text." });
        expect(two.metadata).toMatchObject({
          seo_noindex: true,
          seo_noindex_auto: ["unapproved_copy"],
        });
        expect(result.rows.find((r) => r.erp_id === 2)!.notes).toContain("kept: staff copy");
        // Staff text is whatever staff mark it: the loader says nothing about it.
        expect(two.metadata).not.toHaveProperty("content_status");

        // Staff rewrite 3 and mark it their own; staff mark 4 as the distributor's copy.
        const three = await read("3");
        await container.resolve(Modules.PRODUCT).updateProducts(three.id, {
          description: "Staff text 3.",
          metadata: { ...three.metadata, content_status: "unique" },
        });
        const four = await read("4");
        await container.resolve(Modules.PRODUCT).updateProducts(four.id, {
          metadata: { ...four.metadata, content_status: "distributor_copy" },
        });

        // The owner's call: force-copy puts the approved text on 2, which then is indexable.
        const forced = await importCatalogue(
          container,
          { categories, products: [own(2), shared(3), own(4)] },
          { ...rule, forceCopy: true },
        );
        expect(forced.rows[0]!.notes).toContain("copy replaced staff text");
        const twoAfter = await read("2");
        expect(twoAfter.description).toBe("Own text.");
        expect(twoAfter.metadata).not.toHaveProperty("seo_noindex");
        expect(twoAfter.metadata.content_status).toBe("unique");
        // 3 shows the shared text again: the mark staff gave their own text is gone.
        const threeAfter = await read("3");
        expect(threeAfter.description).toBe("Shared text.");
        expect(threeAfter.metadata).not.toHaveProperty("content_status");
        // 4's text did not change, so the staff mark stays.
        expect((await read("4")).metadata.content_status).toBe("distributor_copy");

        // A corrected approval reaches 1 again; a re-run with the same file changes nothing.
        await importCatalogue(container, { categories, products: [own(1, "Fixed text.")] }, rule);
        expect((await read("1")).description).toBe("Fixed text.");
        // The page was already marked: the approval of the new words keeps the mark (issue 1739).
        expect((await read("1")).metadata.content_status).toBe("unique");
        const again = await importCatalogue(
          container,
          { categories, products: [own(1, "Fixed text.")] },
          rule,
        );
        expect(again.rows[0]).toMatchObject({ action: "unchanged" });
      });

      it("public metadata only: ERP name, review flags and confidence stay in the report", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        const headers = { "x-publishable-api-key": seeded.publishableKey };
        const p1 = product(1, {
          needs_check: true,
          metadata: { unit: "m", sell_by_length: true, seo_noindex: true },
        });
        const result = await importCatalogue(container, { categories, products: [p1] });
        expect(result.rows[0]).toMatchObject({
          erp_name: "TEST CAMERA 1",
          needs_check: true,
          research_confidence: "high",
        });
        expect(reportCsv(result.rows)).toContain("TEST CAMERA 1");

        const id = (await productRows(container)).get("1")!.id;
        const res = await api.get(`/store/products/${id}?fields=+metadata`, { headers });
        expect(Object.keys(res.data.product.metadata).sort()).toEqual(
          [
            "features",
            "key_specs",
            "model_number",
            "mpn",
            "sell_by_length",
            "seo_noindex",
            "unit",
            "warranty",
          ].sort(),
        );
        expect(JSON.stringify(res.data)).not.toMatch(/TEST CAMERA|needs_check|research_confidence/);

        // Products from an earlier loader version lose their non-public keys on re-import.
        await container
          .resolve(Modules.PRODUCT)
          .updateProducts(id, { metadata: { erp_name: "TEST CAMERA 1", needs_check: true } });
        const again = await importCatalogue(container, { categories, products: [p1] });
        expect(again.rows[0]!.notes).toBe("removed metadata: erp_name needs_check");
        const after = await api.get(`/store/products/${id}?fields=+metadata`, { headers });
        expect(after.data.product.metadata).not.toHaveProperty("erp_name");
        expect(after.data.product.metadata).not.toHaveProperty("needs_check");
        expect(after.data.product.metadata.model_number).toBe("TC-1");
      });

      it("re-import promotes an imported draft, but never overrides a status staff changed", async () => {
        const container = getContainer();
        const drafts = [1, 2, 3].map((n) => product(n, { status: "draft", published: false }));
        await importCatalogue(container, { categories, products: drafts });
        const ids = await productRows(container);
        const products = container.resolve(Modules.PRODUCT);
        // Staff edits: #2 published by hand, #3 moved to "proposed". Both differ from
        // import_status ("draft"), so the loader leaves them alone.
        await products.updateProducts(ids.get("2")!.id, { status: ProductStatus.PUBLISHED });
        await products.updateProducts(ids.get("3")!.id, { status: ProductStatus.PROPOSED });

        const nowPublished = [1, 2, 3].map((n) => product(n));
        const result = await importCatalogue(container, { categories, products: nowPublished });
        const after = await productRows(container);
        expect(after.get("1")!.status).toBe("published"); // promoted
        expect(after.get("2")!.status).toBe("published");
        expect(after.get("3")!.status).toBe("proposed"); // staff edit kept
        expect(result.rows.find((r) => r.erp_id === 1)!.notes).toBe("draft → published");
        expect(result.rows.find((r) => r.erp_id === 3)!.action).toBe("unchanged");

        // Staff unpublish #1 (back to draft, import_status says published) → not re-promoted.
        await products.updateProducts(after.get("1")!.id, { status: ProductStatus.DRAFT });
        await importCatalogue(container, { categories, products: nowPublished });
        expect((await productRows(container)).get("1")!.status).toBe("draft");
      });

      it("categories get their Bangla name; existing ones are filled, never overwritten", async () => {
        const container = getContainer();
        await importCatalogue(container, { categories, products: [] });
        expect(await categoryMeta(container)).toEqual({
          "cctv-camera": { name_bn: "সিসিটিভি ক্যামেরা" },
          "ip-camera": { name_bn: "আইপি ক্যামেরা" },
        });

        // Staff renamed one in Bangla; the other lost its name and has other metadata.
        const products = container.resolve(Modules.PRODUCT);
        const cats = await products.listProductCategories({});
        const id = (h: string) => cats.find((c) => c.handle === h)!.id;
        await products.updateProductCategories(id("cctv-camera"), {
          metadata: { name_bn: "স্টাফের নাম" },
        });
        await products.updateProductCategories(id("ip-camera"), {
          metadata: { name_bn: "", icon: "camera" },
        });
        const result = await importCatalogue(container, { categories, products: [] });
        expect(result.counts).toMatchObject({ categories: 0, categories_bn: 1 });
        expect(await categoryMeta(container)).toEqual({
          "cctv-camera": { name_bn: "স্টাফের নাম" },
          "ip-camera": { name_bn: "আইপি ক্যামেরা", icon: "camera" },
        });
      });

      it("#775: categories get their icon; existing ones are filled, never overwritten", async () => {
        const container = getContainer();
        const withIcons = categories.map((c) => ({ ...c, icon: "camera" }));
        // Categories loaded before icons existed in the config.
        await importCatalogue(container, { categories, products: [] });
        const products = container.resolve(Modules.PRODUCT);
        const cats = await products.listProductCategories({});
        const id = (h: string) => cats.find((c) => c.handle === h)!.id;
        // Staff picked an icon for one of them in the admin.
        await products.updateProductCategories(id("cctv-camera"), {
          metadata: { name_bn: "সিসিটিভি ক্যামেরা", icon: "eye" },
        });

        const dry = await importCatalogue(
          container,
          { categories: withIcons, products: [] },
          { dryRun: true },
        );
        expect(dry.counts).toMatchObject({ categories_bn: 0, categories_icon: 1 });
        expect((await categoryMeta(container))["ip-camera"]).toEqual({ name_bn: "আইপি ক্যামেরা" });

        const result = await importCatalogue(container, { categories: withIcons, products: [] });
        expect(result.counts).toMatchObject({
          categories: 0,
          categories_bn: 0,
          categories_icon: 1,
        });
        const expected = {
          "cctv-camera": { name_bn: "সিসিটিভি ক্যামেরা", icon: "eye" },
          "ip-camera": { name_bn: "আইপি ক্যামেরা", icon: "camera" },
        };
        expect(await categoryMeta(container)).toEqual(expected);

        // Re-run: nothing to do.
        const again = await importCatalogue(container, { categories: withIcons, products: [] });
        expect(again.counts).toMatchObject({ categories_bn: 0, categories_icon: 0 });
        expect(await categoryMeta(container)).toEqual(expected);
      });

      it("#504: categories get their Google product category; an admin value is kept", async () => {
        const container = getContainer();
        await importCatalogue(container, { categories, products: [] });
        const products = container.resolve(Modules.PRODUCT);
        const cats = await products.listProductCategories({});
        const cctv = cats.find((c) => c.handle === "cctv-camera")!;
        // Staff chose another category in the admin.
        await products.updateProductCategories(cctv.id, {
          metadata: { ...(cctv.metadata ?? {}), google_product_category: "359" },
        });

        const withGoogle = categories.map((c) => ({ ...c, google_product_category: "362" }));
        await importCatalogue(container, { categories: withGoogle, products: [] });
        const meta = await categoryMeta(container);
        expect(meta["cctv-camera"]).toMatchObject({ google_product_category: "359" });
        expect(meta["ip-camera"]).toMatchObject({ google_product_category: "362" });
      });

      it("new categories are created with their icon", async () => {
        const container = getContainer();
        await importCatalogue(container, {
          categories: [{ handle: "storage", parent: null, name: "Storage", icon: "hdd" }],
          products: [],
        });
        expect(await categoryMeta(container)).toEqual({ storage: { icon: "hdd" } });
      });

      it("#759: links category facets once; the store facets route serves them in rank order", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        const facets: CategoryFacet[] = [
          { category: "ip-camera", attribute: "lens", rank: 2, display: "chip" },
          { category: "ip-camera", attribute: "resolution_mp", rank: 1, display: "checkbox" },
        ];
        const attrs = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);

        const dry = await importCatalogue(
          container,
          { categories, products: [], facets },
          { dryRun: true },
        );
        expect(dry.counts.category_facets).toBe(2);
        expect(await attrs.listCategoryAttributes({})).toHaveLength(0);

        expect(
          (await importCatalogue(container, { categories, products: [], facets })).counts
            .category_facets,
        ).toBe(2);
        const res = await api.get("/store/categories/ip-camera/facets", {
          headers: { "x-publishable-api-key": seeded.publishableKey },
        });
        expect(res.data.facets).toEqual([
          expect.objectContaining({
            key: "resolution_mp",
            label: { en: "Resolution", bn: "রেজোলিউশন" },
            unit: "MP",
            display: "checkbox",
          }),
          expect.objectContaining({
            key: "lens",
            label: { en: "Lens", bn: "লেন্স" },
            display: "chip",
          }),
        ]);

        // Re-run: nothing new, no duplicates.
        const again = await importCatalogue(container, { categories, products: [], facets });
        expect(again.counts.category_facets).toBe(0);
        expect(await attrs.listCategoryAttributes({})).toHaveLength(2);
      });

      it("#1125: a filter staff removed stays removed and staff labels stay after a re-import; adding it back restores it", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        const facets: CategoryFacet[] = [
          { category: "ip-camera", attribute: "lens", rank: 2, display: "chip" },
          { category: "ip-camera", attribute: "resolution_mp", rank: 1, display: "checkbox" },
        ];
        await importCatalogue(container, { categories, products: [], facets });
        const attrs = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const [lens] = await attrs.listAttributes({ key: "lens" });
        const [cat] = await container
          .resolve(Modules.PRODUCT)
          .listProductCategories({ handle: "ip-camera" });
        const actor = { user_id: null, role: null };

        await categoryAttributeLinkWorkflow(container).run({
          input: { category_id: cat!.id, attribute_id: lens!.id, op: "remove", actor },
        });
        await updateAttributeWorkflow(container).run({
          input: {
            id: lens!.id,
            label: { en: "Lens size", bn: "লেন্সের মাপ" },
            unit: "mm",
            actor,
            may_edit_door_facts: false,
          },
        });
        const facetKeys = async () =>
          (
            await api.get("/store/categories/ip-camera/facets", {
              headers: { "x-publishable-api-key": seeded.publishableKey },
            })
          ).data.facets.map((f: { key: string }) => f.key);
        expect(await facetKeys()).toEqual(["resolution_mp"]);

        // The re-import neither brings the filter back nor resets the label.
        const again = await importCatalogue(container, { categories, products: [], facets });
        expect(again.counts.category_facets).toBe(0);
        expect(await facetKeys()).toEqual(["resolution_mp"]);
        const [after] = await attrs.listAttributes({ key: "lens" });
        expect(after).toMatchObject({ label: { en: "Lens size", bn: "লেন্সের মাপ" }, unit: "mm" });

        // Staff add it back: the same row, at the end of the list.
        await categoryAttributeLinkWorkflow(container).run({
          input: { category_id: cat!.id, attribute_id: lens!.id, op: "add", actor },
        });
        expect(await facetKeys()).toEqual(["resolution_mp", "lens"]);
        expect(
          await attrs.listCategoryAttributes({ category_id: cat!.id }, { withDeleted: true }),
        ).toHaveLength(2);
      });

      it("#759: attributes created before their Bangla label get it; staff labels, and labels staff removed, are kept", async () => {
        const container = getContainer();
        const attrs = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        await attrs.createAttributes({ key: "lens", label: { en: "Lens" }, type: "enum" });
        await importCatalogue(container, { categories, products: [] });
        const [channels] = await attrs.listAttributes({ key: "channels" });
        const [resolution] = await attrs.listAttributes({ key: "resolution_mp" });
        expect(resolution!.label.bn).toBeTruthy();
        await attrs.updateAttributes([
          { id: channels!.id, label: { en: "Channels", bn: "স্টাফের লেবেল" } },
        ]);
        await updateAttributeWorkflow(container).run({
          input: {
            id: resolution!.id,
            label: { en: "Resolution" },
            actor: { user_id: "user_1", role: "manager", ip: null },
            may_edit_door_facts: false,
          },
        });
        expect(
          (await importCatalogue(container, { categories, products: [] })).counts.attributes_bn,
        ).toBe(0);
        expect((await attrs.listAttributes({ key: "resolution_mp" }))[0]!.label).toEqual({
          en: "Resolution",
          bn: "",
        });
        expect((await attrs.listAttributes({ key: "lens" }))[0]!.label).toEqual({
          en: "Lens",
          bn: "লেন্স",
        });
        expect((await attrs.listAttributes({ key: "channels" }))[0]!.label).toEqual({
          en: "Channels",
          bn: "স্টাফের লেবেল",
        });
      });

      it("#1818: an empty Bangla label counts as removed by staff only when the activity log shows its old text; options too", async () => {
        const container = getContainer();
        const attrs = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const actor = { user_id: "user_1", role: "manager", ip: null };
        const edit = (id: string, input: Record<string, unknown>) =>
          updateAttributeWorkflow(container).run({
            input: { id, actor, may_edit_door_facts: false, ...input },
          });
        const get = async (key: string) => (await attrs.listAttributes({ key }))[0]!;
        const stored = (list: unknown) => list as Record<string, unknown>;

        // As an older version stored them: empty Bangla that nobody removed.
        await attrs.createAttributes([
          {
            key: "signal",
            label: { en: "Signal", bn: "" },
            type: "enum",
            options: stored([
              { value: "hd_analog", label: { en: "HD analog", bn: "" } },
              { value: "hybrid", label: { en: "Hybrid", bn: "" } },
            ]),
          },
          { key: "audio", label: { en: "Audio", bn: "" }, type: "boolean" },
          {
            key: "power",
            label: { en: "Power", bn: "" },
            type: "enum_multi",
            options: stored([
              { value: "12v", label: { en: "12V DC", bn: "" } },
              { value: "solar", label: { en: "Solar", bn: "" } },
              { value: "battery", label: { en: "Battery", bn: "ব্যাটারি" } },
            ]),
          },
        ]);
        // Staff rename two in English only, and remove the Bangla of an option.
        await edit((await get("audio")).id, { label: { en: "Sound" } });
        await edit((await get("signal")).id, {
          options: [
            { value: "hd_analog", label: { en: "HD analog" } },
            { value: "hybrid", label: { en: "HD + IP" } },
          ],
        });
        await edit((await get("power")).id, {
          options: [
            { value: "12v", label: { en: "12V DC" } },
            { value: "solar", label: { en: "Solar" } },
            { value: "battery", label: { en: "Battery" } },
          ],
        });

        // signal and its option hd_analog, power and its option solar. Not the two renamed ones:
        // the old name's Bangla would not fit.
        const file = { categories, products: [] };
        const dry = await importCatalogue(container, file, { dryRun: true });
        expect(dry.counts.attributes_bn).toBe(4);
        expect((await get("signal")).label.bn).toBe("");
        expect((await importCatalogue(container, file)).counts.attributes_bn).toBe(4);
        expect((await get("signal")).label).toEqual({ en: "Signal", bn: "সিগন্যাল" });
        expect((await get("audio")).label).toEqual({ en: "Sound", bn: "" });
        const bangla = async (key: string) =>
          ((await get(key)).options as unknown as { value: string; label: { bn?: string } }[])
            .filter((o) => o.label.bn)
            .map((o) => [o.value, o.label.bn]);
        expect(await bangla("power")).toEqual([["solar", "সোলার"]]);
        expect(await bangla("signal")).toEqual([["hd_analog", "HD অ্যানালগ"]]);

        // Staff remove a name the import filled in: it stays removed.
        await edit((await get("signal")).id, { label: { en: "Signal" } });
        const again = await importCatalogue(container, file);
        expect(again.counts).toMatchObject({ attributes_bn: 0, attribute_options: 0 });
        expect((await get("signal")).label).toEqual({ en: "Signal", bn: "" });
        expect(await bangla("power")).toEqual([["solar", "সোলার"]]);
      });

      it("#1818: a value that is not an option never stops the import: it is reported and left out, the product keeps its other values", async () => {
        const container = getContainer();
        const attributes = { signal: "ip", resolution_mp: 4 };
        const run = await importCatalogue(container, {
          categories,
          products: [
            product(31, { attributes: { ...attributes, indoor_outdoor: "semi-outdoor" } }),
            product(32, { attributes: { ...attributes, indoor_outdoor: "both" } }),
          ],
        });
        expect(run.counts).toMatchObject({ create: 2, attribute_values_refused: 1 });
        const note = (id: number) => run.rows.find((r) => r.erp_id === id)!.notes;
        expect(note(31)).toContain('attribute refused: Attribute "indoor_outdoor"');
        expect(note(31)).toContain("is not one of indoor, outdoor, both");
        expect(note(32)).not.toContain("refused");
        const keys = Object.fromEntries(
          [...(await productRows(container))].map(([id, p]) => [
            id,
            (
              p as unknown as { attribute_values: { attribute: { key: string } }[] }
            ).attribute_values
              .map((v) => v.attribute.key)
              .sort(),
          ]),
        );
        expect(keys).toEqual({
          "31": ["resolution_mp", "signal"],
          "32": ["indoor_outdoor", "resolution_mp", "signal"],
        });

        // A later file with a refused value: the valid one the product has stays.
        const later = await importCatalogue(container, {
          categories,
          products: [product(32, { attributes: { ...attributes, indoor_outdoor: "roof" } })],
        });
        expect(later.counts.attribute_values_refused).toBe(1);
        const attrs = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const [place] = await attrs.listAttributes({ key: "indoor_outdoor" });
        const kept = await attrs.listProductAttributeValues({ attribute_id: place!.id });
        expect(kept.map((v) => v.value_text)).toEqual(["both"]);
      });

      it("#1818: a re-import never removes a spec; what the file changes is in the report, also in a dry run; a second import changes nothing", async () => {
        const container = getContainer();
        const attrs = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const file = { signal: "ip", resolution_mp: 4 };
        const start = [41, 42, 43, 44, 45, 46].map((id) => product(id, { attributes: file }));
        await importCatalogue(container, { categories, products: start });
        const rows = await productRows(container);
        const id = (erpId: number) => rows.get(String(erpId))!.id;
        // Staff add and change specs. "Weatherproof" was stored before the options existed.
        await attrs.setProductAttributeValues(id(41), {
          ...file,
          audio: true,
          channels: 8,
          indoor_outdoor: "outdoor",
        });
        for (const erpId of [42, 43])
          await attrs.setProductAttributeValues(id(erpId), {
            ...file,
            audio: true,
            indoor_outdoor: "indoor",
          });
        const [place] = await attrs.listAttributes({ key: "indoor_outdoor" });
        const old = await attrs.listProductAttributeValues({
          product_id: [id(42), id(43)],
          attribute_id: place!.id,
        });
        await attrs.updateProductAttributeValues(
          old.map((v) => ({ id: v.id, value_text: "Weatherproof" })),
        );
        await attrs.setProductAttributeValues(id(44), {
          signal: "hybrid",
          resolution_mp: 8,
          audio: true,
          indoor_outdoor: "outdoor",
        });
        await attrs.setProductAttributeValues(id(45), {
          ...file,
          power: ["poe", "12v"],
          indoor_outdoor: "indoor",
        });

        const again = [
          start[0]!,
          start[1]!,
          product(43, { attributes: { ...file, indoor_outdoor: "roof" } }),
          product(44, { attributes: { ...file, indoor_outdoor: "roof" } }),
          product(45, { attributes: { ...file, power: "poe/laser" } }),
          product(46, { attributes: { ...file, audio: false } }),
        ];
        const specs = async () => {
          const out: Record<string, Record<string, unknown>> = {};
          for (const v of await attrs.listProductAttributeValues(
            {},
            { relations: ["attribute"], take: null },
          )) {
            const erpId = [...rows].find(([, p]) => p.id === v.product_id)![0];
            (out[erpId] ??= {})[v.attribute.key] =
              v.value_list ?? v.value_text ?? v.value_bool ?? Number(v.value_number);
          }
          return out;
        };
        const before = await specs();
        const dry = await importCatalogue(
          container,
          { categories, products: again },
          { dryRun: true },
        );
        expect(await specs()).toEqual(before);
        const run = await importCatalogue(container, { categories, products: again });
        const after = await specs();
        expect(after).toEqual({
          "41": { ...file, audio: true, channels: 8, indoor_outdoor: "outdoor" },
          "42": { ...file, audio: true, indoor_outdoor: "Weatherproof" },
          "43": { ...file, audio: true, indoor_outdoor: "Weatherproof" },
          "44": { ...file, audio: true, indoor_outdoor: "outdoor" },
          "45": { ...file, power: ["poe", "12v"], indoor_outdoor: "indoor" },
          "46": { ...file, audio: false },
        });

        // The dry run said the same as the import.
        expect(dry.rows).toEqual(run.rows);
        for (const { counts } of [dry, run])
          expect(counts).toMatchObject({
            update: 2,
            unchanged: 4,
            attribute_values_refused: 3,
            attribute_values_changed: 2,
          });
        const row = (erpId: number) => run.rows.find((r) => r.erp_id === erpId)!;
        expect(row(41)).toMatchObject({ action: "unchanged", notes: "" });
        expect(row(42)).toMatchObject({ action: "unchanged", notes: "" });
        expect(row(43)).toMatchObject({ action: "unchanged" });
        expect(row(43).notes).toMatch(/^attribute refused: Attribute "indoor_outdoor".*roof/);
        expect(row(44)).toMatchObject({ action: "update" });
        expect(row(44).notes).toContain("spec changed: signal hybrid → ip");
        expect(row(44).notes).toContain("spec changed: resolution_mp 8 → 4");
        expect(row(44).notes).toContain('attribute refused: Attribute "indoor_outdoor"');
        expect(row(45).notes).toMatch(/^attribute refused: Attribute "power"/);
        expect(row(46)).toMatchObject({ action: "update", notes: "spec added: audio=false" });

        const second = await importCatalogue(container, { categories, products: again });
        expect(second.counts).toMatchObject({
          update: 0,
          unchanged: 6,
          attribute_values_changed: 0,
        });
        expect(await specs()).toEqual(after);
      });

      it("existing enum attributes get the options they lack (power: solar, battery, usb_5v); a re-run adds nothing", async () => {
        const container = getContainer();
        const attrs = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        await importCatalogue(container, { categories, products: [] });
        // As on a live store: power was created before solar / battery / USB 5 V existed,
        // and staff relabelled one option (kept).
        const [power] = await attrs.listAttributes({ key: "power" });
        const old = [
          { value: "12v", label: { en: "12V DC (staff)", bn: "" } },
          { value: "poe", label: { en: "PoE", bn: "" } },
          { value: "ac", label: { en: "AC", bn: "" } },
        ];
        await attrs.updateAttributes([
          { id: power!.id, options: old as unknown as Record<string, unknown> },
        ]);
        const solar = [product(21, { attributes: { resolution_mp: 3, power: "solar/battery" } })];

        const dry = await importCatalogue(
          container,
          { categories, products: solar },
          { dryRun: true },
        );
        expect(dry.attributeOptions).toEqual(["power: +solar, +battery, +usb_5v"]);
        expect(dry.counts.attribute_options).toBe(3);
        const values = async () =>
          (
            (await attrs.listAttributes({ key: "power" }))[0]!.options as unknown as {
              value: string;
            }[]
          ).map((o) => o.value);
        expect(await values()).toEqual(["12v", "poe", "ac"]);

        const run = await importCatalogue(container, { categories, products: solar });
        expect(run.attributeOptions).toEqual(["power: +solar, +battery, +usb_5v"]);
        expect(await values()).toEqual(["12v", "poe", "ac", "solar", "battery", "usb_5v"]);
        // Existing options are never removed, reordered or relabelled.
        expect((await attrs.listAttributes({ key: "power" }))[0]!.options).toEqual(
          expect.arrayContaining([old[0]]),
        );
        // The solar / battery camera was loaded with that value, not refused.
        expect(run.counts.create).toBe(1);
        const [{ id: productId }] = await container
          .resolve(Modules.PRODUCT)
          .listProducts({ external_id: "21" }, { select: ["id"] });
        const stored = await attrs.listProductAttributeValues(
          { product_id: productId, attribute_id: power!.id },
          { select: ["value_list"] },
        );
        expect(stored.map((v) => v.value_list)).toEqual([["solar", "battery"]]);
        const entries = await audit.listAuditEntries({ action: "attribute.update" });
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          entity_type: "attribute",
          entity_id: power!.id,
          before: { attribute: "power", options: ["12v", "poe", "ac"] },
          after: {
            attribute: "power",
            options: ["12v", "poe", "ac", "solar", "battery", "usb_5v"],
          },
        });

        // Idempotent: nothing to add, no write, no new audit entry.
        const again = await importCatalogue(container, { categories, products: solar });
        expect(again.counts.attribute_options).toBe(0);
        expect(again.attributeOptions).toEqual([]);
        expect(await audit.listAuditEntries({ action: "attribute.update" })).toHaveLength(1);
      });

      it("fails clearly when the store seed has not run", async () => {
        const container = getContainer();
        const [store] = await container.resolve(Modules.STORE).listStores({});
        await container
          .resolve(Modules.STORE)
          .updateStores(store!.id, { default_location_id: null });
        await expect(importCatalogue(container, { categories, products: fixture })).rejects.toThrow(
          /run the store seed first/,
        );
      });
    });
  },
});
