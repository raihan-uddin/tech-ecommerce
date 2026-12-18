import type { MedusaContainer } from "@medusajs/framework/types";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, ProductStatus } from "@medusajs/framework/utils";
import {
  createInventoryLevelsWorkflow,
  createProductCategoriesWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { BRAND_MODULE } from "../../src/modules/brand";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { CLOCK_KEY } from "../../src/lib/seo-issues";
import type BrandModuleService from "../../src/modules/brand/service";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// SEO issues report (issue 529): who may read and run it, and that one run stores the counts
// and the out-of-stock clock. The rules themselves are covered in seo-issues.unit.spec.ts.
const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const dhakaToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("GET/POST /admin/seo/issues (issue 529)", () => {
      it("stores a report for content staff, and refuses roles that cannot view or publish", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        const orderManager = (await staffUser(container, "order_manager")).headers;
        const writer = (await staffUser(container, "writer")).headers;
        const seo = await staffUser(container, "content_seo");

        expect((await api.get("/admin/seo/issues", { headers: orderManager, ...ok })).status).toBe(
          403,
        );
        expect(
          (await api.post("/admin/seo/issues/run", {}, { headers: writer, ...ok })).status,
        ).toBe(403);
        const empty = await api.get("/admin/seo/issues", { headers: writer, ...ok });
        expect(empty.status).toBe(200);
        expect(empty.data).toMatchObject({
          generated_at: null,
          complete: false,
          last_outcome: "never",
          total: 0,
          count: 0,
          rows: [],
        });
        expect(empty.data.counts).toMatchObject({
          missing_meta: 0,
          duplicate_title: 0,
          featured_intro: 0,
          discontinued: 0,
          mistaken_noindex: 0,
          out_of_stock: 0,
          missing_alt: 0,
        });

        const category = async (
          name: string,
          extra: {
            is_active?: boolean;
            is_internal?: boolean;
            metadata?: Record<string, unknown>;
          } = {},
        ) =>
          (
            await createProductCategoriesWorkflow(container).run({
              input: {
                product_categories: [
                  {
                    name,
                    handle: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
                    is_active: extra.is_active ?? true,
                    is_internal: extra.is_internal ?? false,
                    ...(extra.metadata ? { metadata: extra.metadata } : {}),
                  } as never,
                ],
              },
            })
          ).result[0]!;
        const dome = await category("SEO529 Dome");
        await category("SEO529 Written", {
          metadata: { seo_description: "Dome cameras for shops in Bangladesh." },
        });
        await category("SEO529 Hidden", { is_active: false });
        await category("SEO529 Internal", { is_internal: true });

        const brands = container.resolve<BrandModuleService>(BRAND_MODULE);
        const acme = await brands.createBrands({
          name: "SEO529 Acme",
          handle: "seo529-acme",
          is_active: true,
        });
        await brands.createBrands({
          name: "SEO529 Quiet",
          handle: "seo529-quiet",
          is_active: false,
        });
        await brands.createBrands({
          name: "SEO529 Written",
          handle: "seo529-written",
          is_active: true,
          content: { seo_description: "A brand description written for search." },
        });

        const base = {
          options: [{ title: "Default", values: ["Default"] }],
          sales_channels: [{ id: seeded.salesChannelId }],
        };
        const variant = (sku: string, manage: boolean) => ({
          title: "Default",
          sku,
          options: { Default: "Default" },
          manage_inventory: manage,
          prices: [{ currency_code: "bdt", amount: 1000 }],
        });
        const own = { seo_description: "Own description for search." };
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                ...base,
                title: "SEO529 Plain",
                handle: "seo529-plain",
                status: ProductStatus.PUBLISHED,
                metadata: {},
                variants: [variant("SEO529-PLAIN", false)],
              },
              {
                ...base,
                title: "Same Dome",
                handle: "seo529-dup-a",
                status: ProductStatus.PUBLISHED,
                metadata: own,
                variants: [variant("SEO529-DUP-A", false)],
              },
              {
                ...base,
                title: "Same Dome",
                handle: "seo529-dup-b",
                status: ProductStatus.PUBLISHED,
                metadata: own,
                variants: [variant("SEO529-DUP-B", false)],
              },
              {
                ...base,
                title: "SEO529 Featured",
                handle: "seo529-featured",
                status: ProductStatus.PUBLISHED,
                description: "Too short",
                metadata: { ...own, featured: true },
                variants: [variant("SEO529-FEATURED", false)],
              },
              {
                ...base,
                title: "SEO529 Old stock",
                handle: "seo529-old",
                status: ProductStatus.PUBLISHED,
                category_ids: [dome.id],
                metadata: own,
                variants: [variant("SEO529-OLD", true)],
              },
              {
                ...base,
                title: "SEO529 New stock",
                handle: "seo529-new",
                status: ProductStatus.PUBLISHED,
                metadata: own,
                variants: [variant("SEO529-NEW", true)],
              },
              {
                ...base,
                title: "SEO529 Untracked",
                handle: "seo529-untracked",
                status: ProductStatus.PUBLISHED,
                metadata: own,
                variants: [variant("SEO529-UNTRACKED", false)],
              },
              {
                ...base,
                title: "SEO529 Back",
                handle: "seo529-back",
                status: ProductStatus.PUBLISHED,
                metadata: own,
                variants: [variant("SEO529-BACK", true)],
              },
              {
                ...base,
                title: "SEO529 Gone",
                handle: "seo529-gone",
                status: ProductStatus.PUBLISHED,
                metadata: { ...own, manufacturer_discontinued: true },
                variants: [variant("SEO529-GONE", false)],
              },
              {
                ...base,
                title: "SEO529 Hidden",
                handle: "seo529-hidden",
                status: ProductStatus.PUBLISHED,
                thumbnail: "https://media.example.test/seo529-hidden.jpg",
                metadata: { ...own, seo_noindex: true },
                variants: [variant("SEO529-HIDDEN", false)],
              },
              {
                ...base,
                title: "SEO529 Draft",
                handle: "seo529-draft",
                status: ProductStatus.DRAFT,
                metadata: { seo_noindex: true },
                variants: [variant("SEO529-DRAFT", false)],
              },
            ],
          },
        });
        const byHandle = new Map(result.map((item) => [item.handle, item]));
        const old = byHandle.get("seo529-old")!;
        const fresh = byHandle.get("seo529-new")!;
        const untracked = byHandle.get("seo529-untracked")!;
        const back = byHandle.get("seo529-back")!;

        const { data: variantRows } = await container
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "product_variant",
            fields: ["id", "inventory_items.inventory_item_id"],
            filters: { id: back.variants[0]!.id },
          });
        const itemId = (variantRows[0] as { inventory_items: { inventory_item_id: string }[] })
          .inventory_items[0]!.inventory_item_id;
        await createInventoryLevelsWorkflow(container).run({
          input: {
            inventory_levels: [
              {
                inventory_item_id: itemId,
                location_id: seeded.locationIds[0]!,
                stocked_quantity: 10,
              },
            ],
          },
        });

        // The clock from earlier runs lives in its own setting, never in product metadata.
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        await settings.createShopSettings({
          key: CLOCK_KEY,
          value: { [old.id]: "2020-01-01", [untracked.id]: "2020-01-01", [back.id]: "2020-01-01" },
        });
        const before = await readMetadata(container, [old.id, fresh.id, untracked.id, back.id]);

        const run = await api.post("/admin/seo/issues/run", {}, { headers: seo.headers, ...ok });
        expect(run.status).toBe(200);
        expect(run.data.rows).toBeUndefined();
        expect(run.data).toMatchObject({ complete: true, last_outcome: "success", total: 9 });
        expect(run.data.counts).toEqual({
          mistaken_noindex: 1,
          duplicate_title: 2,
          featured_intro: 1,
          discontinued: 1,
          missing_meta: 3,
          out_of_stock: 1,
          missing_alt: 0,
        });

        const list = await api.get("/admin/seo/issues?type=out_of_stock", {
          headers: writer,
          ...ok,
        });
        expect(list.status).toBe(200);
        expect(list.data.count).toBe(1);
        expect(list.data.total).toBe(9);
        expect(list.data.counts.missing_meta).toBe(3);
        expect(list.data.rows).toEqual([
          expect.objectContaining({
            id: old.id,
            type: "out_of_stock",
            detail: "2020-01-01",
            edit_path: `/products/${old.id}`,
            alt_path: `/categories/${dome.id}`,
            alt_label: "SEO529 Dome",
          }),
        ]);

        const meta = await api.get("/admin/seo/issues?type=missing_meta&limit=100", {
          headers: seo.headers,
          ...ok,
        });
        expect(meta.data.rows.map((row: { entity: string }) => row.entity).sort()).toEqual([
          "brand",
          "category",
          "product",
        ]);
        expect(
          meta.data.rows.find((row: { entity: string }) => row.entity === "brand").edit_path,
        ).toBe(`/brands?text=${encodeURIComponent(acme.id)}`);

        expect(
          (await api.get("/admin/seo/issues?type=nope", { headers: seo.headers, ...ok })).status,
        ).toBe(400);
        expect((await api.get("/admin/seo/issues", { headers: orderManager, ...ok })).status).toBe(
          403,
        );

        // The run never writes products: updated_at and metadata are exactly as before.
        const after = await readMetadata(container, [old.id, fresh.id, untracked.id, back.id]);
        for (const id of [old.id, fresh.id, untracked.id, back.id]) {
          expect(after.get(id)).toEqual(before.get(id));
        }
        // The clock setting: kept, started today, kept while untracked, dropped when back.
        expect(await settings.getSetting(CLOCK_KEY)).toEqual({
          [old.id]: "2020-01-01",
          [fresh.id]: dhakaToday(),
          [untracked.id]: "2020-01-01",
        });

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({ action: "seo.issues.run" });
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          actor_user_id: seo.user.id,
          actor_role: "content_seo",
          action: "seo.issues.run",
          entity_type: "seo",
          entity_id: "issues",
        });
        expect(entries[0]!.after).toMatchObject({ outcome: "success", total: 9, complete: true });
        expect(entries[0]!.after).not.toHaveProperty("rows");
      });
    });
  },
});

const stamp = (value: unknown) =>
  value instanceof Date ? value.toISOString() : String(value ?? "");

async function readMetadata(container: MedusaContainer, ids: string[]) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "metadata", "updated_at"],
    filters: { id: ids },
  });
  return new Map(
    (data as { id: string; metadata?: Record<string, unknown> | null; updated_at: unknown }[]).map(
      (row) => [
        row.id,
        {
          updated_at: stamp(row.updated_at),
          metadata: JSON.stringify(row.metadata ?? null),
        },
      ],
    ),
  );
}
