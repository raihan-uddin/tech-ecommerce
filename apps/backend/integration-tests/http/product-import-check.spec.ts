import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { PHOTOS_BUSY_MESSAGE } from "../../src/lib/price-margin-text";
import type { ImportProblem } from "../../src/lib/product-import-problems";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { MEDIA_MODULE } from "../../src/modules/media";
import type MediaModuleService from "../../src/modules/media/service";
import { beforePhotoWrite } from "../helpers/before-photo-write";
import { loadAllClients } from "../helpers/clients";
import { endWaitingImports } from "../helpers/imports";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

// A product CSV file is checked as a whole before anything is written, at the upload and again when
// the import starts (issues 1964, 1985, 1986). Test data only.
const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const ROUTES = ["/admin/products/imports", "/admin/products/import"] as const;
type Route = (typeof ROUTES)[number];
type Cells = Record<string, string | number>;

const toCsv = (rows: Cells[]) => {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: string | number = "") => `"${String(v).replaceAll('"', '""')}"`;
  return [columns.join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join(
    "\n",
  );
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("check of a product CSV file (issue 1964)", () => {
      let website: { id: string; name: string };
      let headers: Record<string, string>;
      let dome: {
        id: string;
        images: { id: string; url: string }[];
        variants: { id: string; sku: string; title: string }[];
      };

      const admin = (url: string, body: object, as = headers) =>
        api.post(url, body, { headers: as, ...ok });

      const make = async (body: object) => {
        const res = await admin("/admin/products?fields=id,*variants,*images", body);
        expect([res.status, res.data.message]).toEqual([200, undefined]);
        const product = res.data.product as typeof dome;
        product.variants.sort((a, b) => a.title.localeCompare(b.title));
        return product;
      };

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        // Manager: `catalogue.edit`, the permission of the import.
        headers = (await staffUser(container, "manager")).headers;
        const channel = await container
          .resolve(Modules.SALES_CHANNEL)
          .retrieveSalesChannel(seeded.salesChannelId);
        website = { id: channel.id, name: channel.name };
        dome = await make({
          title: "Dome / camera",
          handle: "dome",
          status: "published",
          sales_channels: [{ id: website.id }],
          options: [{ title: "Size", values: ["A", "B"] }],
          variants: ["A", "B"].map((size) => ({
            title: size,
            sku: `CAM-${size}`,
            manage_inventory: false,
            options: { Size: size },
            prices: [
              { currency_code: "bdt", amount: 5000 },
              { currency_code: "usd", amount: 50 },
            ],
          })),
        });
      });

      afterEach(() => endWaitingImports(getContainer()));

      /** The rows of the product in the shop, with every price. */
      const domeRows = (extra: Cells = {}): Cells[] =>
        dome.variants.map((v) => ({
          "Product Id": dome.id,
          "Product Handle": "dome",
          "Product Title": "Dome / camera",
          "Variant Id": v.id,
          "Variant Title": v.title,
          "Variant Sku": v.sku,
          "Variant Price BDT": 5000,
          "Variant Price USD": 50,
          ...extra,
        }));
      const newRow = (handle: string, extra: Cells = {}): Cells => ({
        "Product Handle": handle,
        "Product Title": `New ${handle}`,
        "Product Status": "published",
        "Product Sales Channel 1": website.id,
        "Variant Title": "One",
        "Variant Sku": `NEW-${handle}`,
        "Variant Manage Inventory": "FALSE",
        "Variant Option 1 Name": "Size",
        "Variant Option 1 Value": "One",
        "Variant Price BDT": 100,
        ...extra,
      });

      const upload = async (rows: Cells[] | string, route: Route = ROUTES[0], as = headers) => {
        const csv = typeof rows === "string" ? rows : toCsv(rows);
        if (route === "/admin/products/import") {
          const form = new FormData();
          form.append("file", new Blob([csv], { type: "text/csv" }), "products.csv");
          return api.post(route, form, { headers: as, ...ok });
        }
        const file = await getContainer().resolve(Modules.FILE).createFiles({
          filename: "p.csv",
          mimeType: "text/csv",
          content: csv,
          access: "private",
        });
        return admin(
          route,
          {
            file_key: file.id,
            originalname: "p.csv",
            extension: "csv",
            size: csv.length,
            mime_type: "text/csv",
          },
          as,
        );
      };
      const confirm = (transactionId: string, route: Route = ROUTES[0], as = headers) =>
        admin(`${route}/${transactionId}/confirm`, {}, as);

      const shop = async () => {
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "product",
            fields: [
              "*",
              "sales_channels.id",
              "categories.id",
              "tags.id",
              "images.url",
              "variants.*",
              "variants.price_set.prices.amount",
              "variants.price_set.prices.currency_code",
            ],
          });
        return data as unknown as {
          handle: string;
          title: string;
          tags: { id: string }[];
          variants: {
            id: string;
            title: string;
            sku: string;
            price_set: { prices: unknown[] };
          }[];
        }[];
      };
      const wait = async (done: () => Promise<boolean>) => {
        for (let i = 0; i < 300; i++) {
          if (await done()) return;
          await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error("The import did not finish");
      };
      /** The import has ended, not only written: the next test empties the database. */
      const ended = (transactionId: string) =>
        wait(async () => {
          const runs = await getContainer()
            .resolve(Modules.WORKFLOW_ENGINE)
            .listWorkflowExecutions({ transaction_id: transactionId });
          return runs.every((r) => ["done", "failed", "reverted"].includes(r.state));
        });
      const find = async (handle: string) => (await shop()).find((p) => p.handle === handle);

      /** Refused with exactly these problems, and the shop is as before. */
      const refused = async (
        rows: Cells[] | string,
        problems: object,
        route: Route = ROUTES[0],
      ) => {
        const before = await shop();
        const res = await upload(rows, route);
        expect(res.status).toBe(400);
        expect(res.data).toEqual({
          type: "invalid_data",
          code: "product_import_refused",
          message: expect.stringMatching(/^Nothing was imported\. The file has /),
          problems,
          more: 0,
        });
        expect(await shop()).toEqual(before);
      };

      const lost = {
        BDT: { column: "Variant Price BDT", currency: "bdt", amount: 5000 },
        USD: { column: "Variant Price USD", currency: "usd", amount: 50 },
      };
      const cellsEmpty = (...prices: (keyof typeof lost)[]) =>
        ["A", "B"].map((size, i) => ({
          kind: "price",
          row: i + 2,
          product: "Dome / camera",
          sku: `CAM-${size}`,
          prices: prices.map((p) => lost[p]),
        }));
      const columnMissing = (price: keyof typeof lost) => ({
        kind: "price_column",
        column: lost[price].column,
        products: [
          { product: "Dome / camera", currency: lost[price].currency, amount: lost[price].amount },
        ],
        count: 1,
      });
      const without = (...columns: string[]) =>
        domeRows().map((r) =>
          Object.fromEntries(Object.entries(r).filter(([c]) => !columns.includes(c))),
        ) as Cells[];

      describe.each(ROUTES)("%s", (route) => {
        it("refuses a file that would take a price away", async () => {
          const both = ["Variant Price BDT", "Variant Price USD"];
          await refused(
            without(...both),
            expect.arrayContaining([columnMissing("BDT"), columnMissing("USD")]),
            route,
          );
          await refused(
            domeRows({ "Variant Price BDT": "", "Variant Price USD": "" }),
            cellsEmpty("BDT", "USD"),
            route,
          );
          await refused(without("Variant Price USD"), [columnMissing("USD")], route);
          await refused(domeRows({ "Variant Price USD": "" }), cellsEmpty("USD"), route);
          await refused(domeRows({ "Variant Price BDT": "" }), cellsEmpty("BDT"), route);
        });

        it("imports a file with every price, and one import at a time", async () => {
          const first = await upload(domeRows({ "Product Title": "Dome 2" }), route);
          const second = await upload([newRow("later")], route);
          expect([first.status, second.status]).toEqual([202, 202]);
          const locking = getContainer().resolve(Modules.LOCKING);
          await locking.acquire("product-csv-import", { ownerId: "another", expire: 60 });
          const busy = await confirm(first.data.transaction_id, route);
          expect([busy.status, busy.data.code]).toEqual([409, "product_import_running"]);
          await locking.release("product-csv-import", { ownerId: "another" });

          const prices = async () =>
            (await find("dome"))!.variants.map((v) => v.price_set.prices.length);
          expect((await confirm(first.data.transaction_id, route)).status).toBe(202);
          await wait(async () => (await find("dome"))?.title === "Dome 2");
          expect(await prices()).toEqual([2, 2]);

          // The lock went with the import: the next one starts.
          let next = 409;
          await wait(async () => {
            next = (await confirm(second.data.transaction_id, route)).status;
            return next !== 409;
          });
          expect(next).toBe(202);
          await ended(second.data.transaction_id);
          expect(await find("later")).toBeDefined();
        });

        it("checks again when the import starts, and can start once the shop is right", async () => {
          const { data } = await upload([newRow("late")], route);
          const other = await make({
            title: "In between",
            handle: "in-between",
            options: [{ title: "Size", values: ["One"] }],
            variants: [{ title: "One", sku: "NEW-late", options: { Size: "One" }, prices: [] }],
          });
          const res = await confirm(data.transaction_id, route);
          expect([res.status, res.data.problems]).toEqual([
            400,
            [{ kind: "used", column: "Variant Sku", value: "NEW-late", product: "In between" }],
          ]);
          expect(await find("late")).toBeUndefined();

          await api.delete(`/admin/products/${other.id}`, { headers });
          expect((await confirm(data.transaction_id, route)).status).toBe(202);
          await ended(data.transaction_id);
          expect(await find("late")).toBeDefined();
        });

        it("after a refusal the corrected file is imported straight away", async () => {
          // Refused at the upload.
          const wrong = domeRows({ "Product Title": "Dome 3", "Variant Price BDT": "" });
          expect((await upload(wrong, route)).status).toBe(400);
          // Refused at "Import": the title of the other product shows whose SKU it is.
          const { data } = await upload([newRow("soon")], route);
          await make({
            title: "In between",
            handle: "in-between",
            options: [{ title: "Size", values: ["One"] }],
            variants: [{ title: "One", sku: "NEW-soon", options: { Size: "One" }, prices: [] }],
          });
          expect((await confirm(data.transaction_id, route)).status).toBe(400);

          for (const [rows, done] of [
            [
              domeRows({ "Product Title": "Dome 3" }),
              async () => (await find("dome"))?.title === "Dome 3",
            ],
            [[newRow("soon", { "Variant Sku": "NEW-other" })], async () => !!(await find("soon"))],
          ] as const) {
            const again = await upload([...rows], route);
            expect([again.status, again.data.message]).toEqual([202, undefined]);
            // The second one may meet the end of the first.
            let status = 409;
            await wait(async () => {
              status = (await confirm(again.data.transaction_id, route)).status;
              return status !== 409;
            });
            expect(status).toBe(202);
            await ended(again.data.transaction_id);
            expect(await done()).toBe(true);
          }
        });

        it("only for staff who may edit products", async () => {
          const { data } = await upload([newRow("secret")], route);
          const warehouse = (await staffUser(getContainer(), "warehouse_stock")).headers;
          expect((await upload([newRow("secret")], route, warehouse)).status).toBe(403);
          expect((await confirm(data.transaction_id, route, warehouse)).status).toBe(403);
          expect(await find("secret")).toBeUndefined();
        });
      });

      describe.each(ROUTES)(
        "photos that somebody changes after the upload (issue 2489): %s",
        (route) => {
          const [A, B, C] = ["a", "b", "c"].map((n) => `https://cdn.example.test/${n}.png`) as [
            string,
            string,
            string,
          ];
          const products = () => getContainer().resolve(Modules.PRODUCT);
          const setPhotos = (...urls: string[]) =>
            products().updateProducts(dome.id, {
              images: urls.map((url) => ({ url })),
              thumbnail: A,
            });
          const photos = async () => {
            const p = await products().retrieveProduct(dome.id, { relations: ["images"] });
            return [
              p.title,
              ...p.images.sort((x, y) => (x.rank ?? 0) - (y.rank ?? 0)).map((i) => i.url),
            ];
          };
          const fileWith = (...urls: string[]) =>
            domeRows({
              "Product Title": "Dome 2",
              "Product Thumbnail": A,
              ...Object.fromEntries(urls.map((url, i) => [`Product Image ${i + 1} Url`, url])),
            });
          const notices = async () =>
            (
              await getContainer()
                .resolve(Modules.NOTIFICATION)
                .listNotifications({ channel: "feed" } as never)
            )
              .map((n) => String((n.data as { description?: string }).description))
              .filter((text) => /^The photos of \d+ product/.test(text));
          /** Uploads the file, runs `meanwhile`, and imports it. */
          const importAfter = async (rows: Cells[], meanwhile: () => Promise<unknown>) => {
            const { data } = await upload(rows, route);
            await meanwhile();
            expect((await confirm(data.transaction_id, route)).status).toBe(202);
            await ended(data.transaction_id);
          };

          beforeEach(() => setPhotos(A));

          it("the file has the photos of the upload: the new one stays", async () => {
            await importAfter(fileWith(A), () => setPhotos(A, C));
            expect(await photos()).toEqual(["Dome 2", A, C]);
            expect(await notices()).toEqual([]);
          });

          it("the file changes the photos, and nobody else did: imported, and the version moves", async () => {
            const before = (await products().retrieveProduct(dome.id)).updated_at;
            await importAfter(fileWith(A, B), async () => {});
            expect(await photos()).toEqual(["Dome 2", A, B]);
            const { updated_at } = await products().retrieveProduct(dome.id);
            expect(new Date(updated_at).getTime()).toBeGreaterThan(new Date(before).getTime());
            expect(await notices()).toEqual([]);
          });

          it("both changed them: the shop's stay, the rest is imported, and staff are told", async () => {
            await importAfter(fileWith(A, B), () => setPhotos(A, C));
            await noticed();
            expect(await photos()).toEqual(["Dome 2", A, C]);
            expect(await notices()).toEqual([
              expect.stringMatching(
                /^The photos of 1 product.* was imported\. Check.* if needed\.\n1টি পণ্যের .*\nProducts \/ পণ্য: Dome 2$/,
              ),
            ]);
          });

          it("three products get the same new library photo (issue 2489)", async () => {
            const shared =
              "https://cdn.example.test/media-11111111-2222-4333-8444-555555555555.png";
            await getContainer()
              .resolve<MediaModuleService>(MEDIA_MODULE)
              .createMediaItems({ url: shared, filename: "sizes.png", mime_type: "image/png" });
            const made = [];
            for (const n of [1, 2, 3]) {
              made.push(
                await make({
                  title: `Box ${n}`,
                  handle: `box-${n}`,
                  status: "published",
                  sales_channels: [{ id: website.id }],
                  options: [{ title: "Size", values: ["A"] }],
                  variants: [
                    {
                      title: "A",
                      sku: `BOX-${n}`,
                      manage_inventory: false,
                      options: { Size: "A" },
                      prices: [{ currency_code: "bdt", amount: 5000 }],
                    },
                  ],
                }),
              );
            }
            const { data } = await upload(
              made.map((p, i) => ({
                "Product Id": p.id,
                "Product Handle": `box-${i + 1}`,
                "Product Title": `Box ${i + 1}`,
                "Variant Id": p.variants[0]!.id,
                "Variant Title": "A",
                "Variant Sku": `BOX-${i + 1}`,
                "Variant Price BDT": 5000,
                "Product Image 1 Url": shared,
              })),
              route,
            );
            const from = Date.now();
            expect((await confirm(data.transaction_id, route)).status).toBe(202);
            await ended(data.transaction_id);
            const took = Date.now() - from;
            const found = await products().listProducts(
              { id: made.map((p) => p.id) },
              { relations: ["images"] },
            );
            expect(found.map((p) => p.images.map((i) => i.url))).toEqual([
              [shared],
              [shared],
              [shared],
            ]);
            expect(await notices()).toEqual([]);
            // A lock that is waited for costs 3 seconds.
            expect(took).toBeLessThan(3000);
          });

          /** Imports the file while somebody else holds `key`. */
          const importWhile = async (key: string, rows: Cells[]) => {
            const { data } = await upload(rows, route);
            await getContainer()
              .resolve(Modules.LOCKING)
              .execute(key, async () => {
                expect((await confirm(data.transaction_id, route)).status).toBe(202);
                await ended(data.transaction_id);
              });
          };
          /** The older route's run counts as ended a moment before the notice is written. */
          const noticed = () => wait(async () => (await notices()).length > 0);
          /** A file in the library, with the name that an upload gets. */
          const inLibrary = async (n: number) => {
            const name = `media-${n}1111111-2222-4333-8444-555555555555`;
            const url = `https://cdn.example.test/${name}.png`;
            const media = getContainer().resolve<MediaModuleService>(MEDIA_MODULE);
            const item = await media.createMediaItems({
              url,
              filename: "x.png",
              mime_type: "image/png",
            });
            return { name, url, remove: () => media.deleteMediaItems(item.id) };
          };

          it("a file is busy: only the products with it keep their photos", async () => {
            const { name, url } = await inLibrary(1);
            await importWhile(`media-file:${name}`, fileWith(A, url));
            await noticed();
            expect(await photos()).toEqual(["Dome 2", A]);
            expect(await notices()).toHaveLength(1);
          });

          it("a file is busy: only the new products with it are made without photos", async () => {
            const { name, url } = await inLibrary(1);
            await importWhile(`media-file:${name}`, [
              newRow("with", { "Product Image 1 Url": url, "Product Thumbnail": url }),
              newRow("without", { "Product Image 1 Url": C }),
            ]);
            await noticed();
            const made = await products().listProducts(
              { handle: ["with", "without"] },
              { relations: ["images"], order: { handle: "ASC" } },
            );
            expect(made.map((p) => [p.thumbnail, p.images.map((i) => i.url)])).toEqual([
              [null, []],
              [C, [C]],
            ]);
            expect(await notices()).toEqual([
              expect.stringMatching(
                /^The photos of 1 product.*imported\. If one of these products is new, it was made without photos\. Check.*\n.*হয়েছে। এর মধ্যে কোনো পণ্য নতুন হলে সেটি ছবি ছাড়া তৈরি হয়েছে। এই.*\nProducts \/ পণ্য: New with$/,
              ),
            ]);
          });

          it("a busy file that the product has already stops nothing", async () => {
            const { name, url } = await inLibrary(1);
            await setPhotos(A, url);
            await importWhile(`media-file:${name}`, fileWith(A, url, B));
            expect(await photos()).toEqual(["Dome 2", A, url, B]);
            expect(await notices()).toEqual([]);
          });

          it("a new product whose photo was deleted after the upload is made without photos", async () => {
            const [gone, kept] = [await inLibrary(1), await inLibrary(2)];
            await importAfter(
              [
                newRow("broken", {
                  "Product Thumbnail": gone.url,
                  "Product Image 1 Url": kept.url,
                  "Product Image 2 Url": gone.url,
                }),
                newRow("whole", { "Product Image 1 Url": kept.url }),
              ],
              gone.remove,
            );
            await noticed();
            const made = await products().listProducts(
              { handle: ["broken", "whole"] },
              { relations: ["images"], order: { handle: "ASC" } },
            );
            expect(made.map((p) => p.images.map((i) => i.url))).toEqual([[], [kept.url]]);
            expect(made[0]!.thumbnail).toBeNull();
            expect(await notices()).toEqual([
              expect.stringMatching(/^The photos of 1 product.*\n.*\nProducts \/ পণ্য: New broken$/),
            ]);
          });

          it("one product is busy: only its photos are left out", async () => {
            await importWhile(`product-photos:${dome.id}`, fileWith(A, B));
            await noticed();
            expect(await photos()).toEqual(["Dome 2", A]);
            expect(await notices()).toHaveLength(1);
          });

          it("a photo that staff add while the import writes is not lost", async () => {
            const { data } = await upload(fileWith(A, B), route);
            const [, added] = await beforePhotoWrite(
              getContainer(),
              async () => {
                expect((await confirm(data.transaction_id, route)).status).toBe(202);
                await ended(data.transaction_id);
              },
              (): Promise<{ status: number; data: { message?: string } }> =>
                admin(`/admin/products/${dome.id}`, { images: [{ url: A }, { url: C }] }),
            );
            expect([added.status, added.data.message]).toEqual([409, PHOTOS_BUSY_MESSAGE]);
            expect(await photos()).toEqual(["Dome 2", A, B]);
          });
        },
      );

      it("a variant without a price stays without one; bulk and sale prices do not count", async () => {
        const quote = await make({
          title: "Quote",
          handle: "quote",
          options: [{ title: "Size", values: ["One"] }],
          variants: [{ title: "One", sku: "Q", options: { Size: "One" }, prices: [] }],
        });
        const sale = await api.post(
          "/admin/price-lists",
          {
            title: "Sale",
            description: "Sale",
            status: "active",
            prices: [{ variant_id: quote.variants[0]!.id, currency_code: "bdt", amount: 1 }],
          },
          { headers: (await staffUser(getContainer(), "owner")).headers, ...ok },
        );
        expect(sale.status).toBe(200);
        const res = await upload([
          {
            "Product Id": quote.id,
            "Product Title": "Quote 2",
            "Variant Id": quote.variants[0]!.id,
            "Variant Title": "One",
          },
        ]);
        expect([res.status, res.data.message]).toEqual([202, undefined]);
      });

      it("refuses variants that are missing, and new and existing products together", async () => {
        const gone = {
          kind: "variants",
          variants: [{ product: "Dome / camera", sku: "CAM-B" }],
          more: 0,
        };
        await refused(domeRows().slice(0, 1), [gone]);
        // Without its id a variant is a new one, and the old one would go.
        const [a, b] = domeRows();
        await refused(
          [a!, { ...b!, "Variant Id": "" }],
          [
            gone,
            {
              kind: "option",
              product: "Dome / camera",
              option: "Size",
              free: 1,
              columnsCanGo: false,
            },
          ],
        );
        await refused(
          [...domeRows(), newRow("extra")].map((r) => ({
            ...r,
            "Product Sales Channel 1": website.id,
          })),
          [{ kind: "mixed" }],
        );
      });

      it("refuses the address of a page of the shop or of a category, but not one it has", async () => {
        const product = getContainer().resolve(Modules.PRODUCT);
        await product.createProductCategories({ name: "Cameras", handle: "cameras" } as never);
        const problem = (row: number, value: string, by: string) =>
          ({ kind: "address", row, value, product: `New ${value}`, by }) as never;
        await refused(
          [newRow("fine"), newRow("cart"), newRow("cameras")],
          [problem(3, "cart", "page"), problem(4, "cameras", "category")],
        );
        const moved = { kind: "address", value: "search", product: "Dome / camera", by: "page" };
        await refused(domeRows({ "Product Handle": "search" }), [{ row: 2, ...moved } as never]);

        // From before the rule: its other fields can still be changed.
        await product.updateProducts(dome.id, { handle: "search" });
        const res = await upload(domeRows({ "Product Handle": "search" }));
        expect([res.status, res.data.message]).toEqual([202, undefined]);
      });

      it("refuses what is used already or twice in the file", async () => {
        await refused(
          [newRow("dome", { "Variant Sku": "CAM-A" })],
          [
            { kind: "used", column: "Product Handle", value: "dome", product: "Dome / camera" },
            { kind: "used", column: "Variant Sku", value: "CAM-A", product: "Dome / camera" },
          ],
        );
        await refused(
          [
            newRow("one", { "Variant Barcode": "88" }),
            newRow("one", { "Product Title": "Not the same", "Variant Option 1 Value": "Two" }),
            newRow("two", { "Variant Barcode": "88" }),
          ],
          [
            { kind: "twice", column: "Product Handle", value: "one" },
            { kind: "twice", column: "Variant Sku", value: "NEW-one" },
            { kind: "twice", column: "Variant Barcode", value: "88" },
          ],
        );
      });

      it("refuses a wrong sales channel and a product that would leave the website", async () => {
        const other = await getContainer()
          .resolve(Modules.SALES_CHANNEL)
          .createSalesChannels({ name: "Showroom" });
        const title = "Dome / camera";
        await refused(
          [newRow("one", { "Product Sales Channel 1": "sc_wrong" })],
          [{ kind: "channel", id: "sc_wrong", product: "New one", website }],
        );
        await refused(domeRows({ "Product Sales Channel 1": "sc_wrong" }), [
          { kind: "channel", id: "sc_wrong", product: title, website },
        ]);
        for (const channel of ["", other.id]) {
          await refused(domeRows({ "Product Sales Channel 1": channel }), [
            { kind: "website", product: title, website },
          ]);
        }
        // Only in another channel: an empty column would take that one.
        await admin(`/admin/products/${dome.id}`, { sales_channels: [{ id: other.id }] });
        await refused(domeRows({ "Product Sales Channel 1": "" }), [
          { kind: "emptied", list: "sales channels", product: title },
        ]);
      });

      it("refuses columns that would empty a list; fewer values are allowed", async () => {
        const products = getContainer().resolve(Modules.PRODUCT);
        const [cams, more] = await products.createProductCategories([
          { name: "Cameras" },
          { name: "More" },
        ]);
        const [tag] = await products.createProductTags([{ value: "new" }]);
        await admin(`/admin/products/${dome.id}`, {
          categories: [{ id: cams!.id }, { id: more!.id }],
          tags: [{ id: tag!.id }],
          images: [{ url: "https://img.test/a.png" }],
        });
        const empty = (list: string) => ({ kind: "emptied", list, product: "Dome / camera" });
        await refused(
          domeRows({ "Product Category 1": "", "Product Tag 1": "", "Product Image 1": "" }),
          [empty("categories"), empty("tags"), empty("images")],
        );
        expect((await upload(domeRows({ "Product Category 1": cams!.id }))).status).toBe(202);
      });

      it("refuses the template's example row and a shipping profile checkout cannot use", async () => {
        await refused(
          [newRow("sample", { "Variant Price BDT": "EXAMPLE" }), newRow("real")],
          [{ kind: "example", row: 2 }],
        );
        const heavy = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .createShippingProfiles({ name: "Heavy", type: "heavy" });
        await refused(
          [newRow("one", { "Shipping Profile Id": heavy.id })],
          [{ kind: "profile", product: "New one", profile: "Heavy" }],
        );
      });

      it("our template: refused with its example row, imported when filled in (issue 1994)", async () => {
        const { csv } = (await api.get("/admin/products/import-template", { headers })).data;
        for (const route of ROUTES) await refused(csv, [{ kind: "example", row: 2 }], route);

        const [columns, example] = csv.split("\r\n");
        const mine = example
          .replace("sample-camera", "ptz")
          .replace("Sample camera 4MP", "PTZ ক্যামেরা")
          .replace("SAMPLE-1", "PTZ-1")
          .replace(/[^,]*$/, "5500");
        const res = await upload(`${columns}\r\n${mine}\r\n`);
        expect([res.status, res.data.summary]).toEqual([202, { toCreate: 1, toUpdate: 0 }]);
        expect((await confirm(res.data.transaction_id)).status).toBe(202);
        await ended(res.data.transaction_id);
        expect(await find("ptz")).toMatchObject({
          title: "PTZ ক্যামেরা",
          description: "Example: describe the product here. / উদাহরণ: পণ্যের বর্ণনা এখানে লিখুন।",
          status: "draft",
          sales_channels: [{ id: website.id }],
          variants: [
            {
              sku: "PTZ-1",
              manage_inventory: true,
              allow_backorder: false,
              price_set: { prices: [{ amount: 5500, currency_code: "bdt" }] },
            },
          ],
        });
      });

      it("Medusa's export comes back in: only the changed title changes, also during a sale", async () => {
        const owner = (await staffUser(getContainer(), "owner")).headers;
        const products = getContainer().resolve(Modules.PRODUCT);
        const [category] = await products.createProductCategories([{ name: "Cameras" }]);
        const [tag] = await products.createProductTags([{ value: "new" }]);
        const [type] = await products.createProductTypes([{ value: "Camera" }]);
        const [collection] = await products.createProductCollections([{ title: "Outdoor" }]);
        const full = await make({
          title: "Full",
          handle: "full",
          status: "published",
          description: 'Two "quotes", a comma',
          collection_id: collection!.id,
          type_id: type!.id,
          sales_channels: [{ id: website.id }],
          categories: [{ id: category!.id }],
          tags: [{ id: tag!.id }],
          images: [{ url: "https://img.test/a.png" }, { url: "https://img.test/b.png" }],
          options: [
            { title: "Size", values: ["S", "L", "Not used"] },
            { title: "Colour", values: ["Red"] },
          ],
          variants: ["S", "L"].map((size) => ({
            title: size,
            sku: `FULL-${size}`,
            manage_inventory: false,
            options: { Size: size, Colour: "Red" },
            prices: [
              { currency_code: "bdt", amount: 7000 },
              { currency_code: "usd", amount: 70 },
            ],
          })),
        });
        const variant = full.variants[0]!;
        const state = async () => {
          const { data } = await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({
              entity: "product",
              fields: [
                "*",
                "collection.id",
                "type.id",
                "categories.id",
                "tags.id",
                "sales_channels.id",
                "shipping_profile.id",
                "images.id",
                "images.url",
                "options.id",
                "options.title",
                "options.values.id",
                "options.values.value",
                "variants.id",
                "variants.title",
                "variants.sku",
                "variants.options.id",
                "variants.images.url",
                "variants.price_set.prices.amount",
                "variants.price_set.prices.currency_code",
              ],
              filters: { id: full.id },
            });
          // Order, times and the ids of the price rows do not matter: Medusa writes prices new.
          const sorted = (v: unknown): unknown => {
            if (Array.isArray(v)) {
              return v.map(sorted).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
            }
            if (!v || typeof v !== "object" || v instanceof Date) return v;
            return Object.fromEntries(
              Object.entries(v)
                .filter(([k]) => k !== "updated_at" && !(k === "id" && "amount" in v))
                .map(([k, x]) => [k, sorted(x)]),
            );
          };
          return sorted(data[0]) as Record<string, unknown>;
        };
        const image = full.images.find((i) => i.url.endsWith("a.png"))!;
        const assigned = await admin(
          `/admin/products/${full.id}/variants/${variant.id}/images/batch`,
          { add: [image.id] },
        );
        expect(assigned.status).toBe(200);
        const sale = await admin(
          "/admin/price-lists",
          {
            title: "Sale",
            description: "Sale",
            type: "sale",
            status: "active",
            prices: [{ variant_id: variant.id, currency_code: "bdt", amount: 4000 }],
          },
          owner,
        );
        expect(sale.status).toBe(200);
        const before = await state();

        expect((await admin("/admin/products/export", {})).status).toBe(202);
        let url = "";
        await wait(async () => {
          const { data } = await api.get("/admin/notifications?fields=data", { headers, ...ok });
          const done = (data.notifications as { data?: { file?: { url: string } } }[]).find(
            (n) => n.data?.file,
          );
          url = done?.data?.file?.url ?? "";
          return !!url;
        });
        const exported = (
          await getContainer().resolve(Modules.FILE).getAsBuffer(url.split("/").pop()!)
        ).toString("utf8");
        expect(exported).toContain("7000");
        expect(exported).not.toContain("4000");

        const { status, data } = await upload(exported.replaceAll(",Full,", ",Full 2,"));
        expect([status, data.message]).toEqual([202, undefined]);
        expect((await confirm(data.transaction_id)).status).toBe(202);
        await ended(data.transaction_id);
        expect(await state()).toEqual({ ...before, title: "Full 2" });
      });

      it("tags by name or id, and options without their ids", async () => {
        const products = getContainer().resolve(Modules.PRODUCT);
        const [sun, rain] = await products.createProductTags([{ value: "sun" }, { value: "rain" }]);
        const optionRows = (name: string, extra: Cells = {}) =>
          domeRows({ "Variant Option 1 Name": name, ...extra }).map((r) => ({
            ...r,
            "Variant Option 1 Value": r["Variant Title"]!,
          }));
        await refused(domeRows({ "Product Tag 1": "snow" }), [
          { kind: "tag", row: 2, product: "Dome / camera", tag: "snow" },
        ]);
        await refused(optionRows("Length"), [
          { kind: "option", product: "Dome / camera", option: "Size", free: 2, columnsCanGo: true },
        ]);

        const { data } = await upload(
          optionRows("Size", { "Product Tag 1": "sun", "Product Tag 2": rain!.id }),
        );
        expect((await confirm(data.transaction_id)).status).toBe(202);
        await ended(data.transaction_id);
        expect((await find("dome"))!.tags.length).toBe(2);
        expect((await find("dome"))!.tags.map((t) => t.id).sort()).toEqual(
          [sun!.id, rain!.id].sort(),
        );
        const [product] = await products.listProducts(
          { id: dome.id },
          { relations: ["variants.options"] },
        );
        expect(
          product!.variants.map((v) => v.options.map((o) => (o as { value: string }).value)).sort(),
        ).toEqual([["A"], ["B"]]);
      });

      it("an option or tag name must be exact, and ids must exist", async () => {
        const products = getContainer().resolve(Modules.PRODUCT);
        await products.createProductTags([{ value: "Sun" }]);
        const product = "Dome / camera";
        const [a, b] = domeRows({ "Variant Option 1 Name": "size", "Product Tag 1": "sun" });
        await refused(
          [
            { ...a!, "Variant Option 1 Value": "A" },
            { ...b!, "Variant Option 1 Value": "B" },
          ],
          [
            { kind: "tag", row: 2, product, tag: "sun" },
            { kind: "option", product, option: "Size", free: 2, columnsCanGo: true },
          ],
        );
        const unknown = (what: string, id: string, canBeEmpty = true) => ({
          kind: "unknown",
          what,
          id,
          row: 2,
          product,
          canBeEmpty,
        });
        const ids = {
          "Product Category 1": "pcat_x",
          "Product Collection Id": "pcol_x",
          "Product Type Id": "ptyp_x",
        };
        const others = [unknown("collection", "pcol_x"), unknown("type", "ptyp_x")];
        await refused(domeRows(ids), [unknown("category", "pcat_x"), ...others]);
        const [category] = await products.createProductCategories([{ name: "Cameras" }]);
        await admin(`/admin/products/${dome.id}`, { categories: [{ id: category!.id }] });
        await refused(domeRows(ids), [unknown("category", "pcat_x", false), ...others]);
        await refused(domeRows({ "Product Id": "prod_x" }), [unknown("product", "prod_x", false)]);
      });

      it("a photo address that a product has twice keeps both photos", async () => {
        const products = getContainer().resolve(Modules.PRODUCT);
        const url = "https://img.test/same.png";
        await admin(`/admin/products/${dome.id}`, { images: [{ url }, { url }] });
        const ids = async () => {
          const [p] = await products.listProducts({ id: dome.id }, { relations: ["images"] });
          return p!.images.map((i) => i.id).sort();
        };
        const before = await ids();
        expect(before).toHaveLength(2);
        const { data } = await upload(
          domeRows({ "Product Title": "Dome 4", "Product Image 1": url }),
        );
        expect((await confirm(data.transaction_id)).status).toBe(202);
        await ended(data.transaction_id);
        expect((await find("dome"))?.title).toBe("Dome 4");
        expect(await ids()).toEqual(before);
      });

      it("a new variant for a product in the shop needs the option columns", async () => {
        const rows = [
          ...domeRows(),
          { ...domeRows()[0]!, "Variant Id": "", "Variant Title": "C", "Variant Sku": "CAM-C" },
        ];
        const withOptions = rows.map((r) => ({
          ...r,
          "Variant Option 1 Name": "Size",
          "Variant Option 1 Value": r["Variant Title"]!,
        }));
        await refused(withOptions, [
          {
            kind: "value",
            product: "Dome / camera",
            option: "Size",
            value: "C",
            known: expect.arrayContaining(["A", "B"]),
            more: 0,
          },
        ]);
        const products = getContainer().resolve(Modules.PRODUCT);
        const [size] = await products.listProductOptions({ title: "Size" });
        // As the "Options" box on the product page does it.
        const added = await admin(`/admin/products/${dome.id}/options/batch`, {
          update: [{ product_option_id: size!.id, add: [{ value: "C" }] }],
        });
        expect([added.status, added.data.message]).toEqual([200, undefined]);
        const { status, data } = await upload(withOptions);
        expect([status, data.message]).toEqual([202, undefined]);
        expect((await confirm(data.transaction_id)).status).toBe(202);
        await ended(data.transaction_id);
        expect((await find("dome"))?.variants.length).toBe(3);
        // Without the option columns.
        const three = (await find("dome"))!.variants.map((v) => ({
          ...domeRows()[0]!,
          "Variant Id": v.id,
          "Variant Title": v.title,
          "Variant Sku": v.sku,
        }));
        const bare = [
          ...three,
          { ...three[0]!, "Variant Id": "", "Variant Title": "D", "Variant Sku": "CAM-D" },
        ];
        const problem = { kind: "option", product: "Dome / camera", option: "Size" };
        await refused(bare, [{ ...problem, free: 1, columnsCanGo: false }]);
        // Only the new row has none.
        const some = bare.map((r) => ({
          ...r,
          "Variant Option 1 Name": r["Variant Id"] ? "Size" : "",
          "Variant Option 1 Value": r["Variant Id"] ? r["Variant Title"] : "",
        }));
        await refused(some, [{ ...problem, free: 2, columnsCanGo: false }]);
      });

      it("counting switched on again in the file: a variant gets its own stock item back (issue 2427)", async () => {
        const items = async () => {
          const { data } = await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({
              entity: "variant",
              fields: ["sku", "manage_inventory", "inventory_items.inventory_item_id"],
              filters: { id: dome.variants.map((v) => v.id) },
            });
          return Object.fromEntries(
            (
              data as {
                sku: string;
                manage_inventory: boolean;
                inventory_items?: { inventory_item_id: string }[];
              }[]
            ).map((v) => [
              v.sku,
              [v.manage_inventory, (v.inventory_items ?? []).map((i) => i.inventory_item_id)],
            ]),
          );
        };
        const [a] = dome.variants;
        const count = (manage_inventory: boolean) =>
          admin(`/admin/products/${dome.id}/variants/${a!.id}`, { manage_inventory });
        expect((await count(true)).status).toBe(200);
        const own = ((await items())["CAM-A"] as [boolean, string[]])[1];
        expect(own).toHaveLength(1);
        for (const route of ROUTES) {
          expect((await count(false)).status).toBe(200);
          expect(await items()).toEqual({ "CAM-A": [false, []], "CAM-B": [false, []] });
          // A counted before, B never: A gets its item back, B a new one.
          const { status, data } = await upload(
            domeRows({ "Variant Manage Inventory": "TRUE" }),
            route,
          );
          expect([route, status, data.message]).toEqual([route, 202, undefined]);
          expect((await confirm(data.transaction_id, route)).status).toBe(202);
          await ended(data.transaction_id);
          const after = await items();
          expect([route, after["CAM-A"]]).toEqual([route, [true, own]]);
          expect(after["CAM-B"]).toEqual([true, [expect.any(String)]]);
          // B back off, for the next route.
          expect(
            (
              await admin(`/admin/products/${dome.id}/variants/${dome.variants[1]!.id}`, {
                manage_inventory: false,
              })
            ).status,
          ).toBe(200);
        }
      });

      it("a new product without a price is saved; the shop has no price for it", async () => {
        const seeded = await seedStore(getContainer(), client!);
        const { data } = await upload([newRow("ask", { "Variant Price BDT": "" })]);
        expect((await confirm(data.transaction_id)).status).toBe(202);
        await ended(data.transaction_id);
        const shopHeaders = {
          headers: { "x-publishable-api-key": seeded.publishableKey },
          ...ok,
        };
        type Listed = { variants: { id: string; calculated_price?: unknown }[] };
        let listed: Listed | undefined;
        await wait(async () => {
          const res = await api.get(
            `/store/products?handle=ask&region_id=${seeded.regionId}&fields=id,variants.id,*variants.calculated_price`,
            shopHeaders,
          );
          listed = (res.data.products as Listed[] | undefined)?.[0];
          return !!listed;
        });
        const price = listed!.variants[0]!.calculated_price as
          { calculated_amount: number | null } | null | undefined;
        expect(price?.calculated_amount ?? null).toBeNull();
        const cart = (await api.post("/store/carts", { region_id: seeded.regionId }, shopHeaders))
          .data.cart as { id: string };
        const added = await api.post(
          `/store/carts/${cart.id}/line-items`,
          { variant_id: listed!.variants[0]!.id, quantity: 1 },
          shopHeaders,
        );
        expect(added.status).toBe(400);
      });

      it("refuses a price that is not a number, with the other problems", async () => {
        const [a, b] = domeRows();
        const no = (row: number, value: string) => ({
          kind: "number",
          row,
          product: "Dome / camera",
          sku: row === 2 ? "CAM-A" : "CAM-B",
          column: "Variant Price BDT",
          value,
        });
        await refused(
          [
            { ...a!, "Variant Price BDT": "5,000" },
            { ...b!, "Variant Price BDT": "Tk 5000", "Variant Price USD": "" },
          ],
          [no(2, "5,000"), no(3, "Tk 5000"), cellsEmpty("USD")[1]],
        );
      });

      describe.each(ROUTES)("cells of a spreadsheet, on %s", (route) => {
        it("takes only prices above 0 with at most two decimals", async () => {
          const wrong = ["5.000", "-5", "0", "1e3", "0x10", "0.00", "5000.555", "৫০০০"];
          const rows = wrong.map((price, i) => newRow(`p${i}`, { "Variant Price BDT": price }));
          await refused(
            rows,
            wrong.map((value, i) => ({
              kind: "number",
              row: i + 2,
              product: `New p${i}`,
              sku: `NEW-p${i}`,
              column: "Variant Price BDT",
              value,
            })),
            route,
          );
          const good = ["5000.5", "5000.50", "7"].map((price, i) =>
            newRow(`p${i}`, { "Variant Price BDT": price }),
          );
          expect((await upload(good, route)).status).toBe(202);
        });

        it("refuses a shortened number and a text with lost letters", async () => {
          const rows = [
            newRow("a", { "Variant Barcode": "8.80E+12" }),
            newRow("b1", { "Variant Barcode": "8.80E+12", "Variant Sku": "1.2e+15" }),
            newRow("9E+11", { "Variant Sku": "NEW-c", "Product Title": "C" }),
            // The rows of a product repeat its title: one problem.
            ...["One", "Two"].map((title) =>
              newRow("d", {
                "Product Title": "???????? 1",
                "Product Description": `${"x".repeat(100)}\uFFFD\uFFFD`,
                "Variant Title": title,
                "Variant Option 1 Value": title,
                "Variant Sku": `NEW-d-${title}`,
              }),
            ),
            newRow("e", { "Product Title": "???????? 1" }),
            newRow("f", { "Product Description": "\u00E0\u00A6\u2022\u00E0\u00A7\u20AC" }),
          ];
          const damaged = (row: number, column: string, what: string, value: string) =>
            expect.objectContaining({ kind: "damaged", row, column, what, value });
          await refused(
            rows,
            [
              damaged(2, "Variant Barcode", "number", "8.80E+12"),
              damaged(3, "Variant Sku", "number", "1.2e+15"),
              damaged(3, "Variant Barcode", "number", "8.80E+12"),
              damaged(4, "Product Handle", "number", "9E+11"),
              damaged(5, "Product Title", "text", "???????? 1"),
              damaged(5, "Product Description", "text", `${"x".repeat(20)}\uFFFD\uFFFD`),
              damaged(7, "Product Title", "text", "???????? 1"),
              damaged(8, "Product Description", "text", "\u00E0\u00A6\u2022\u00E0\u00A7\u20AC"),
            ],
            route,
          );
        });

        it("keeps cells of only digits, and what looks like a number, as they are", async () => {
          const rows = ["12", "007"].map((value) =>
            newRow("lens", {
              "Product Title": '2.80 "mm", new',
              "Product Description": "One; two\nthree",
              "Variant Title": value,
              "Variant Option 1 Value": value,
              "Variant Sku": `${value}0`,
              "Variant Barcode": `8801000000${value}`,
            }),
          );
          const { status, data } = await upload(rows, route);
          expect([status, data.message]).toEqual([202, undefined]);
          expect((await confirm(data.transaction_id, route)).status).toBe(202);
          await ended(data.transaction_id);
          const lens = (await find("lens"))!;
          expect(lens.title).toBe('2.80 "mm", new');
          expect(lens.variants.map((v) => [v.title, v.sku]).sort()).toEqual([
            ["007", "0070"],
            ["12", "120"],
          ]);
        });

        it("refuses a column that is there twice, and two prices in one currency", async () => {
          const rows = domeRows();
          const withLast = (column: string) =>
            [
              [...Object.keys(rows[0]!), column].join(","),
              ...rows.map((r) => [...Object.values(r), "4000"].join(",")),
            ].join("\n");
          const same = { kind: "columns", columns: ["Variant Price BDT"] };
          await refused(withLast("Variant Price BDT"), [same], route);
          // Medusa reads the last word as the currency.
          await refused(
            withLast("Variant Price old BDT"),
            [
              {
                ...same,
                columns: ["Variant Price BDT", "Variant Price old BDT"],
                wrong: ["Variant Price old BDT"],
                currency: "bdt",
              },
            ],
            route,
          );

          // The price of a region would replace the normal one: only when the shop has it already.
          const container = getContainer();
          const [region] = await container.resolve(Modules.REGION).listRegions({}, { take: 1 });
          const column = `Variant Price ${region!.name} [BDT]`;
          const both = {
            ...same,
            columns: ["Variant Price BDT", column],
            wrong: [column],
            currency: "bdt",
          };
          await refused(domeRows({ [column]: 4000 }), [both], route);
          expect((await upload(domeRows({ [column]: "" }), route)).status).toBe(202);
          const owner = (await staffUser(container, "owner")).headers;
          const saved = await admin(
            `/admin/products/${dome.id}/variants/${dome.variants[0]!.id}`,
            {
              prices: [
                { currency_code: "bdt", amount: 5000 },
                { currency_code: "usd", amount: 50 },
                { currency_code: "bdt", amount: 4000, rules: { region_id: region!.id } },
              ],
            },
            owner,
          );
          expect([saved.status, saved.data.message]).toEqual([200, undefined]);
          const [a, b] = domeRows();
          expect((await upload([{ ...a!, [column]: 4000 }, b!], route)).status).toBe(202);
          // The other variant of the file does not have that price.
          const more = {
            kind: "region_price",
            row: 3,
            product: "Dome / camera",
            sku: "CAM-B",
            column,
            currency: "bdt",
          };
          await refused(domeRows({ [column]: 4000 }), [more], route);
        });

        it("refuses a product with a price the file cannot hold, and it stays (issue 2444)", async () => {
          const container = getContainer();
          const [region] = await container.resolve(Modules.REGION).listRegions({}, { take: 1 });
          const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "product_variant",
            fields: ["price_set.id"],
            filters: { id: dome.variants[0]!.id },
          });
          const group = { "customer.groups.id": "cusgroup_dealers" };
          const pricing = container.resolve(Modules.PRICING);
          await pricing.addPrices({
            priceSetId: (data[0] as unknown as { price_set: { id: string } }).price_set.id,
            prices: [
              { currency_code: "bdt", amount: 4200, rules: group },
              { currency_code: "bdt", amount: 4100, rules: { ...group, region_id: region!.id } },
              { currency_code: "bdt", amount: 4000, min_quantity: 10 },
            ],
          });
          const special = {
            kind: "special_price",
            row: 2,
            product: "Dome / camera",
            sku: "CAM-A",
            prices: [4000, 4100, 4200].map((amount) => ({ currency: "bdt", amount })),
          };
          await refused(domeRows(), [special], route);
          // The group's price in the region is no "Price Bangladesh" either.
          const column = `Variant Price ${region!.name} [BDT]`;
          const res = await upload(domeRows({ [column]: 4100 }), route);
          expect([res.status, res.data.problems.map((p: ImportProblem) => p.kind)]).toEqual([
            400,
            ["columns", "special_price"],
          ]);
          // Without price columns Medusa leaves every price as it is, so this one is not lost.
          const bare = await upload(without("Variant Price BDT", "Variant Price USD"), route);
          expect(bare.data.problems.map((p: ImportProblem) => p.kind)).toEqual([
            "price_column",
            "price_column",
          ]);
        });

        it("refuses a group's price that came after the upload, when the import starts (issue 2444)", async () => {
          const { data } = await upload(domeRows({ "Product Title": "Dome 2" }), route);
          const { data: sets } = await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({
              entity: "product_variant",
              fields: ["price_set.id"],
              filters: { id: dome.variants[0]!.id },
            });
          await getContainer()
            .resolve(Modules.PRICING)
            .addPrices({
              priceSetId: (sets[0] as unknown as { price_set: { id: string } }).price_set.id,
              prices: [
                {
                  currency_code: "bdt",
                  amount: 4200,
                  rules: { "customer.groups.id": "cusgroup_dealers" },
                },
              ],
            });
          const before = await shop();
          const res = await confirm(data.transaction_id, route);
          expect([res.status, res.data.code, res.data.problems]).toEqual([
            400,
            "product_import_refused",
            [
              {
                kind: "special_price",
                product: "Dome / camera",
                sku: "CAM-A",
                prices: [{ currency: "bdt", amount: 4200 }],
              },
            ],
          ]);
          expect(await shop()).toEqual(before);
        });

        it("takes the export of a product sold by the metre, and its details stay", async () => {
          const container = getContainer();
          const metadata = { sold_by: "metre", metre_min: 5, metre_step: 1 };
          await container
            .resolve(Modules.PRODUCT)
            .updateProductVariants(dome.variants[0]!.id, { metadata });
          const rows = domeRows({
            "Variant Metadata.sold_by": "piece",
            "Variant Metadata.metre_min": 9,
            " variant metadata.metre_step": "",
          });
          const res = await upload(rows, route);
          expect([res.status, res.data.message]).toEqual([202, undefined]);
          expect((await confirm(res.data.transaction_id, route)).status).toBe(202);
          await ended(res.data.transaction_id);
          const [variant] = await container
            .resolve(Modules.PRODUCT)
            .listProductVariants({ id: dome.variants[0]!.id });
          expect(variant!.metadata).toEqual(metadata);
        });

        it("takes only TRUE or FALSE where Medusa does", async () => {
          const rows = ["yes", "1", "TRUE", "false", ""].map((value, i) =>
            newRow(`p${i}`, { "Variant Manage Inventory": value }),
          );
          const wrong = (row: number, value: string) => ({
            kind: "true_false",
            row,
            product: `New p${row - 2}`,
            sku: `NEW-p${row - 2}`,
            column: "Variant Manage Inventory",
            value,
          });
          await refused(rows, [wrong(2, "yes"), wrong(3, "1")], route);
          expect((await upload(rows.slice(2), route)).status).toBe(202);
        });

        it("refuses a Variant Id that the product does not have, or that is there twice", async () => {
          const other = await make({
            title: "Bullet",
            handle: "bullet",
            options: [{ title: "Size", values: ["A"] }],
            variants: [{ title: "A", options: { Size: "A" }, prices: [] }],
          });
          const [a, b] = domeRows();
          const option = (size: string) => ({
            "Variant Option 1 Name": "Size",
            "Variant Option 1 Value": size,
          });
          for (const id of ["variant_x", other.variants[0]!.id]) {
            await refused(
              [
                { ...a!, ...option("A") },
                { ...b!, ...option("B") },
                { ...b!, ...option("B"), "Variant Id": id, "Variant Sku": "" },
              ],
              [
                {
                  kind: "unknown",
                  what: "variant",
                  id,
                  row: 4,
                  product: "Dome / camera",
                  canBeEmpty: true,
                },
              ],
              route,
            );
          }
          await refused(
            [a!, b!, { ...b!, "Variant Sku": "" }],
            [{ kind: "twice", column: "Variant Id", value: b!["Variant Id"], rows: [3, 4] }],
            route,
          );
        });
      });

      it("refuses a product of the shop whose Product Id was emptied", async () => {
        const used = (column: string, value: string) => ({
          kind: "used",
          column,
          value,
          product: "Dome / camera",
        });
        const skus = [used("Variant Sku", "CAM-A"), used("Variant Sku", "CAM-B")];
        const res = [used("Product Handle", "dome"), ...skus];
        await refused(domeRows({ "Product Id": "" }), expect.arrayContaining(res));
        await refused(
          domeRows({ "Product Id": "", "Variant Id": "", "Product Handle": "other" }),
          expect.arrayContaining(skus),
        );
        // Only one of its rows lost it.
        const [a, b] = domeRows();
        await refused(
          [a!, { ...b!, "Product Id": "" }],
          expect.arrayContaining([
            { kind: "mixed" },
            { kind: "twice", column: "Product Handle", value: "dome" },
            skus[1],
          ]),
        );
      });

      it("Medusa's own messages name the row of the spreadsheet", async () => {
        const res = await upload([
          newRow("one"),
          newRow("two", { "Variant Weight": "heavy" }),
          newRow("three"),
        ]);
        expect([res.status, res.data.message]).toEqual([400, expect.stringMatching(/^Row 3: /)]);
      });

      it("takes 1,000 rows and not 1,001", async () => {
        const rows = (n: number) => Array.from({ length: n }, (_, i) => newRow(`p${i}`));
        await refused(rows(1001), [{ kind: "rows", count: 1001 }]);
        const started = Date.now();
        const { status, data } = await upload(rows(1000));
        const uploaded = Date.now();
        expect([status, data.summary]).toEqual([202, { toCreate: 1000, toUpdate: 0 }]);
        expect((await confirm(data.transaction_id)).status).toBe(202);
        process.stdout.write(
          `\n1,000 rows: upload ${uploaded - started} ms, "Import" ${Date.now() - uploaded} ms\n`,
        );
        await ended(data.transaction_id);
        const [, count] = await getContainer()
          .resolve(Modules.PRODUCT)
          .listAndCountProducts({}, { take: 1 });
        expect(count).toBe(1001);
        process.stdout.write(`the import itself: ${Date.now() - uploaded} ms\n`);
      });

      it("lists the first 100 problems and counts the rest", async () => {
        const rows = Array.from({ length: 103 }, (_, i) =>
          newRow(`p${i}`, { "Product Sales Channel 1": "sc_wrong" }),
        );
        const res = await upload(rows);
        const { problems, more } = res.data as { problems: ImportProblem[]; more: number };
        expect([res.status, problems.length, more]).toEqual([400, 100, 3]);
        expect(res.data.message).toContain("The file has 103 problems.");
      });
    });
  },
});
