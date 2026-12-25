import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedStore } from "../../src/lib/seed-store";
import { BRAND_MODULE } from "../../src/modules/brand";
import type BrandModuleService from "../../src/modules/brand/service";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(120 * 1000);

const [client] = loadAllClients();
// attribute.options is a JSON column (typed as a record by Medusa) holding [{value, label}].
const options = (values: string[]) =>
  values.map((value) => ({ value })) as unknown as Record<string, unknown>;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("catalogue modules: brand, attribute, pricing_extras (#59, #299, #300)", () => {
      let headers: Record<string, string>;
      let productId: string;
      let variantId: string;
      let brands: BrandModuleService;
      let attributes: AttributeModuleService;
      let pricing: PricingExtrasModuleService;

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        brands = container.resolve(BRAND_MODULE);
        attributes = container.resolve(ATTRIBUTE_MODULE);
        pricing = container.resolve(PRICING_EXTRAS_MODULE);

        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Test IP camera",
                handle: "test-ip-camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: "ERP-1",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 5000 }],
                  },
                ],
              },
            ],
          },
        });
        productId = result[0]!.id;
        variantId = result[0]!.variants[0]!.id;
      });

      it("brand: links to a product and is returned on store product reads", async () => {
        const brand = await brands.createBrands({ name: "Uniview", handle: "uniview" });
        await getContainer()
          .resolve(ContainerRegistrationKeys.LINK)
          .create({
            [Modules.PRODUCT]: { product_id: productId },
            [BRAND_MODULE]: { brand_id: brand.id },
          });

        const res = await api.get(`/store/products/${productId}?fields=+brand.*`, { headers });
        expect(res.data.product.brand).toMatchObject({ name: "Uniview", handle: "uniview" });
      });

      it("brand: linked fields are an exact allowlist; the link cannot walk back to other products", async () => {
        const brand = await brands.createBrands({
          name: "Uniview",
          handle: "uniview",
          website: "https://example.com",
        });
        const { result: drafts } = await createProductsWorkflow(getContainer()).run({
          input: {
            products: [
              {
                title: "Secret draft camera",
                handle: "secret-draft-camera",
                status: ProductStatus.DRAFT,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 77777 }],
                  },
                ],
              },
            ],
          },
        });
        const link = getContainer().resolve(ContainerRegistrationKeys.LINK);
        for (const id of [productId, drafts[0]!.id]) {
          await link.create({
            [Modules.PRODUCT]: { product_id: id },
            [BRAND_MODULE]: { brand_id: brand.id },
          });
        }

        const res = await api.get(
          `/store/products/${productId}?fields=+brand.*,+brand.products.*,+brand.products.variants.prices.*,+brand.products.handle`,
          { headers, validateStatus: () => true },
        );
        const body = JSON.stringify(res.data);
        expect(body).not.toContain("secret-draft-camera");
        expect(body).not.toContain(drafts[0]!.id);
        expect(body).not.toMatch(/\b77777\b/);
        expect(body).not.toContain('"products"');
        if (res.status === 200) {
          // brand.* is shorthand for the public brand fields only.
          expect(Object.keys(res.data.product.brand).sort()).toEqual(
            ["handle", "id", "logo_url", "name"].sort(),
          );
        }

        const list = await api.get(`/store/products?fields=+brand.products.id`, {
          headers,
          validateStatus: () => true,
        });
        expect(JSON.stringify(list.data)).not.toContain(drafts[0]!.id);
      });

      it("brand: handle is unique", async () => {
        await brands.createBrands({ name: "Hikvision", handle: "hikvision" });
        await expect(
          brands.createBrands({ name: "Hikvision 2", handle: "hikvision" }),
        ).rejects.toThrow(/already exists/);
      });

      it("store brand routes list active brands and 404 an unknown or inactive one", async () => {
        await brands.createBrands([
          {
            name: "Dahua",
            handle: "dahua",
            rank: 2,
            content: { seo_title: "Dahua price in Bangladesh" },
          },
          { name: "Uniview", handle: "uniview", rank: 1 },
          { name: "Old brand", handle: "old", is_active: false },
        ]);
        const list = await api.get("/store/brands", { headers });
        expect(list.data.brands.map((b: { handle: string }) => b.handle)).toEqual([
          "uniview",
          "dahua",
        ]);

        expect(list.data).toMatchObject({ count: 2, limit: 50, offset: 0 });

        const page = await api.get("/store/brands?limit=1&offset=1", { headers });
        expect(page.data).toMatchObject({ count: 2, limit: 1, offset: 1 });
        expect(page.data.brands.map((b: { handle: string }) => b.handle)).toEqual(["dahua"]);

        for (const q of ["limit=-1", "limit=abc", "limit=1000", "offset=1.5"]) {
          const bad = await api.get(`/store/brands?${q}`, { headers, validateStatus: () => true });
          expect(bad.status).toBe(400);
        }

        const one = await api.get("/store/brands/dahua", { headers });
        // The brand page's own text (#164) is public: the storefront renders it.
        expect(one.data.brand).toMatchObject({
          name: "Dahua",
          handle: "dahua",
          content: { seo_title: "Dahua price in Bangladesh" },
        });

        for (const handle of ["nope", "old"]) {
          const res = await api.get(`/store/brands/${handle}`, {
            headers,
            validateStatus: () => true,
          });
          expect(res.status).toBe(404);
        }
      });

      it("attribute: typed values (number, enum_multi) are stored, replaced and read on products", async () => {
        await attributes.createAttributes([
          {
            key: "resolution_mp",
            label: { en: "Resolution", bn: "রেজোলিউশন" },
            type: "number",
            unit: "MP",
            is_filter: true,
          },
          {
            key: "power",
            label: { en: "Power", bn: "পাওয়ার" },
            type: "enum_multi",
            options: options(["poe", "12v"]),
            is_filter: true,
          },
          { key: "audio", label: { en: "Audio", bn: "অডিও" }, type: "boolean" },
        ]);

        await attributes.setProductAttributeValues(productId, {
          resolution_mp: 4,
          power: ["poe", "12v"],
          audio: true,
        });
        // A second set replaces: audio is removed, resolution changes.
        await attributes.setProductAttributeValues(productId, { resolution_mp: "8", power: "poe" });

        const res = await api.get(
          `/store/products/${productId}?fields=+attribute_values.*,+attribute_values.attribute.key`,
          { headers },
        );
        const byKey = Object.fromEntries(
          res.data.product.attribute_values.map(
            (v: {
              attribute: { key: string };
              value_number: number | null;
              value_list: string[] | null;
            }) => [v.attribute.key, v.value_number ?? v.value_list],
          ),
        );
        expect(byKey).toEqual({ resolution_mp: 8, power: ["poe"] });
      });

      it("attribute: the store product carries a number attribute's winner rule (issue 194)", async () => {
        await attributes.createAttributes({
          key: "night_vision_m",
          label: { en: "Night vision", bn: "নাইট ভিশন" },
          type: "number",
          unit: "m",
          better: "higher",
        });
        await attributes.setProductAttributeValues(productId, { night_vision_m: 30 });
        // The storefront's own field list (lib/data/products.ts).
        const res = await api.get(
          `/store/products/${productId}?fields=+attribute_values.*,+attribute_values.attribute.*`,
          { headers },
        );
        expect(res.data.product.attribute_values[0].attribute).toMatchObject({
          key: "night_vision_m",
          type: "number",
          better: "higher",
        });
      });

      it("attribute: the store product carries the attribute's spec group (issue 1500)", async () => {
        const group = { key: "image", label: { en: "Image", bn: "ছবি" }, rank: 10 };
        await attributes.createAttributes({
          key: "sensor",
          label: { en: "Sensor", bn: "সেন্সর" },
          type: "text",
          spec_group: group,
        });
        await attributes.setProductAttributeValues(productId, { sensor: "1/2.9 CMOS" });
        const res = await api.get(
          `/store/products/${productId}?fields=+attribute_values.*,+attribute_values.attribute.*`,
          { headers },
        );
        expect(res.data.product.attribute_values[0].attribute).toMatchObject({
          key: "sensor",
          spec_group: group,
        });
      });

      it("attribute: invalid or unknown values are rejected without writing", async () => {
        await attributes.createAttributes({
          key: "channels",
          label: { en: "Channels", bn: "চ্যানেল" },
          type: "number",
        });
        await expect(
          attributes.setProductAttributeValues(productId, { channels: "many" }),
        ).rejects.toThrow(/must be a number/);
        await expect(attributes.setProductAttributeValues(productId, { nope: 1 })).rejects.toThrow(
          /Unknown attribute: nope/,
        );
        expect(await attributes.listProductAttributeValues({ product_id: productId })).toEqual([]);
      });

      it("attribute: a failed write rolls back the whole replace (one transaction)", async () => {
        await attributes.createAttributes([
          { key: "audio", label: { en: "Audio", bn: "অডিও" }, type: "boolean" },
          { key: "channels", label: { en: "Channels", bn: "চ্যানেল" }, type: "number" },
        ]);
        await attributes.setProductAttributeValues(productId, { audio: true });

        // audio is deleted, then the create of channels fails.
        const spy = jest
          .spyOn(attributes, "createProductAttributeValues")
          .mockRejectedValueOnce(new Error("boom"));
        await expect(
          attributes.setProductAttributeValues(productId, { channels: 8 }),
        ).rejects.toThrow("boom");
        spy.mockRestore();

        const left = await attributes.listProductAttributeValues({ product_id: productId });
        expect(left.map((v) => v.value_bool)).toEqual([true]);
      });

      it("attribute: category facets are readable on the category", async () => {
        const { result: categories } = await getContainer()
          .resolve(Modules.PRODUCT)
          .createProductCategories([{ name: "IP Camera", handle: "ip-camera", is_active: true }])
          .then((r) => ({ result: r }));
        const attr = await attributes.createAttributes({
          key: "resolution_mp",
          label: { en: "Resolution", bn: "রেজোলিউশন" },
          type: "number",
        });
        await attributes.createCategoryAttributes({
          category_id: categories[0]!.id,
          attribute_id: attr.id,
          rank: 1,
          display: "range",
        });
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "product_category",
            fields: ["handle", "category_attributes.display", "category_attributes.attribute.key"],
            filters: { id: categories[0]!.id },
          });
        expect((data[0] as { category_attributes?: unknown }).category_attributes).toEqual([
          expect.objectContaining({
            display: "range",
            attribute: expect.objectContaining({ key: "resolution_mp" }),
          }),
        ]);
      });

      it("pricing_extras: price info is on store reads; cost is never on any store response", async () => {
        await pricing.createVariantPriceInfos({ variant_id: variantId, call_for_price: true });
        await pricing.createVariantCosts({
          variant_id: variantId,
          cost_amount: 4200,
          source: "erp_import",
        });

        const res = await api.get(`/store/products/${productId}?fields=+variants.price_info.*`, {
          headers,
        });
        expect(res.data.product.variants[0].price_info).toMatchObject({
          call_for_price: true,
          card_amount: null,
        });

        // No link exists for cost, so it cannot be requested; and it never appears in a response.
        const asked = await api.get(
          `/store/products/${productId}?fields=+variants.variant_cost.*`,
          {
            headers,
            validateStatus: () => true,
          },
        );
        expect(JSON.stringify(asked.data)).not.toMatch(/\b4200\b/);
        const plain = await api.get(`/store/products/${productId}?fields=*variants`, { headers });
        expect(JSON.stringify(plain.data)).not.toMatch(/cost|\b4200\b/);
      });

      it("pricing_extras: one cost row per variant", async () => {
        await pricing.createVariantCosts({
          variant_id: variantId,
          cost_amount: 1,
          source: "manual",
        });
        await expect(
          pricing.createVariantCosts({ variant_id: variantId, cost_amount: 2, source: "manual" }),
        ).rejects.toThrow(/already exists/);
      });
    });
  },
});
