import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { catalogueVersion } from "../../src/lib/builder/catalogue-version";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { BRAND_MODULE } from "../../src/modules/brand";
import type BrandModuleService from "../../src/modules/brand/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 2318: the new admin's "Add product" (apps/admin/src/lib/new-product.ts sends this body).
const [client] = loadAllClients();
const ok = { validateStatus: () => true };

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
    describe("a new product from the new admin (issue 2318)", () => {
      let seeded: Awaited<ReturnType<typeof seedStore>>;
      let brandId: string;
      let categoryId: string;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        const brand = await container
          .resolve<BrandModuleService>(BRAND_MODULE)
          .createBrands({ name: "Acme Vision", handle: "acme-vision" });
        brandId = brand.id;
        const [category] = await container
          .resolve(Modules.PRODUCT)
          .createProductCategories([{ name: "Dome", handle: "dome", is_active: true }]);
        categoryId = category!.id;
      });

      /** What the new admin sends (newProductBody in apps/admin/src/lib/new-product.ts). */
      const body = (channel: string, sku: string, extra: object = {}) => ({
        title: `Dome Camera ${sku}`,
        description: "A dome camera.",
        status: "draft",
        sales_channels: [{ id: channel }],
        categories: [{ id: categoryId }],
        options: [{ title: "Default option", values: ["Default option value"] }],
        variants: [
          {
            title: "Default variant",
            sku,
            options: { "Default option": "Default option value" },
            manage_inventory: true,
            allow_backorder: false,
            prices: [{ currency_code: "bdt", amount: 4500 }],
          },
        ],
        additional_data: { brand_id: brandId },
        ...extra,
      });

      type Found = {
        id: string;
        status: string;
        shipping_profile?: { id: string } | null;
        sales_channels?: { id: string }[] | null;
        categories?: { id: string }[] | null;
        brand?: { id: string } | null;
        variants: {
          sku: string;
          manage_inventory: boolean;
          allow_backorder: boolean;
          prices: { amount: number; currency_code: string; rules_count?: number | null }[];
        }[];
      };
      const find = async (sku: string) => {
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "product",
            fields: [
              "id",
              "status",
              "shipping_profile.id",
              "sales_channels.id",
              "categories.id",
              "brand.id",
              "variants.sku",
              "variants.manage_inventory",
              "variants.allow_backorder",
              "variants.prices.amount",
              "variants.prices.currency_code",
              "variants.prices.rules_count",
            ],
            filters: { variants: { sku } },
          });
        return data[0] as unknown as Found | undefined;
      };

      it("gives the shop's channel to those who may create products only", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const res = await api.get("/admin/shop-channel", { headers: manager.headers, ...ok });
        expect([res.status, res.data]).toEqual([200, { sales_channel_id: seeded.salesChannelId }]);
        for (const role of ["content_seo", "warehouse_stock", "support_readonly"]) {
          const other = await staffUser(container, role);
          const refused = await api.get("/admin/shop-channel", { headers: other.headers, ...ok });
          expect([role, refused.status]).toEqual([role, 403]);
        }
      });

      it("creates a ready draft in one request: channel, shipping profile, stock counted, BDT price, brand, category; audited, search", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const channel = (await api.get("/admin/shop-channel", { headers: manager.headers })).data
          .sales_channel_id as string;
        const [shopProfile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        const version = await catalogueVersion();

        const res = await api.post("/admin/products", body(channel, "DC-NEW-1"), {
          headers: manager.headers,
          ...ok,
        });
        expect([res.status, res.data.message]).toEqual([200, undefined]);

        const product = (await find("DC-NEW-1"))!;
        expect(product).toMatchObject({
          id: res.data.product.id,
          status: "draft",
          shipping_profile: { id: shopProfile!.id },
          sales_channels: [{ id: seeded.salesChannelId }],
          categories: [{ id: categoryId }],
          brand: { id: brandId },
        });
        expect(product.variants).toHaveLength(1);
        expect(product.variants[0]).toMatchObject({
          sku: "DC-NEW-1",
          manage_inventory: true,
          allow_backorder: false,
        });
        // The BDT price only: no region price ("Price Bangladesh").
        expect(product.variants[0]!.prices.map((p) => [p.currency_code, Number(p.amount)])).toEqual(
          [["bdt", 4500]],
        );
        expect(product.variants[0]!.prices[0]!.rules_count ?? 0).toBe(0);

        // As every product made in the Medusa admin: the same activity log entry, and search
        // sync (whose subscriber also calls catalogueChanged()).
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        await waitFor(
          async () =>
            (await audit.listAuditEntries({ action: "products.create" })).map(
              (e) => e.actor_user_id,
            ),
          [manager.user.id],
        );
        for (let i = 0; i < 100 && (await catalogueVersion()) === version; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(await catalogueVersion()).not.toBe(version);

        // The products overview does not list it under "No price", "No category" or "Stock not
        // counted".
        const overview = await api.get(`/admin/products-overview?q=DC-NEW-1`, {
          headers: manager.headers,
        });
        expect(overview.data.products).toEqual([
          expect.objectContaining({
            id: product.id,
            no_price: false,
            no_category: false,
            stock_not_counted: false,
          }),
        ]);
      });

      it("call for price: no cash price, and still not under No price", async () => {
        const manager = await staffUser(getContainer(), "manager");
        const sent = body(seeded.salesChannelId, "DC-CALL");
        sent.variants[0]!.prices = [];
        const res = await api.post("/admin/products?fields=id,variants.id", sent, {
          headers: manager.headers,
          ...ok,
        });
        expect(res.status).toBe(200);
        const variantId = res.data.product.variants[0].id as string;
        const call = await api.post(
          `/admin/variants/${variantId}/pricing`,
          { card_amount: null, call_for_price: true },
          { headers: manager.headers, ...ok },
        );
        expect(call.status).toBe(200);
        expect((await find("DC-CALL"))!.variants[0]!.prices).toEqual([]);
        const overview = await api.get(`/admin/products-overview?q=DC-CALL`, {
          headers: manager.headers,
        });
        expect(overview.data.products).toEqual([
          expect.objectContaining({
            no_price: false,
            no_category: false,
            stock_not_counted: false,
          }),
        ]);
      });

      it("refuses a SKU another product has, an unknown brand, and a role without prices: nothing is created", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const post = (b: object, headers: object = manager.headers) =>
          api.post("/admin/products", b, { headers, ...ok });
        expect((await post(body(seeded.salesChannelId, "DC-TWICE"))).status).toBe(200);

        const twice = await post(body(seeded.salesChannelId, "DC-TWICE", { title: "Other" }));
        expect(twice.status).toBe(400);
        const unknown = await post(
          body(seeded.salesChannelId, "DC-NOBRAND", { additional_data: { brand_id: "brand_x" } }),
        );
        expect(unknown.status).toBe(400);
        expect(await find("DC-NOBRAND")).toBeUndefined();

        // Content & SEO has no catalogue.edit; a price needs prices.edit too.
        const writer = await staffUser(container, "content_seo");
        expect((await post(body(seeded.salesChannelId, "DC-WRITER"), writer.headers)).status).toBe(
          403,
        );
        expect(await find("DC-WRITER")).toBeUndefined();
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product",
          fields: ["id"],
          filters: { title: "Other" },
        });
        expect(data).toEqual([]);
      });

      // Issue 2360 review: what the new admin reads to name a taken page address at its field
      // (apps/admin/src/lib/new-product.ts, handleTaken).
      it("a page address another product has: 400 naming the handle, nothing created", async () => {
        const manager = await staffUser(getContainer(), "manager");
        const first = await api.post(
          "/admin/products",
          body(seeded.salesChannelId, "DC-H1", { handle: "dome-taken" }),
          { headers: manager.headers, ...ok },
        );
        expect(first.status).toBe(200);
        const again = await api.post(
          "/admin/products",
          body(seeded.salesChannelId, "DC-H2", { handle: "dome-taken" }),
          { headers: manager.headers, ...ok },
        );
        expect({ status: again.status, type: again.data?.type }).toEqual({
          status: 400,
          type: "invalid_data",
        });
        expect(again.data.message).toMatch(/\bhandle: dome-taken, already exists/i);
        expect(await find("DC-H2")).toBeUndefined();
      });
    });
  },
});
