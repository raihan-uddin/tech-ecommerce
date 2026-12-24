import { createHmac } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createProductCategoriesWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { setProductionDomains } from "../../src/lib/indexnow";
import { orderToken } from "../../src/lib/order-access";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { flushRevalidation } from "../../src/lib/storefront-revalidate";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const SECRET = "test-revalidate-secret";
const ok = { validateStatus: () => true };

/** A stand-in storefront `/api/revalidate` that checks the signature and records the tags. */
const received: string[][] = [];
const storefront = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const ts = String(req.headers["x-revalidate-timestamp"]);
    const sig = "sha256=" + createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex");
    if (req.url !== "/api/revalidate" || req.headers["x-revalidate-signature"] !== sig) {
      res.writeHead(401).end();
      return;
    }
    received.push((JSON.parse(body) as { tags: string[] }).tags);
    res.writeHead(200).end("{}");
  });
});
const savedEnv = {
  STOREFRONT_URL: process.env.STOREFRONT_URL,
  SECRET: process.env.REVALIDATE_SECRET,
};

async function waitForTags(tag: string, timeoutMs = 10_000) {
  for (const end = Date.now() + timeoutMs; ;) {
    await flushRevalidation();
    const hit = received.find((tags) => tags.includes(tag));
    if (hit) return hit;
    if (Date.now() > end)
      throw new Error(`no revalidation with ${tag}: ${JSON.stringify(received)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const ROLES = [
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
] as const;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("page content in metadata: category text, product SEO and notes (issues 309, 304, 303)", () => {
      let seeded: SeedStoreResult;
      let audit: AuditLogModuleService;
      let categoryId: string;
      let productId: string;
      let staff: Record<(typeof ROLES)[number], Record<string, string>>;

      beforeAll(async () => {
        await new Promise<void>((r) => storefront.listen(0, "127.0.0.1", r));
        process.env.STOREFRONT_URL = `http://127.0.0.1:${(storefront.address() as AddressInfo).port}`;
        process.env.REVALIDATE_SECRET = SECRET;
      });

      afterAll(async () => {
        await new Promise((r) => storefront.close(r));
        if (savedEnv.STOREFRONT_URL === undefined) delete process.env.STOREFRONT_URL;
        else process.env.STOREFRONT_URL = savedEnv.STOREFRONT_URL;
        if (savedEnv.SECRET === undefined) delete process.env.REVALIDATE_SECRET;
        else process.env.REVALIDATE_SECRET = savedEnv.SECRET;
      });

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        audit = container.resolve(AUDIT_LOG_MODULE);
        staff = Object.fromEntries(
          await Promise.all(
            ROLES.map(async (r) => [r, (await staffUser(container, r)).headers] as const),
          ),
        ) as unknown as typeof staff;
        const { result: cats } = await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [
              {
                name: "IP Camera",
                handle: "ip-camera",
                is_active: true,
                description: "Old intro",
                metadata: { icon: "camera", note: "Old note" },
              },
            ],
          },
        });
        categoryId = cats[0]!.id;
        const product = (title: string, handle: string) => ({
          title,
          handle,
          status: ProductStatus.PUBLISHED,
          category_ids: [categoryId],
          metadata: { features: ["Night vision"], seo_title: "Old title" },
          options: [{ title: "Default", values: ["Default"] }],
          sales_channels: [{ id: seeded.salesChannelId }],
          variants: [
            {
              title: "Default",
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount: 3000 }],
            },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [product("Bullet 4MP", "bullet-4mp"), product("Dome 2MP", "dome-2mp")],
          },
        });
        productId = result[0]!.id;
        await flushRevalidation();
        received.length = 0;
      });

      const post = (path: string, body: unknown, headers: Record<string, string>) =>
        api.post(path, body, { headers, ...ok });
      const store = (path: string) =>
        api.get(path, { headers: { "x-publishable-api-key": seeded.publishableKey }, ...ok });
      const entries = (action: string) =>
        audit.listAuditEntries({ action }) as unknown as Promise<
          { entity_id: string; actor_role: string; before: unknown; after: unknown }[]
        >;
      const failAudit = () =>
        jest.spyOn(audit, "createAuditEntries").mockRejectedValueOnce(new Error("db down"));

      describe("POST /admin/categories/:id/content", () => {
        const path = () => `/admin/categories/${categoryId}/content`;
        const storeCategory = async () =>
          (
            await store(
              "/store/product-categories?handle=ip-camera&fields=id,handle,description,metadata",
            )
          ).data.product_categories[0];
        const content = {
          name_bn: "আইপি ক্যামেরা",
          // Where the category sits in the menus (issue 1118).
          icon: "router",
          menu_group: { en: "By type", bn: "ধরন অনুযায়ী" },
          featured: true,
          note: "Free cable with every kit",
          note_bn: "",
          description: "Cameras that record over the network.",
          description_bn: "নেটওয়ার্কে রেকর্ড করে এমন ক্যামেরা।",
          bottom_heading: { en: "About IP cameras", bn: "" },
          bottom_text: { en: "Pick by resolution.\n\nThen by lens.", bn: "" },
          faqs: [
            { q: { en: "Which one?", bn: "কোনটি?" }, a: { en: "The 4MP.", bn: "৪ এমপি।" } },
            { q: { en: "PoE?", bn: "" }, a: { en: "Yes.", bn: "" } },
          ],
          seo_title: "IP Camera Price in Bangladesh",
          seo_description_bn: "আইপি ক্যামেরার দাম",
          og_image: "https://cdn.example.com/ip-camera.jpg",
        };

        it("saves the keys the storefront reads; the Store API returns them; audited; cache dropped", async () => {
          const res = await post(path(), content, staff.content_seo);
          expect(res.status).toBe(200);

          const saved = await storeCategory();
          expect(saved.description).toBe(content.description);
          const metadata: Record<string, unknown> = { ...content };
          delete metadata.note_bn;
          delete metadata.description;
          // A cleared key is gone, not an empty string.
          expect(saved.metadata).toEqual(metadata);

          const [entry] = await entries("category.content.update");
          expect(entry).toMatchObject({
            entity_id: categoryId,
            actor_role: "content_seo",
            before: {
              icon: "camera",
              menu_group: null,
              featured: null,
              note: "Old note",
              note_bn: null,
              description: "Old intro",
              faqs: null,
            },
            after: {
              icon: "router",
              menu_group: content.menu_group,
              featured: true,
              note: content.note,
              note_bn: null,
              description: content.description,
            },
          });
          expect((entry!.after as { faqs: unknown[] }).faqs).toHaveLength(2);

          const tags = await waitForTags("category:ip-camera");
          expect(tags).toContain("listing");

          // Clearing: "" and [] remove the key; keys that were not sent stay.
          expect(
            (await post(path(), { note: "", faqs: [], description: "" }, staff.manager)).status,
          ).toBe(200);
          const cleared = await storeCategory();
          expect(cleared.description).toBe("");
          expect(cleared.metadata).not.toHaveProperty("note");
          expect(cleared.metadata).not.toHaveProperty("faqs");
          // Keys that were not sent stay: the SEO title here, the menu icon and group too.
          expect(cleared.metadata).toMatchObject({
            icon: "router",
            menu_group: content.menu_group,
            seo_title: content.seo_title,
          });
          expect((await post(path(), { icon: "", featured: false }, staff.manager)).status).toBe(
            200,
          );
          expect((await storeCategory()).metadata).not.toHaveProperty("icon");
          expect((await storeCategory()).metadata.featured).toBe(false);
        });

        it("refuses what the storefront would not show, and saves nothing", async () => {
          const half = { bottom_heading: { en: "About", bn: "" } };
          const faq = { q: { en: "Q", bn: "" }, a: { en: "A", bn: "" } };
          const cases: [string, unknown][] = [
            ["og_image", { og_image: "http://cdn.example.com/a.jpg" }],
            ["og_image", { og_image: "javascript:alert(1)" }],
            ["note", { note: "x".repeat(81) }],
            ["icon", { icon: "Not An Icon" }],
            ["featured", { featured: "yes" }],
            ["menu_group", { menu_group: "By type" }],
            ["menu_group", { menu_group: { en: "x".repeat(61), bn: "" } }],
            ["seo_title", { seo_title: "x".repeat(121) }],
            ["seo_description_bn", { seo_description_bn: "x".repeat(321) }],
            ["together", half],
            ["bottom_text", { ...half, bottom_text: { en: "", bn: "" } }],
            ["plain text", { ...half, bottom_text: { en: "<p>Text</p>", bn: "" } }],
            ["faqs", { faqs: [{ ...faq, a: { en: "", bn: "" } }] }],
            ["faqs", { faqs: Array(13).fill(faq) }],
            ["h1", { h1: "IP Camera" }],
            ["at least one", {}],
          ];
          for (const [word, body] of cases) {
            const res = await post(path(), body, staff.owner);
            expect([word, res.status]).toEqual([word, 400]);
            expect(res.data.message).toContain(word);
          }
          expect((await storeCategory()).metadata).toEqual({ icon: "camera", note: "Old note" });
          expect(await entries("category.content.update")).toHaveLength(0);
          expect(
            (await post("/admin/categories/pcat_missing/content", { note: "x" }, staff.owner))
              .status,
          ).toBe(404);
        });

        it("only roles that may publish content or edit the catalogue can save", async () => {
          const allowed = ["owner", "manager", "content_seo", "developer"];
          for (const role of ROLES) {
            const res = await post(path(), { note: `By ${role}` }, staff[role]);
            expect([role, res.status]).toEqual([role, allowed.includes(role) ? 200 : 403]);
          }
          expect((await storeCategory()).metadata.note).toBe("By developer");
        });

        it("a failed audit write undoes the save", async () => {
          const spy = failAudit();
          const res = await post(
            path(),
            { note: "Not saved", description: "Not saved", seo_title: "Not saved" },
            staff.owner,
          );
          spy.mockRestore();
          expect(res.status).toBeGreaterThanOrEqual(400);
          const saved = await storeCategory();
          expect(saved.description).toBe("Old intro");
          expect(saved.metadata).toEqual({ icon: "camera", note: "Old note" });
        });
      });

      describe("POST /admin/products/:id/seo", () => {
        const path = () => `/admin/products/${productId}/seo`;
        const storeProduct = async () =>
          (await store("/store/products?handle=bullet-4mp&fields=id,handle,metadata")).data
            .products[0];

        it("saves the overrides the storefront reads; the Store API returns them; audited; cache dropped", async () => {
          const seo = {
            seo_title: "Bullet 4MP IP Camera Price in Bangladesh",
            seo_title_bn: "বুলেট ৪ এমপি ক্যামেরা",
            seo_description: "Sharp at night, with PoE.",
            og_image: "/media/bullet-4mp.jpg",
          };
          const res = await post(path(), seo, staff.writer);
          expect(res.status).toBe(200);
          expect((await storeProduct()).metadata).toEqual({ features: ["Night vision"], ...seo });

          const [entry] = await entries("product.seo.update");
          expect(entry).toMatchObject({
            entity_id: productId,
            actor_role: "writer",
            before: { seo_title: "Old title", seo_title_bn: null, og_image: null },
            after: seo,
          });
          const tags = await waitForTags("product:bullet-4mp");
          expect(tags).toContain("listing");

          expect(
            (await post(path(), { seo_title: "", og_image: "" }, staff.content_seo)).status,
          ).toBe(200);
          const cleared = (await storeProduct()).metadata;
          expect(cleared).not.toHaveProperty("seo_title");
          expect(cleared).not.toHaveProperty("og_image");
          expect(cleared).toMatchObject({ seo_title_bn: seo.seo_title_bn });
        });

        it("refuses what the storefront would not show, and saves nothing", async () => {
          const cases: [string, unknown][] = [
            ["og_image", { og_image: "http://cdn.example.com/a.jpg" }],
            ["og_image", { og_image: "//cdn.example.com/a.jpg" }],
            ["seo_title", { seo_title: "x".repeat(121) }],
            ["seo_description", { seo_description: "x".repeat(321) }],
            ["plain text", { seo_description: "<b>Best</b> camera" }],
            ["seo_noindex", { seo_noindex: true }],
            ["at least one", {}],
          ];
          for (const [word, body] of cases) {
            const res = await post(path(), body, staff.owner);
            expect([word, res.status]).toEqual([word, 400]);
            expect(res.data.message).toContain(word);
          }
          expect((await storeProduct()).metadata).toEqual({
            features: ["Night vision"],
            seo_title: "Old title",
          });
          expect(await entries("product.seo.update")).toHaveLength(0);
          expect(
            (await post("/admin/products/prod_missing/seo", { seo_title: "x" }, staff.owner))
              .status,
          ).toBe(404);
        });

        // Issue 304: canonical page, Merchant Center switch, GTIN and MPN.
        it("canonical, Merchant Center, GTIN and MPN: saved, read back, audited; refused when wrong", async () => {
          setProductionDomains(["shop.example.com"]);
          try {
            const res = await post(
              path(),
              {
                canonical_url: "https://www.shop.example.com/bullet-4mp-v2",
                merchant_feed: false,
                gtin: "4006 3813 33931",
                mpn: "DH-IPC-HFW1230S",
              },
              staff.content_seo,
            );
            expect(res.status).toBe(200);
            // A full link of this shop is saved as its path; the GTIN without spaces.
            expect((await storeProduct()).metadata).toMatchObject({
              canonical_url: "/bullet-4mp-v2",
              merchant_feed: false,
              gtin: "4006381333931",
              mpn: "DH-IPC-HFW1230S",
            });
            const [entry] = await entries("product.seo.update");
            expect(entry).toMatchObject({
              before: { canonical_url: null, merchant_feed: null, gtin: null, mpn: null },
              after: {
                canonical_url: "/bullet-4mp-v2",
                merchant_feed: false,
                gtin: "4006381333931",
              },
            });

            const refused: [string, unknown][] = [
              // A full link on another domain, a protocol-relative one, and a backslash trick.
              ["canonical_url", { canonical_url: "https://evil.example/bullet-4mp" }],
              ["canonical_url", { canonical_url: "//evil.com/bullet-4mp" }],
              ["canonical_url", { canonical_url: "/\\evil.com/bullet-4mp" }],
              ["canonical_url", { canonical_url: "https://shop.example.com/x?utm=1" }],
              ["canonical_url", { canonical_url: "bullet-4mp" }],
              ["gtin", { gtin: "4006381333932" }],
              ["mpn", { mpn: "x".repeat(71) }],
              ["merchant_feed", { merchant_feed: "no" }],
            ];
            for (const [word, body] of refused) {
              const bad = await post(path(), body, staff.owner);
              expect([word, bad.status]).toEqual([word, 400]);
              expect(bad.data.message).toContain(word);
            }
            expect((await storeProduct()).metadata).toMatchObject({
              canonical_url: "/bullet-4mp-v2",
            });
          } finally {
            setProductionDomains(null);
          }
        });

        it("only roles that may edit product content can save", async () => {
          const allowed = ["owner", "manager", "content_seo", "writer", "developer"];
          for (const role of ROLES) {
            const res = await post(path(), { seo_title: `By ${role}` }, staff[role]);
            expect([role, res.status]).toEqual([role, allowed.includes(role) ? 200 : 403]);
          }
        });

        it("a failed audit write undoes the save", async () => {
          const spy = failAudit();
          const res = await post(
            path(),
            { seo_title: "Not saved", og_image: "/media/not-saved.jpg" },
            staff.owner,
          );
          spy.mockRestore();
          expect(res.status).toBeGreaterThanOrEqual(400);
          const [product] = await getContainer()
            .resolve(Modules.PRODUCT)
            .listProducts({ id: productId }, { select: ["metadata"] });
          expect(product!.metadata).toEqual({ features: ["Night vision"], seo_title: "Old title" });
        });
      });

      describe("POST /admin/products/:id/content", () => {
        const path = () => `/admin/products/${productId}/content`;
        const storeProduct = async () =>
          (await store("/store/products?handle=bullet-4mp&fields=id,handle,metadata")).data
            .products[0];
        /** What staff read: with the content mark, which the Store API leaves out (issue 1739). */
        const staffMetadata = async () =>
          (
            await api.get(`/admin/products/${productId}?fields=id,metadata`, {
              headers: staff.owner,
              ...ok,
            })
          ).data.product.metadata;
        const untouched = { features: ["Night vision"], seo_title: "Old title" };

        it("saves the keys the product page reads; the Store API returns them; audited; cache dropped", async () => {
          const notes = {
            pros: ["Sharp at night", "Easy setup"],
            cons: ["No microphone"],
            best_for: ["Shops"],
            in_box: ["Camera", "Screws"],
            summary_bn: "রাতে পরিষ্কার ছবি দেয়।",
            compare_with: ["dome-2mp"],
            spec_pdf: "https://cdn.example.com/bullet-4mp.pdf",
            bought_with: ["dome-2mp"],
            video_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          };
          const res = await post(path(), notes, staff.writer);
          expect(res.status).toBe(200);
          // The link is saved in one form, with the video id in the path.
          const saved = { ...notes, video_url: "https://youtu.be/dQw4w9WgXcQ" };
          expect((await storeProduct()).metadata).toEqual({ ...untouched, ...saved });

          const [entry] = await entries("product.content.update");
          expect(entry).toMatchObject({
            entity_id: productId,
            actor_role: "writer",
            before: { pros: null, compare_with: null, spec_pdf: null },
            after: saved,
          });
          const tags = await waitForTags("product:bullet-4mp");
          expect(tags).toContain("listing");

          expect(
            (await post(path(), { cons: [], spec_pdf: "", compare_with: [] }, staff.content_seo))
              .status,
          ).toBe(200);
          const cleared = (await storeProduct()).metadata;
          for (const key of ["cons", "spec_pdf", "compare_with"]) {
            expect(cleared).not.toHaveProperty(key);
          }
          expect(cleared).toMatchObject({ ...untouched, pros: notes.pros });
        });

        it("saves, tidies and clears the shop note and the reviewed-by line (issue 1501)", async () => {
          const res = await post(
            path(),
            {
              take_note: " Tested in our showroom. ",
              take_note_bn: "আমাদের শোরুমে পরীক্ষা করা।",
              reviewed_by: "  Sales \n  team ",
              reviewed_at: "2026-12-20",
            },
            staff.writer,
          );
          expect(res.status).toBe(200);
          const saved = {
            take_note: "Tested in our showroom.",
            take_note_bn: "আমাদের শোরুমে পরীক্ষা করা।",
            reviewed_by: "Sales team",
            reviewed_at: "2026-12-20",
          };
          expect((await storeProduct()).metadata).toEqual({ ...untouched, ...saved });
          const [entry] = await entries("product.content.update");
          expect(entry).toMatchObject({ entity_id: productId, after: saved });

          // "" clears each key.
          const clear = { take_note: "", take_note_bn: "", reviewed_by: "", reviewed_at: "" };
          expect((await post(path(), clear, staff.writer)).status).toBe(200);
          expect((await storeProduct()).metadata).toEqual(untouched);
        });

        it("a reviewed-by email saved before the rule does not reach the Store API (issue 1736)", async () => {
          const products = getContainer().resolve(Modules.PRODUCT);
          const { metadata } = await products.retrieveProduct(productId);
          const save = (reviewed_by: string) =>
            products.updateProducts(productId, { metadata: { ...metadata, reviewed_by } });
          await save("staff@example.test");
          expect((await storeProduct()).metadata).toEqual(untouched);
          expect((await products.retrieveProduct(productId)).metadata).toMatchObject({
            reviewed_by: "staff@example.test", // the stored value stays
          });
          await save("Sales team");
          expect((await storeProduct()).metadata).toMatchObject({ reviewed_by: "Sales team" });
        });

        it("nor from any other store answer a product is nested in (issue 1736)", async () => {
          const container = getContainer();
          const products = container.resolve(Modules.PRODUCT);
          const email = "staff@example.test";
          const [collection] = await products.createProductCollections([{ title: "Outdoor" }]);
          const { metadata } = await products.retrieveProduct(productId);
          await products.updateProducts(productId, {
            collection_id: collection!.id,
            metadata: {
              ...metadata,
              reviewed_by: email,
              seo_noindex_auto: ["no_photo"],
              content_status: "unique",
            },
          });
          const [variant] = await products.listProductVariants({ product_id: productId });
          const headers = { "x-publishable-api-key": seeded.publishableKey };
          const cart = (await post("/store/carts", { region_id: seeded.regionId }, headers)).data
            .cart;
          const added = await post(
            `/store/carts/${cart.id}/line-items?fields=*items.product`,
            { variant_id: variant!.id, quantity: 2 },
            headers,
          );
          const order = await container.resolve(Modules.ORDER).createOrders({
            currency_code: "bdt",
            email: "buyer@example.test",
            region_id: seeded.regionId,
            items: [
              {
                title: "Bullet 4MP",
                quantity: 1,
                unit_price: 3000,
                product_id: productId,
                variant_id: variant!.id,
              },
            ],
          });

          const answers = {
            collections: await store("/store/collections?fields=*products"),
            collection: await store(`/store/collections/${collection!.id}?fields=*products`),
            categories: await store("/store/product-categories?fields=*products"),
            "cart after a POST": added,
            cart: await store(`/store/carts/${cart.id}?fields=*items.product`),
            order: await api.get(`/store/orders/${order.id}?fields=*items.product`, {
              headers: { ...headers, "x-order-token": orderToken(order.id) },
              ...ok,
            }),
          };
          for (const [name, res] of Object.entries(answers)) {
            const text = JSON.stringify(res.data);
            expect([name, res.status]).toEqual([name, 200]);
            expect([name, text.includes(productId)]).toEqual([name, true]); // the product is there
            expect([name, text.includes(email)]).toEqual([name, false]);
            expect([name, text.includes("seo_noindex_auto")]).toEqual([name, false]);
            expect([name, text.includes("content_status")]).toEqual([name, false]);
          }
          // What shoppers may see stays, and so do the numbers and dates.
          const shown = answers.cart.data.cart;
          expect(shown.items[0].product.metadata).toEqual(untouched);
          expect(shown.items[0]).toMatchObject({ quantity: 2, unit_price: 3000 });
          expect(shown.item_total).toBe(6000);
          expect(new Date(shown.items[0].product.created_at).getTime()).not.toBeNaN();
        });

        it("refuses HTML, a made-up date and a date in the future in the note fields (issue 1501)", async () => {
          const tomorrow = new Date(Date.now() + 6 * 3_600_000 + 86_400_000)
            .toISOString()
            .slice(0, 10);
          const cases: [string, unknown][] = [
            ["plain text", { take_note: "<b>Great</b>" }],
            ["plain text", { take_note_bn: "<script>x</script>" }],
            ["plain text", { reviewed_by: "<i>Sales</i>" }],
            ["not an email", { reviewed_by: "staff@example.test" }],
            ["take_note", { take_note: "x".repeat(1001) }],
            ["reviewed_by", { reviewed_by: "x".repeat(121) }],
            ["real date", { reviewed_at: "2026-02-31" }],
            ["real date", { reviewed_at: "20 Dec 2026" }],
            ["not in the future", { reviewed_at: tomorrow }],
          ];
          for (const [word, body] of cases) {
            const res = await post(path(), body, staff.owner);
            expect([word, res.status]).toEqual([word, 400]);
            expect(res.data.message).toContain(word);
          }
          expect((await storeProduct()).metadata).toEqual(untouched);
          expect(await entries("product.content.update")).toHaveLength(0);
        });

        it("Bangla name and description, warranty terms and the content mark: saved, returned by the Store API, audited, cleared (issue 303)", async () => {
          const text = {
            title_bn: "বুলেট ৪ মেগাপিক্সেল",
            description_bn: "রাতে পরিষ্কার ছবি।\n\nসহজ সেটআপ।",
            content_status: "unique",
          };
          expect((await post(path(), text, staff.writer)).status).toBe(200);
          const warranty = {
            warranty_text: "2 years brand warranty.",
            warranty_text_bn: "২ বছরের ব্র্যান্ড ওয়ারেন্টি।",
          };
          expect((await post(path(), warranty, staff.manager)).status).toBe(200);
          const { content_status, ...names } = text;
          const shown = { ...untouched, ...names, ...warranty };
          expect(await staffMetadata()).toEqual({ ...shown, content_status });
          expect((await storeProduct()).metadata).toEqual(shown);

          const log = await entries("product.content.update");
          expect(log.find((e) => e.actor_role === "writer")).toMatchObject({
            entity_id: productId,
            before: { title_bn: null, description_bn: null, content_status: null },
            after: text,
          });
          expect(log.find((e) => e.actor_role === "manager")).toMatchObject({
            before: { warranty_text: null, warranty_text_bn: null },
            after: warranty,
          });
          await waitForTags("product:bullet-4mp");

          // The mark changes and is audited with what it was; "" clears every key.
          expect(
            (await post(path(), { content_status: "distributor_copy" }, staff.content_seo)).status,
          ).toBe(200);
          expect(
            (await entries("product.content.update")).map((e) => [e.before, e.after]),
          ).toContainEqual([{ content_status: "unique" }, { content_status: "distributor_copy" }]);
          const clear = Object.fromEntries(
            Object.keys({ ...text, ...warranty }).map((k) => [k, ""]),
          );
          expect((await post(path(), clear, staff.owner)).status).toBe(200);
          expect(await staffMetadata()).toEqual(untouched);
        });

        it("refuses HTML, text that is too long and an unknown content mark (issue 303)", async () => {
          const cases: [string, unknown][] = [
            ["plain text", { title_bn: "<b>বুলেট</b>" }],
            ["plain text", { description_bn: "<script>alert(1)</script>" }],
            ["plain text", { description_bn: '<img src=x onerror="alert(1)">' }],
            ["plain text", { warranty_text: "<a href='https://example.com'>terms</a>" }],
            ["title_bn", { title_bn: "x".repeat(201) }],
            ["description_bn", { description_bn: "x".repeat(10001) }],
            ["warranty_text", { warranty_text: "x".repeat(601) }],
            ["warranty_text_bn", { warranty_text_bn: "x".repeat(601) }],
            ["content_status", { content_status: "missing" }],
            ["content_status", { content_status: "reviewed" }],
          ];
          for (const [word, body] of cases) {
            const res = await post(path(), body, staff.owner);
            expect([word, res.status]).toEqual([word, 400]);
            expect(res.data.message).toContain(word);
          }
          expect(await staffMetadata()).toEqual(untouched);
          expect(await entries("product.content.update")).toHaveLength(0);
        });

        it("a Writer edits the content fields but not the warranty terms, price, stock or publish state (issue 303)", async () => {
          const content = ["owner", "manager", "content_seo", "writer", "developer"];
          const catalogue = ["owner", "manager", "developer"];
          for (const role of ROLES) {
            const text = await post(
              path(),
              { title_bn: `নাম ${role}`, description_bn: "বিবরণ", content_status: "unique" },
              staff[role],
            );
            expect([role, text.status]).toEqual([role, content.includes(role) ? 200 : 403]);
            const terms = await post(path(), { warranty_text: `By ${role}` }, staff[role]);
            expect([role, terms.status]).toEqual([role, catalogue.includes(role) ? 200 : 403]);
          }
          // Not slipped in beside a field a Writer may edit, and nothing of it is saved.
          const mixed = await post(
            path(),
            { title_bn: "মিশ্র", warranty_text_bn: "লেখক" },
            staff.writer,
          );
          expect(mixed.status).toBe(403);
          expect((await storeProduct()).metadata).toMatchObject({ title_bn: "নাম developer" });
          expect((await storeProduct()).metadata).not.toHaveProperty("warranty_text_bn");

          const { data } = await api.get(
            `/admin/products/${productId}?fields=id,status,variants.id,variants.inventory_items.inventory_item_id`,
            { headers: staff.owner, ...ok },
          );
          const variant = data.product.variants[0];
          const refused: [string, string, unknown][] = [
            ["price", `/admin/variants/${variant.id}/pricing`, { amount: 1 }],
            [
              "price (core route)",
              `/admin/products/${productId}/variants/${variant.id}`,
              { prices: [{ currency_code: "bdt", amount: 1 }] },
            ],
            ["publish state", `/admin/products/${productId}`, { status: "draft" }],
            [
              "content mark through the core route",
              `/admin/products/${productId}`,
              { metadata: { content_status: "unique" } },
            ],
            [
              "stock",
              `/admin/inventory-items/location-levels/batch`,
              {
                create: [
                  {
                    inventory_item_id: "iitem_any",
                    location_id: seeded.locationIds[0],
                    stocked_quantity: 5,
                  },
                ],
              },
            ],
          ];
          for (const [what, url, body] of refused) {
            expect([what, (await post(url, body, staff.writer)).status]).toEqual([what, 403]);
          }
          const after = await api.get(
            `/admin/products/${productId}?fields=id,status,variants.prices.amount`,
            { headers: staff.owner, ...ok },
          );
          expect(after.data.product.status).toBe("published");
          expect(after.data.product.variants[0].prices[0].amount).toBe(3000);
        });

        it("the core product routes keep the same rules for these keys, and a new description clears the content mark (issue 303)", async () => {
          const core = `/admin/products/${productId}`;
          const product = async () =>
            (
              await api.get(`${core}?fields=id,description,metadata`, {
                headers: staff.owner,
                ...ok,
              })
            ).data.product;
          const cases: [string, unknown][] = [
            ["plain text", { metadata: { description_bn: "<script>alert(1)</script>" } }],
            ["plain text", { metadata: { warranty_text: '<img src=x onerror="alert(1)">' } }],
            ["title_bn", { metadata: { title_bn: "x".repeat(201) } }],
            ["content_status", { metadata: { content_status: "missing" } }],
            ["content_status", { title: "Renamed", metadata: { content_status: true } }],
          ];
          for (const [word, body] of cases) {
            const res = await post(core, body, staff.owner);
            expect([word, res.status]).toEqual([word, 400]);
            expect(res.data.message).toContain(word);
          }
          const batch = await post(
            "/admin/products/batch",
            { update: [{ id: productId, metadata: { title_bn: "<b>নাম</b>" } }] },
            staff.owner,
          );
          expect(batch.status).toBe(400);
          expect((await product()).metadata).toEqual(untouched);

          // A valid write is cleaned like the content route's: one line, composed Unicode.
          const saved = await post(
            core,
            { metadata: { title_bn: "  ক\u09c7\u09beড\nনাম ", content_status: "unique" } },
            staff.owner,
          );
          expect(saved.status).toBe(200);
          expect((await product()).metadata).toMatchObject({
            title_bn: "ক\u09cbড নাম",
            content_status: "unique",
          });
          // The mark is for staff: the public Store API leaves it out (issue 1739).
          expect((await storeProduct()).metadata).toMatchObject({ title_bn: "ক\u09cbড নাম" });
          expect((await storeProduct()).metadata).not.toHaveProperty("content_status");

          // Medusa's edit form resends the description as it is: the mark stays.
          const { description } = await product();
          expect((await post(core, { title: "Renamed", description }, staff.owner)).status).toBe(
            200,
          );
          expect((await product()).metadata.content_status).toBe("unique");
          // New words are not the text that was marked: the mark goes, the rest stays.
          expect((await post(core, { description: "New words." }, staff.owner)).status).toBe(200);
          const after = await product();
          expect(after.description).toBe("New words.");
          expect(after.metadata).not.toHaveProperty("content_status");
          expect(after.metadata.title_bn).toBe("ক\u09cbড নাম");
          // The activity log says why the mark is gone, and who changed the text.
          const cleared = () => entries("product.content_mark.clear");
          for (let i = 0; i < 50 && !(await cleared()).length; i++) {
            await new Promise((r) => setTimeout(r, 100));
          }
          expect(await cleared()).toEqual([
            expect.objectContaining({
              entity_type: "product",
              entity_id: productId,
              actor_role: "owner",
              actor_user_id: expect.any(String),
              before: { content_status: { unique: [productId] } },
              after: { content_status: null, count: 1, reason: "description changed" },
            }),
          ]);
          // A write that changes the description and marks it keeps its mark.
          const marked = await post(
            core,
            { description: "Our words.", metadata: { content_status: "unique" } },
            staff.owner,
          );
          expect(marked.status).toBe(200);
          expect((await product()).metadata.content_status).toBe("unique");

          // The batch route follows the same rule, and both routes compose it with the guard of
          // issue 1627: metadata with nothing to write does not wipe the other stored keys.
          const update = (body: object) =>
            post("/admin/products/batch", { update: [{ id: productId, ...body }] }, staff.owner);
          expect((await update({ description: "Our words." })).status).toBe(200);
          expect((await product()).metadata.content_status).toBe("unique");
          const single = (body: object) => post(core, body, staff.owner);
          for (const [name, save] of Object.entries({ update, single })) {
            for (const metadata of [undefined, {}, null, { successor_id: "prod_x" }]) {
              const words = `${name} ${JSON.stringify(metadata)}`;
              expect((await save({ metadata: { content_status: "unique" } })).status).toBe(200);
              expect((await save({ description: words, metadata })).status).toBe(200);
              const now = await product();
              expect(now.description).toBe(words);
              expect(now.metadata).toEqual({ ...untouched, title_bn: "ক\u09cbড নাম" });
            }
          }
          // A mark that was not stored counts; the stored one sent back with new words does not.
          const both = { description: "Ours again.", metadata: { content_status: "unique" } };
          expect((await update(both)).status).toBe(200);
          expect((await product()).metadata.content_status).toBe("unique");
          expect((await update({ ...both, description: "Other words." })).status).toBe(200);
          expect((await product()).metadata).not.toHaveProperty("content_status");

          // Only the catalogue loader may say that a text was approved: from staff the product
          // route ignores it and clears the mark, the batch route refuses the whole request.
          const claim = {
            description: "Claims approval.",
            metadata: { content_status: "unique" },
            additional_data: { description_approved: true },
          };
          expect((await single({ metadata: claim.metadata })).status).toBe(200);
          const { description: stored } = await product();
          expect((await update(claim)).status).toBe(400);
          expect(await product()).toMatchObject({ description: stored, metadata: claim.metadata });
          expect((await single(claim)).status).toBe(200);
          expect((await product()).description).toBe(claim.description);
          expect((await product()).metadata).not.toHaveProperty("content_status");
        });

        it("refuses what the product page would not show, and saves nothing", async () => {
          const cases: [string, unknown][] = [
            ["spec_pdf", { spec_pdf: "http://cdn.example.com/a.pdf" }],
            ["spec_pdf", { spec_pdf: "https://cdn.example.com/a.html" }],
            [
              "no product with the handle no-such-product",
              { compare_with: ["dome-2mp", "no-such-product"] },
            ],
            ["cannot be compared with itself", { compare_with: ["bullet-4mp"] }],
            ["compare_with", { compare_with: ["a", "b", "c", "d"] }],
            // Issue 907: bought together holds existing handles, the video a YouTube link.
            [
              "bought_with: no product with the handle no-such-product",
              { bought_with: ["dome-2mp", "no-such-product"] },
            ],
            ["cannot be bought together with itself", { bought_with: ["bullet-4mp"] }],
            ["video_url", { video_url: "https://vimeo.com/123" }],
            ["pros", { pros: Array(11).fill("x") }],
            ["cons", { cons: ["x".repeat(201)] }],
            ["plain text", { best_for: ["<b>Shops</b>"] }],
            ["summary_bn", { summary_bn: "x".repeat(601) }],
            ["seo_title", { seo_title: "Not here" }],
            ["at least one", {}],
          ];
          for (const [word, body] of cases) {
            const res = await post(path(), body, staff.owner);
            expect([word, res.status]).toEqual([word, 400]);
            expect(res.data.message).toContain(word);
          }
          expect((await storeProduct()).metadata).toEqual(untouched);
          expect(await entries("product.content.update")).toHaveLength(0);
          expect(
            (await post("/admin/products/prod_missing/content", { pros: ["x"] }, staff.owner))
              .status,
          ).toBe(404);
        });

        it("only roles that may edit product content can save; a content editor cannot change a price", async () => {
          const allowed = ["owner", "manager", "content_seo", "writer", "developer"];
          for (const role of ROLES) {
            const res = await post(path(), { pros: [`By ${role}`] }, staff[role]);
            expect([role, res.status]).toEqual([role, allowed.includes(role) ? 200 : 403]);
          }
          const { data } = await api.get(`/admin/products/${productId}?fields=id,variants.id`, {
            headers: staff.owner,
            ...ok,
          });
          const variantId = data.product.variants[0].id;
          for (const role of ["writer", "content_seo"] as const) {
            expect(
              (await post(`/admin/variants/${variantId}/pricing`, { amount: 1 }, staff[role]))
                .status,
            ).toBe(403);
          }
        });

        it("a failed audit write undoes the save", async () => {
          const spy = failAudit();
          const res = await post(path(), { pros: ["Not saved"], spec_pdf: "" }, staff.owner);
          spy.mockRestore();
          expect(res.status).toBeGreaterThanOrEqual(400);
          const [product] = await getContainer()
            .resolve(Modules.PRODUCT)
            .listProducts({ id: productId }, { select: ["metadata"] });
          expect(product!.metadata).toEqual(untouched);
        });
      });

      describe("POST /admin/products/:id/details (issue 297)", () => {
        const path = () => `/admin/products/${productId}/details`;
        const storeProduct = async () =>
          (await store("/store/products?handle=bullet-4mp&fields=id,handle,metadata")).data
            .products[0];
        const untouched = { features: ["Night vision"], seo_title: "Old title" };

        it("saves the facts the product page prints; admin and Store API return them; audited; cache dropped", async () => {
          const text = {
            model_number: "DS-2CD1043G0-I",
            mpn: "311315751",
            features: ["Night vision 30 m", "IP67"],
            needs_photo: true,
          };
          const facts = { ...text, key_specs: { Resolution: "4MP", "Lens (mm)": "2.8" } };
          const res = await post(path(), facts, staff.writer);
          expect(res.status).toBe(200);
          // The audit log masks any key with the word "key": the rows are logged as lines.
          const logged = { ...text, spec_rows: ["Resolution: 4MP", "Lens (mm): 2.8"] };
          expect(res.data.details).toEqual(logged);
          expect((await post(path(), { warranty: 24 }, staff.manager)).status).toBe(200);
          const saved = { ...facts, warranty: 24 };
          expect((await storeProduct()).metadata).toEqual({ ...untouched, ...saved });
          const admin = await api.get(`/admin/products/${productId}?fields=id,metadata`, {
            headers: staff.writer,
            ...ok,
          });
          expect(admin.data.product.metadata).toEqual({ ...untouched, ...saved });

          const log = await entries("product.details.update");
          expect(log).toHaveLength(2);
          expect(log.find((e) => e.actor_role === "writer")).toMatchObject({
            entity_id: productId,
            before: {
              model_number: null,
              features: ["Night vision"],
              spec_rows: null,
              needs_photo: null,
            },
            after: logged,
          });
          expect(log.find((e) => e.actor_role === "manager")).toMatchObject({
            before: { warranty: null },
            after: { warranty: 24 },
          });
          // Ours only, not also the generic core-write entry.
          expect(await entries("products.details")).toHaveLength(0);
          const tags = await waitForTags("product:bullet-4mp");
          expect(tags).toContain("listing");

          // The spec rows are replaced as a whole: a row left out is gone.
          expect(
            (await post(path(), { key_specs: { Resolution: "5MP" } }, staff.writer)).status,
          ).toBe(200);
          expect((await storeProduct()).metadata.key_specs).toEqual({ Resolution: "5MP" });

          // "", [] and {} clear a key; false is saved (the photo is shown again).
          const clear = { mpn: "", warranty: "", features: [], key_specs: {}, needs_photo: false };
          expect((await post(path(), clear, staff.owner)).status).toBe(200);
          expect((await storeProduct()).metadata).toEqual({
            seo_title: "Old title",
            model_number: facts.model_number,
            needs_photo: false,
          });
        });

        it("refuses what the product page would not print, and saves nothing", async () => {
          const cases: [string, unknown][] = [
            ["warranty", { warranty: 0 }],
            ["warranty", { warranty: "12" }],
            ["warranty", { warranty: 1.5 }],
            ["key_specs", { key_specs: { Resolution: "" } }],
            ["key_specs", { key_specs: { "Lens: mm": "2.8" } }],
            ["key_specs", { key_specs: ["Resolution"] }],
            ["plain text", { features: ["<b>Sharp</b>"] }],
            ["model_number", { model_number: "x".repeat(121) }],
            ["needs_photo", { needs_photo: "no" }],
            ["seo_title", { seo_title: "Raw" }],
            ["at least one", {}],
          ];
          for (const [word, body] of cases) {
            const res = await post(path(), body, staff.owner);
            expect([word, res.status]).toEqual([word, 400]);
            expect(res.data.message).toContain(word);
          }
          expect((await storeProduct()).metadata).toEqual(untouched);
          expect(await entries("product.details.update")).toHaveLength(0);
          expect(
            (await post("/admin/products/prod_missing/details", { mpn: "x" }, staff.owner)).status,
          ).toBe(404);
        });

        it("content roles edit the facts; only catalogue editors change the warranty", async () => {
          const content = ["owner", "manager", "content_seo", "writer", "developer"];
          const catalogue = ["owner", "manager", "developer"];
          for (const role of ROLES) {
            const facts = await post(path(), { model_number: `By ${role}` }, staff[role]);
            expect([role, facts.status]).toEqual([role, content.includes(role) ? 200 : 403]);
            const warranty = await post(path(), { mpn: "x", warranty: 12 }, staff[role]);
            expect([role, warranty.status]).toEqual([role, catalogue.includes(role) ? 200 : 403]);
          }
        });

        it("the home page's Featured switch: catalogue editors only; saved, audited, home cache dropped (issue 1118)", async () => {
          const catalogue = ["owner", "manager", "developer"];
          for (const role of ROLES) {
            const res = await post(path(), { featured: true }, staff[role]);
            expect([role, res.status]).toEqual([role, catalogue.includes(role) ? 200 : 403]);
          }
          // A Writer may not slip it in beside a fact they may edit, and nothing of it is saved.
          await post(path(), { featured: false }, staff.owner);
          received.length = 0;
          const mixed = await post(path(), { mpn: "By writer", featured: true }, staff.writer);
          expect(mixed.status).toBe(403);
          expect((await storeProduct()).metadata).toEqual({ ...untouched, featured: false });

          const on = await post(path(), { featured: true }, staff.manager);
          expect(on.status).toBe(200);
          expect(on.data.details).toEqual({ featured: true });
          expect((await storeProduct()).metadata).toEqual({ ...untouched, featured: true });
          const admin = await api.get(`/admin/products/${productId}?fields=id,metadata`, {
            headers: staff.manager,
            ...ok,
          });
          expect(admin.data.product.metadata.featured).toBe(true);
          // The home page's Featured row is read with the `listing` tag.
          expect(await waitForTags("listing")).toContain("product:bullet-4mp");

          received.length = 0;
          expect((await post(path(), { featured: false }, staff.manager)).status).toBe(200);
          expect((await storeProduct()).metadata.featured).toBe(false);
          await waitForTags("listing");

          const log = (await entries("product.details.update")).filter(
            (e) => e.actor_role === "manager",
          );
          expect(log).toHaveLength(3);
          expect(log.map((e) => [e.before, e.after])).toEqual(
            expect.arrayContaining([
              [{ featured: false }, { featured: true }],
              [{ featured: true }, { featured: false }],
            ]),
          );
          expect(log[0]).toMatchObject({ entity_type: "product", entity_id: productId });
          expect(await entries("products.details")).toHaveLength(0);
        });

        it("a failed audit write undoes the save", async () => {
          const spy = failAudit();
          const res = await post(path(), { model_number: "Not saved", features: [] }, staff.owner);
          spy.mockRestore();
          expect(res.status).toBeGreaterThanOrEqual(400);
          const [product] = await getContainer()
            .resolve(Modules.PRODUCT)
            .listProducts({ id: productId }, { select: ["metadata"] });
          expect(product!.metadata).toEqual(untouched);
        });
      });

      // The two product page flags saved through the core product route by their widgets
      // ("Discontinued by the maker", "Hide from Google").
      describe("product page flags on POST /admin/products/:id (issue 297)", () => {
        const path = () => `/admin/products/${productId}`;
        const flags = async () => {
          const { metadata } = (
            await store("/store/products?handle=bullet-4mp&fields=id,handle,metadata")
          ).data.products[0];
          return {
            discontinued: metadata.manufacturer_discontinued,
            noindex: metadata.seo_noindex,
          };
        };

        it("discontinued and hide from Google round-trip, are audited, and follow the role matrix", async () => {
          expect(
            (await post(path(), { metadata: { manufacturer_discontinued: true } }, staff.manager))
              .status,
          ).toBe(200);
          expect(
            (await post(path(), { metadata: { seo_noindex: true } }, staff.content_seo)).status,
          ).toBe(200);
          expect(await flags()).toEqual({ discontinued: true, noindex: true });

          for (const end = Date.now() + 10_000; ;) {
            const log = (await entries("products.update")).filter((e) => e.entity_id === productId);
            if (log.length >= 2) {
              expect(log.map((e) => e.actor_role).sort()).toEqual(["content_seo", "manager"]);
              expect(log.find((e) => e.actor_role === "manager")!.after).toMatchObject({
                metadata: { manufacturer_discontinued: true },
              });
              break;
            }
            if (Date.now() > end) throw new Error("no audit entry for the product update");
            await new Promise((r) => setTimeout(r, 100));
          }

          // A Writer changes neither flag; Content & SEO cannot mark a product discontinued.
          for (const [role, metadata] of [
            ["writer", { seo_noindex: false }],
            ["writer", { manufacturer_discontinued: false }],
            ["content_seo", { manufacturer_discontinued: false }],
          ] as const) {
            expect([role, (await post(path(), { metadata }, staff[role])).status]).toEqual([
              role,
              403,
            ]);
          }
          expect(await flags()).toEqual({ discontinued: true, noindex: true });

          expect(
            (
              await post(
                path(),
                { metadata: { manufacturer_discontinued: false, seo_noindex: false } },
                staff.owner,
              )
            ).status,
          ).toBe(200);
          expect(await flags()).toEqual({ discontinued: false, noindex: false });
        });
      });
    });
  },
});
