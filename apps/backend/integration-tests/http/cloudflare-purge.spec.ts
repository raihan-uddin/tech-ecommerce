import { createHmac } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createProductCategoriesWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import {
  flushPurge,
  PURGE_MAX_WAIT_MS,
  PURGE_QUIET_MS,
  purgeTiming,
} from "../../src/lib/cloudflare-purge";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  seedStore,
  type SeedStoreResult,
} from "../../src/lib/seed-store";
import { flushRevalidation, revalidateProducts } from "../../src/lib/storefront-revalidate";
import { BRAND_MODULE } from "../../src/modules/brand";
import type BrandModuleService from "../../src/modules/brand/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(10 * 60 * 1000);

const [client] = loadAllClients();
const SECRET = "test-revalidate-secret";
const ZONE = "test-zone";

/**
 * A stand-in storefront `/api/revalidate`: checks the signature and answers with the URLs to
 * purge the way apps/storefront/src/lib/revalidate.ts builds them (EN at "/", Bangla at "/bn").
 */
let origin = "";
/** Every product handle the backend announced. */
const announced = new Set<string>();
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
    const { tags, paths = [] } = JSON.parse(body) as { tags: string[]; paths?: string[] };
    for (const t of tags) if (t.startsWith("product:")) announced.add(t.slice(8));
    const pages = [
      ...tags.filter((t) => t.startsWith("product:")).map((t) => `/${t.slice(8)}`),
      ...(tags.includes("listing") ? ["/"] : []),
      ...paths,
    ];
    const purge = [...new Set(pages)].flatMap((p) => [
      p === "/" ? origin : origin + p,
      p === "/" ? `${origin}/bn` : `${origin}/bn${p}`,
    ]);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ purge }));
  });
});

/** Every request to the Cloudflare API, caught before it leaves the process. */
const purges: { at: number; body: { files?: string[]; hosts?: string[] } }[] = [];
const realFetch = global.fetch;
const savedEnv = { ...process.env };

/** Waits until no purge call has been made for a while (the queue's own timers send them). */
async function quietPurges(timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  let seen = -1;
  let stableSince = Date.now();
  while (Date.now() < end) {
    if (purges.length !== seen) {
      seen = purges.length;
      stableSince = Date.now();
    } else if (
      purges.length &&
      Date.now() - stableSince > purgeTiming.quietMs + purgeTiming.maxWaitMs + 1000
    ) {
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Cloudflare purge after a change (#23, #260)", () => {
      let seeded: SeedStoreResult;
      let headers: Record<string, string>;
      let categoryId: string;
      let brandId: string;

      beforeAll(async () => {
        await new Promise<void>((r) => storefront.listen(0, "127.0.0.1", r));
        origin = `http://127.0.0.1:${(storefront.address() as AddressInfo).port}`;
        Object.assign(process.env, {
          STOREFRONT_URL: origin,
          REVALIDATE_SECRET: SECRET,
          CF_ZONE_ID: ZONE,
          CF_PURGE_TOKEN: "test-purge-token",
        });
        global.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
          const url = String(input instanceof Request ? input.url : input);
          if (url.startsWith("https://api.cloudflare.com/")) {
            expect(url).toBe(`https://api.cloudflare.com/client/v4/zones/${ZONE}/purge_cache`);
            purges.push({ at: Date.now(), body: JSON.parse(String(init?.body)) });
            return new Response('{"success":true}', { status: 200 });
          }
          return realFetch(input, init);
        }) as typeof fetch;
      });

      afterAll(async () => {
        global.fetch = realFetch;
        await new Promise((r) => storefront.close(r));
        process.env = savedEnv;
      });

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        headers = (await staffUser(container, "owner")).headers;
        const { result: cats } = await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [{ name: "Purge CCTV", handle: "purge-cctv", is_active: true }],
          },
        });
        const { result: sub } = await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [
              {
                name: "Purge IP",
                handle: "purge-ip",
                is_active: true,
                parent_category_id: cats[0]!.id,
              },
            ],
          },
        });
        categoryId = sub[0]!.id;
        const brand = await container
          .resolve<BrandModuleService>(BRAND_MODULE)
          .createBrands({ name: "Purge Brand", handle: "purge-brand" });
        brandId = brand.id;
      });

      afterEach(() => {
        Object.assign(purgeTiming, { quietMs: PURGE_QUIET_MS, maxWaitMs: PURGE_MAX_WAIT_MS });
      });

      /** Creates products, then lets their own creation purges pass and forgets them. */
      async function products(n: number) {
        const container = getContainer();
        const created: { id: string; variantId: string; sku: string }[] = [];
        for (let i = 0; i < n; i += 100) {
          const { result } = await createProductsWorkflow(container).run({
            input: {
              products: Array.from({ length: Math.min(100, n - i) }, (_, k) => ({
                title: `Camera ${i + k}`,
                handle: `purge-camera-${i + k}`,
                status: ProductStatus.PUBLISHED,
                category_ids: [categoryId],
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: `PURGE-${i + k}`,
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 2500 }],
                  },
                ],
              })),
            },
          });
          for (const p of result)
            created.push({ id: p.id, variantId: p.variants[0]!.id, sku: p.variants[0]!.sku! });
        }
        await container.resolve(ContainerRegistrationKeys.LINK).create(
          created.map((p) => ({
            [Modules.PRODUCT]: { product_id: p.id },
            [BRAND_MODULE]: { brand_id: brandId },
          })),
        );
        await new Promise((r) => setTimeout(r, 1500));
        await flushRevalidation();
        await flushPurge();
        purges.length = 0;
        return created;
      }

      it("a price change in admin purges the product page, home and its category pages, EN and /bn, within 60 s", async () => {
        // With the real times, right after another purge: the longest it can take.
        const [p] = await products(1);
        const started = Date.now();
        const res = await api.post(
          `/admin/products/${p!.id}/variants/${p!.variantId}`,
          { prices: [{ currency_code: "bdt", amount: 2400 }] },
          { headers },
        );
        expect(res.status).toBe(200);
        await quietPurges();
        expect(purges).toHaveLength(1);
        expect(purges[0]!.at - started).toBeLessThan(60_000);
        console.log(`[#23] price change → Cloudflare purge in ${purges[0]!.at - started} ms`);
        expect(new Set(purges[0]!.body.files)).toEqual(
          new Set([
            `${origin}/purge-camera-0`,
            `${origin}/bn/purge-camera-0`,
            origin,
            `${origin}/bn`,
            `${origin}/purge-cctv`,
            `${origin}/bn/purge-cctv`,
            `${origin}/purge-cctv/purge-ip`,
            `${origin}/bn/purge-cctv/purge-ip`,
            // #1098: the pages that list it with its price.
            `${origin}/price-list/purge-cctv`,
            `${origin}/bn/price-list/purge-cctv`,
            `${origin}/price-list/purge-ip`,
            `${origin}/bn/price-list/purge-ip`,
            `${origin}/brand/purge-brand`,
            `${origin}/bn/brand/purge-brand`,
          ]),
        );
      });

      it("a brand's and a category's text purge their own pages (#1098)", async () => {
        Object.assign(purgeTiming, { quietMs: 300, maxWaitMs: 300 });
        const text = { description: { en: "New text", bn: "নতুন লেখা" } };
        await products(1);
        const brand = await api.post(`/admin/brands/${brandId}/content`, text, { headers });
        expect(brand.status).toBe(200);
        const category = await api.post(
          `/admin/categories/${categoryId}/content`,
          { note: "New note" },
          { headers },
        );
        expect(category.status).toBe(200);
        await quietPurges();
        const files = purges.flatMap((p) => p.body.files ?? []);
        expect(files).toEqual(
          expect.arrayContaining([
            `${origin}/brand/purge-brand`,
            `${origin}/purge-cctv/purge-ip`,
            `${origin}/bn/purge-cctv/purge-ip`,
            `${origin}/price-list/purge-ip`,
          ]),
        );
      });

      // #1098: a page from the edge may show an old price for some minutes. It never sells at it.
      it("an item added after a price change is ordered at the new price, whatever a page still shows", async () => {
        const [p] = await products(1);
        const store = { "x-publishable-api-key": seeded.publishableKey };
        const price = (amount: number) =>
          api.post(
            `/admin/products/${p!.id}/variants/${p!.variantId}`,
            { prices: [{ currency_code: "bdt", amount }], manage_inventory: false },
            { headers },
          );
        await price(2500);
        const open = async () => {
          const { data } = await api.post(
            "/store/carts",
            {
              region_id: seeded.regionId,
              items: [{ variant_id: p!.variantId, quantity: 1 }],
            },
            { headers: store },
          );
          return data.cart as { id: string; item_total: number };
        };
        // The storefront's checkout action: the address first, then method and payment.
        const checkout = async (cartId: string) => {
          await api.post(
            `/store/carts/${cartId}`,
            {
              email: "shopper@example.com",
              shipping_address: {
                first_name: "Test Shopper",
                address_1: "Road 1",
                city: "Dhaka",
                province: "Dhaka",
                country_code: "bd",
                phone: "01700000000",
              },
            },
            { headers: store },
          );
          const options = await getContainer()
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          await api.post(
            `/store/carts/${cartId}/shipping-methods`,
            { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
            { headers: store },
          );
          const { data } = await api.post(
            "/store/payment-collections",
            { cart_id: cartId },
            { headers: store },
          );
          await api.post(
            `/store/payment-collections/${data.payment_collection.id}/payment-sessions`,
            { provider_id: COD_PROVIDER },
            { headers: store },
          );
          const done = await api.post(`/store/carts/${cartId}/complete`, {}, { headers: store });
          expect(done.data.type).toBe("order");
          return done.data.order as { item_total: number };
        };

        const before = await open(); // in the cart before the change, checked out after it
        expect(before.item_total).toBe(2500);
        await price(2900);
        const after = await open(); // added from a page that still says 2,500
        expect(after.item_total).toBe(2900);
        expect((await checkout(after.id)).item_total).toBe(2900);
        expect((await checkout(before.id)).item_total).toBe(2900);
      });

      // One burst, one call. The purge waits until the test has seen all 500 products announced,
      // so the machine's speed plays no part (issue 1823). How a slow burst is spread over time is
      // in src/lib/__tests__/cloudflare-purge.unit.spec.ts.
      it("a 500-row stock count CSV announces every product and purges the shop in one call", async () => {
        const list = await products(500);
        Object.assign(purgeTiming, { quietMs: 3_600_000, maxWaitMs: 3_600_000 });
        announced.clear();
        const csv = ["sku,quantity", ...list.map((p, i) => `${p.sku},${(i % 7) + 1}`)].join("\n");
        const preview = await api.post("/admin/stock-count/preview", { csv }, { headers });
        expect(preview.data.changes).toHaveLength(500);
        const applied = await api.post(
          "/admin/stock-count/apply",
          { csv, token: preview.data.token },
          { headers },
        );
        expect(applied.data).toMatchObject({ updated: 500 });
        const end = Date.now() + 5 * 60_000;
        while (announced.size < 500 && Date.now() < end) {
          await new Promise((r) => setTimeout(r, 250));
        }
        expect(announced.size).toBe(500);
        // The storefront's last answer is on its way to the queue.
        await flushRevalidation();
        await new Promise((r) => setTimeout(r, 1000));
        expect(purges).toHaveLength(0);
        expect(await flushPurge()).toBe(1);
        expect(purges.map((c) => c.body)).toEqual([{ hosts: ["127.0.0.1"] }]);
      });

      it("what is still waiting is sent when the server stops", async () => {
        const [p] = await products(1);
        Object.assign(purgeTiming, { quietMs: 3_600_000, maxWaitMs: 3_600_000 });
        await revalidateProducts(getContainer(), [p!.id]);
        expect(purges).toHaveLength(0);
        // As Medusa does on SIGTERM, for this one module.
        const module = getContainer().resolve(SHOP_SETTINGS_MODULE) as {
          __hooks: { onApplicationShutdown(): Promise<void> };
        };
        await module.__hooks.onApplicationShutdown();
        expect(purges.flatMap((c) => c.body.files ?? [])).toContain(`${origin}/purge-camera-0`);
      });

      it("without CF_ZONE_ID and CF_PURGE_TOKEN nothing is purged", async () => {
        const [p] = await products(1);
        delete process.env.CF_ZONE_ID;
        delete process.env.CF_PURGE_TOKEN;
        try {
          await api.post(
            `/admin/products/${p!.id}/variants/${p!.variantId}`,
            { prices: [{ currency_code: "bdt", amount: 2300 }] },
            { headers },
          );
          await new Promise((r) => setTimeout(r, 1500));
          await flushRevalidation();
          await flushPurge();
          expect(purges).toHaveLength(0);
        } finally {
          process.env.CF_ZONE_ID = ZONE;
          process.env.CF_PURGE_TOKEN = "test-purge-token";
        }
      });
    });
  },
});
