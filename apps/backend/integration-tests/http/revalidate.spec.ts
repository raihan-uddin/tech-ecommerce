import { createHmac, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createProductCategoriesWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { flushRevalidation } from "../../src/lib/storefront-revalidate";
import { loadAllClients } from "../helpers/clients";
import { trackRevalidations } from "../helpers/revalidation";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

const [client] = loadAllClients();
const SECRET = "test-revalidate-secret";

/** A stand-in storefront `/api/revalidate` that checks the signature and records the tags. */
const received: string[][] = [];
type Doc = { id: string; in_stock: boolean };
const indexed: Doc[] = [];
const storefront = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    // It stands in for the search too: documents are recorded, every task has succeeded.
    if (req.url!.startsWith("/indexes/")) indexed.push(...(JSON.parse(body) as Doc[]));
    if (req.url!.startsWith("/indexes/") || req.url!.startsWith("/tasks/")) {
      res.writeHead(200).end(JSON.stringify({ taskUid: 1, status: "succeeded" }));
      return;
    }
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
  MEILI: process.env.MEILISEARCH_HOST,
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
      let revalidations: ReturnType<typeof trackRevalidations>;

      beforeAll(async () => {
        await new Promise<void>((r) => storefront.listen(0, "127.0.0.1", r));
        process.env.STOREFRONT_URL = `http://127.0.0.1:${(storefront.address() as AddressInfo).port}`;
        process.env.REVALIDATE_SECRET = SECRET;
        revalidations = trackRevalidations(getContainer());
      });

      afterAll(async () => {
        revalidations.restore();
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
        await revalidations.settle(); // the calls of the setup above
        received.length = 0;
      });

      const post = (path: string, body: object) =>
        api.post(path, body, { headers, validateStatus: () => true });

      it("theme: only a publish that opens or closes pages expires them at once (issue 2529)", async () => {
        const { defaults } = (await api.get("/admin/theme/options", { headers })).data;
        const theme = (flags: object, more = {}) => ({
          ...defaults,
          ...more,
          flags: { ...defaults.flags, package_builder: false, ...flags },
        });
        const sent = async (path: string, body: object) => {
          const res = await post(path, body);
          expect(res.status).toBe(200);
          await revalidations.settle();
          return { tags: received.splice(0), version: res.data.version as number };
        };
        const publish = (value: object) => sent("/admin/theme/publish", { value, note: "test" });
        const atOnce = [["theme", "theme-switches"]];

        const { version } = await publish(theme({}));
        expect((await publish(theme({ package_builder: true }))).tags).toEqual(atOnce);
        // The look, and a switch that closes no page: served from the old copy while it refreshes.
        const look = theme({ package_builder: true, shopper_dark_mode: true }, { hero: "b" });
        expect((await publish(look)).tags).toEqual([["theme"]]);
        expect((await sent(`/admin/theme/rollback/${version}`, {})).tags).toEqual(atOnce);
        expect(
          (await sent("/admin/settings/theme", { value: theme({ package_builder: true }) })).tags,
        ).toEqual(atOnce);
      });

      it("stock: a batch stock change (the go-live count) revalidates the product page and listings", async () => {
        const res = await post("/admin/inventory-items/location-levels/batch", {
          create: [
            { inventory_item_id: itemId, location_id: seeded.locationIds[0], stocked_quantity: 5 },
          ],
        });
        expect(res.status).toBeLessThan(300);
        const tags = await waitForTags("product:dahua-hac-hdw1200tlp-a");
        expect(tags).toContain("listing");

        await revalidations.settle();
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

      describe("stock moved or received (issues 2018 and 2019)", () => {
        beforeEach(async () => {
          process.env.MEILISEARCH_HOST = process.env.STOREFRONT_URL;
          indexed.length = 0;
        });
        afterEach(() => {
          if (savedEnv.MEILI === undefined) delete process.env.MEILISEARCH_HOST;
          else process.env.MEILISEARCH_HOST = savedEnv.MEILI;
        });
        /** The page is refreshed, and the search has the product in stock. */
        const told = async () => {
          await revalidations.settle();
          const pages = received.flat().filter((t) => t === "product:dahua-hac-hdw1200tlp-a");
          expect(pages).not.toHaveLength(0);
          expect(indexed.at(-1)).toMatchObject({ id: productId, in_stock: true });
        };

        it("a transfer refreshes the product page and the search", async () => {
          const container = getContainer();
          const { id } = await container
            .resolve(Modules.STOCK_LOCATION)
            .createStockLocations({ name: "Back room" });
          await container
            .resolve(Modules.INVENTORY)
            .createInventoryLevels([
              { inventory_item_id: itemId, location_id: id, stocked_quantity: 5 },
            ]);
          await revalidations.settle();
          received.length = 0;
          indexed.length = 0;
          const res = await post("/admin/stock-transfers", {
            transfer_id: randomUUID(),
            variant_id: variantId,
            from_location_id: id,
            to_location_id: seeded.locationIds[0],
            quantity: 5,
          });
          expect(res.status).toBe(200);
          await told();
        });

        it("a delivery refreshes the page and the search of a sold-out product", async () => {
          const made = await post("/admin/expected-restocks", {
            variant_id: variantId,
            quantity: 3,
            expected_date: "2099-01-01",
          });
          expect(made.status).toBe(201);
          await revalidations.settle();
          received.length = 0;
          indexed.length = 0;
          const res = await post(
            `/admin/expected-restocks/${made.data.expected_restock.id}/receive`,
            { location_id: seeded.locationIds[0] },
          );
          expect(res.status).toBe(200);
          await told();
        });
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

        await revalidations.settle();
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
    });
  },
});
