import { createHmac } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, ProductStatus } from "@medusajs/framework/utils";
import {
  createProductCategoriesWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { flushRevalidation } from "../../src/lib/storefront-revalidate";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

const [client] = loadAllClients();
const SECRET = "test-revalidate-secret";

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
  const end = Date.now() + timeoutMs;
  for (;;) {
    await flushRevalidation();
    if (received.some((tags) => tags.includes(tag))) return received.find((t) => t.includes(tag))!;
    if (Date.now() > end)
      throw new Error(`no revalidation with ${tag}: ${JSON.stringify(received)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("stock and price changes revalidate the storefront (#737)", () => {
      let seeded: SeedStoreResult;
      let productId: string;
      let variantId: string;
      let itemId: string;
      let headers: Record<string, string>;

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
        headers = (await staffUser(container, "owner")).headers;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Dahua camera",
                handle: "dahua-hac-hdw1200tlp-a",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: "DH-1200",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 2500 }],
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
        itemId = (data[0] as { inventory_items: { inventory_item_id: string }[] })
          .inventory_items[0]!.inventory_item_id;
        await flushRevalidation();
        received.length = 0;
      });

      const post = (path: string, body: object) =>
        api.post(path, body, { headers, validateStatus: () => true });

      it("stock: a batch stock change (the go-live count) revalidates the product page and listings", async () => {
        const res = await post("/admin/inventory-items/location-levels/batch", {
          create: [
            { inventory_item_id: itemId, location_id: seeded.locationIds[0], stocked_quantity: 5 },
          ],
        });
        expect(res.status).toBeLessThan(300);
        const tags = await waitForTags("product:dahua-hac-hdw1200tlp-a");
        expect(tags).toContain("listing");

        received.length = 0;
        const update = await post(
          `/admin/inventory-items/${itemId}/location-levels/${seeded.locationIds[0]}`,
          {
            stocked_quantity: 0,
          },
        );
        expect(update.status).toBeLessThan(300);
        await waitForTags("product:dahua-hac-hdw1200tlp-a");
      });

      it("price: a variant price edit revalidates the product page and listings", async () => {
        const res = await post(`/admin/products/${productId}/variants/${variantId}`, {
          prices: [{ currency_code: "bdt", amount: 2400 }],
        });
        expect(res.status).toBe(200);
        expect(await waitForTags("product:dahua-hac-hdw1200tlp-a")).toContain("listing");
      });

      it("price list: a sale price revalidates the products it prices", async () => {
        const res = await post("/admin/price-lists", {
          title: "Launch sale",
          description: "Launch",
          type: "sale",
          status: "active",
          prices: [{ variant_id: variantId, amount: 2000, currency_code: "bdt" }],
        });
        expect(res.status).toBe(200);
        expect(await waitForTags("product:dahua-hac-hdw1200tlp-a")).toContain("listing");
      });

      it("a stock count upload (#318) and a new low-stock threshold (#314) revalidate product pages", async () => {
        const csv = "sku,quantity\nDH-1200,6\n";
        const preview = await post("/admin/stock-count/preview", { csv });
        const applied = await post("/admin/stock-count/apply", { csv, token: preview.data.token });
        expect(applied.data).toMatchObject({ updated: 1 });
        expect(await waitForTags("product:dahua-hac-hdw1200tlp-a")).toContain("listing");

        received.length = 0;
        const saved = await post("/admin/settings/stock", { value: { in_stock_min: 10 } });
        expect(saved.status).toBe(200);
        await waitForTags("settings");
        expect(await waitForTags("product:dahua-hac-hdw1200tlp-a")).toContain("listing");
      });

      it("writing a redirect revalidates the storefront redirects tag (issue 1050)", async () => {
        received.length = 0;
        const created = await post("/admin/redirects", {
          from_path: "/old-revalidate-path",
          to_path: "/cctv-camera",
        });
        expect(created.status).toBe(201);
        expect(await waitForTags("redirects")).toEqual(["redirects"]);

        received.length = 0;
        const removed = await api.delete(`/admin/redirects/${created.data.redirect.id}`, {
          headers,
          validateStatus: () => true,
        });
        expect(removed.status).toBe(200);
        expect(await waitForTags("redirects")).toEqual(["redirects"]);
      });

      it("a category rename revalidates the storefront redirects tag (issue 1050)", async () => {
        const container = getContainer();
        const {
          result: [cat],
        } = await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [
              { name: "Revalidate Cat", handle: "revalidate-cat-from", is_active: true },
            ],
          },
        });
        received.length = 0;
        const res = await post(`/admin/product-categories/${cat!.id}`, {
          handle: "revalidate-cat-to",
        });
        expect(res.status).toBe(200);
        expect(await waitForTags("redirects")).toEqual(["redirects"]);
      });

      it("many changes in a moment become one call", async () => {
        for (const amount of [2300, 2200, 2100]) {
          await post(`/admin/products/${productId}/variants/${variantId}`, {
            prices: [{ currency_code: "bdt", amount }],
          });
        }
        await waitForTags("product:dahua-hac-hdw1200tlp-a");
        expect(received).toHaveLength(1);
      });
    });
  },
});
