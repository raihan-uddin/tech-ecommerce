import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// A save uses one database connection. Here the pool has one left.
const LIMIT = 5000;
const ok = { validateStatus: () => true };
const [client] = loadAllClients();

type Answer = { status: number; data: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Pool = { max: number; acquireTimeoutMillis: number };
type Knex = {
  client: {
    pool: Pool;
    acquireConnection(): Promise<object>;
    releaseConnection(connection: object): Promise<void>;
  };
};
type OwnTransaction = {
  baseRepository_: {
    transaction(work: (transactionManager: unknown) => Promise<void>): Promise<void>;
  };
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("with one database connection left", () => {
      let container: MedusaContainer;
      let headers: Record<string, string>;
      let variants: string[];

      const post = (path: string, body: object): Promise<Answer> =>
        api.post(`/admin/${path}`, body, { headers, ...ok });

      /** Runs `save` while all connections of the pool but one are in use. */
      async function onOneConnection<T>(save: () => Promise<T>): Promise<T> {
        const { client: db } = container.resolve(
          ContainerRegistrationKeys.PG_CONNECTION,
        ) as unknown as Knex;
        const usual = db.pool.acquireTimeoutMillis;
        const taken: object[] = [];
        try {
          while (taken.length < db.pool.max - 1) taken.push(await db.acquireConnection());
          db.pool.acquireTimeoutMillis = LIMIT;
          return await save();
        } finally {
          db.pool.acquireTimeoutMillis = usual;
          for (const connection of taken) await db.releaseConnection(connection);
        }
      }

      const pricing = () => container.resolve(Modules.PRICING);
      const amounts = async (id: string) =>
        (await pricing().listPrices({ price_list_id: [id] }))
          .map((p) => Number(p.amount))
          .sort((a, b) => a - b);
      const newList = async (prices: object[] = []) => {
        const res = await post("price-lists", {
          title: "List",
          description: "List",
          type: "sale",
          status: "active",
          prices,
        });
        expect(res.status).toBe(200);
        return res.data.price_list.id as string;
      };
      const price = (i: number, amount: number) => ({
        variant_id: variants[i]!,
        currency_code: "bdt",
        amount,
      });

      beforeEach(async () => {
        container = getContainer();
        await seedStore(container, client!);
        await seedRoles(container);
        headers = (await staffUser(container, "owner")).headers;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: ["One", "Two"].map((title) => ({
              title,
              status: ProductStatus.PUBLISHED,
              options: [{ title: "Default", values: ["Default"] }],
              variants: [
                {
                  title: "Default",
                  options: { Default: "Default" },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: 1000 }],
                },
              ],
            })),
          },
        });
        variants = result.map((p) => p.variants[0]!.id);
      });

      it("a price list: its prices, its fields and its rules are saved", async () => {
        const id = await newList([price(0, 900)]);
        const [row] = await pricing().listPrices({ price_list_id: [id] });
        const batch = await onOneConnection(() =>
          post(`price-lists/${id}/prices/batch`, {
            create: [price(1, 800)],
            update: [{ ...price(0, 850), id: row!.id }],
          }),
        );
        expect(batch.status).toBe(200);
        expect(await amounts(id)).toEqual([800, 850]);

        const { version } = (await api.get(`/admin/price-lists/${id}`, { headers })).data;
        const fields = await onOneConnection(() =>
          post(`price-lists/${id}`, {
            expected_version: version,
            title: "Renamed",
            rules: { "customer.groups.id": ["cusgroup_1"] },
          }),
        );
        expect(fields.status).toBe(200);
        const removed = await onOneConnection(() =>
          post(`price-lists/${id}/prices/batch`, { delete: [row!.id] }),
        );
        expect(removed.status).toBe(200);
        expect(await amounts(id)).toEqual([800]);

        await onOneConnection(() =>
          pricing().setPriceListRules({ price_list_id: id, rules: { region_id: ["reg_1"] } }),
        );
        await onOneConnection(() =>
          pricing().removePriceListRules({ price_list_id: id, rules: ["customer.groups.id"] }),
        );
        const [list] = await pricing().listPriceLists(
          { id: [id] },
          { relations: ["price_list_rules"] },
        );
        expect(list!.title).toBe("Renamed");
        expect(list!.price_list_rules!.map((r) => r.attribute)).toEqual(["region_id"]);
      });

      it("a product's sale is saved, and saved again", async () => {
        const sale = (sale_amount: number) =>
          onOneConnection(() =>
            post(`variants/${variants[0]}/sale`, {
              sale_amount,
              starts_at: "2026-12-01T00:00",
              ends_at: "2099-12-01T00:00",
            }),
          );
        expect((await sale(900)).status).toBe(200);
        const again = await sale(800);
        expect(again.status).toBe(200);
        expect(again.data.sale.sales).toMatchObject([{ state: "current", amount: 800 }]);
      });

      it("a campaign fills its list", async () => {
        const id = await newList();
        const { data } = await api.get("/admin/products?fields=id", { headers });
        const filled = await onOneConnection(() =>
          post(`price-lists/${id}/campaign`, {
            campaign: {
              brand_ids: [],
              category_ids: [],
              product_ids: data.products.map((p: { id: string }) => p.id),
              type: "percentage",
              value: 10,
            },
          }),
        );
        expect(filled.status).toBe(200);
        expect(await amounts(id)).toEqual([900, 900]);
      });

      it("a promotion is changed, and a staff member is invited", async () => {
        const code = "ONE10";
        const made = await post("promotions", {
          code,
          type: "standard",
          status: "active",
          is_automatic: false,
          application_method: {
            type: "percentage",
            target_type: "items",
            allocation: "each",
            max_quantity: 3,
            value: 10,
            currency_code: "bdt",
          },
        });
        expect(made.status).toBe(200);
        const change = (body: object) =>
          onOneConnection(() => post(`promotions/${made.data.promotion.id}`, body));
        const path = `/admin/promotions/${made.data.promotion.id}`;
        const { version } = (await api.get(path, { headers })).data;
        const five = { application_method: { value: 5 }, expected_version: version };
        expect((await change(five)).status).toBe(200);
        const across = await change({
          limit: 20,
          application_method: { allocation: "across", target_type: "order" },
        });
        expect(across.status).toBe(200);
        const [promotion] = await container
          .resolve(Modules.PROMOTION)
          .listPromotions({ code: [code] }, { relations: ["application_method"] });
        expect(promotion).toMatchObject({
          limit: 20,
          application_method: {
            value: 5,
            allocation: "across",
            target_type: "order",
            max_quantity: null,
          },
        });

        const invite = { email: "new@example.test", role: "order_manager" };
        const invited = await onOneConnection(() => post("staff/invites", invite));
        expect(invited.status).toBe(201);
      });

      it("a customer leaves a group", async () => {
        const group = (await post("customer-groups", { name: "Dealers" })).data.customer_group;
        const customers: string[] = [];
        for (const email of ["a@example.test", "b@example.test"])
          customers.push((await post("customers", { email })).data.customer.id);
        const members = (body: object) => post(`customer-groups/${group.id}/customers`, body);
        expect((await members({ add: customers })).status).toBe(200);
        const left = await onOneConnection(() => members({ remove: [customers[0]] }));
        expect(left.status).toBe(200);
        const rest = await container
          .resolve(Modules.CUSTOMER)
          .listCustomerGroupCustomers({ customer_group_id: group.id });
        expect(rest.map((r) => r.customer_id)).toEqual([customers[1]]);
      });

      it("an image is taken from a variant", async () => {
        const made = await post("products", {
          title: "Three",
          options: [{ title: "Default", values: ["Default"] }],
          images: [1, 2].map((i) => ({ url: `https://shop.test/${i}.png` })),
          variants: [{ title: "Default", options: { Default: "Default" }, prices: [] }],
        });
        expect(made.status).toBe(200);
        const { id, images, variants: own } = made.data.product;
        const change = (body: object) =>
          post(`products/${id}/variants/${own[0].id}/images/batch`, body);
        const ids = images.map((image: { id: string }) => image.id);
        expect((await change({ add: ids })).status).toBe(200);
        const taken = await onOneConnection(() => change({ remove: [ids[0]] }));
        expect(taken.status).toBe(200);
        const { rows } = await container
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw(
            `select image_id from product_variant_product_image where variant_id = ? and deleted_at is null`,
            [own[0].id],
          );
        expect(rows).toEqual([{ image_id: ids[1] }]);
      });

      it("a sales channel is renamed", async () => {
        const made = await post("sales-channels", { name: "Shop" });
        const { id } = made.data.sales_channel;
        const renamed = await onOneConnection(() => post(`sales-channels/${id}`, { name: "Web" }));
        expect(renamed.status).toBe(200);
        expect((await container.resolve(Modules.SALES_CHANNEL).retrieveSalesChannel(id)).name).toBe(
          "Web",
        );
      });

      it("an API key is revoked, and a secret one only once", async () => {
        const { id } = (await post("api-keys", { title: "Key", type: "publishable" })).data.api_key;
        expect((await onOneConnection(() => post(`api-keys/${id}/revoke`, {}))).status).toBe(200);
        const keys = container.resolve(Modules.API_KEY);
        expect((await keys.retrieveApiKey(id)).revoked_at).toBeTruthy();

        const secret = await keys.createApiKeys({ title: "S", type: "secret", created_by: "test" });
        const revoke = () =>
          onOneConnection(() => keys.revoke(secret.id, { revoked_by: "test" } as never));
        await revoke();
        await expect(revoke()).rejects.toThrow("already revoked");
      });

      it("a photo is added from the library, and the photos are saved (issue 2480)", async () => {
        const png = Buffer.concat([
          Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
          Buffer.alloc(64, 7),
        ]);
        const files = [{ filename: "a.png", content: png.toString("base64") }];
        const uploaded = await post("media", { files });
        const { data } = await api.get("/admin/products?fields=id", { headers });
        const product_id = data.products[0].id as string;
        const added = await onOneConnection(() =>
          post("media/attach", { product_id, media_ids: [uploaded.data.items[0].id] }),
        );
        expect(added.status).toBe(200);
        const saved = await onOneConnection(() => post(`products/${product_id}`, { images: [] }));
        expect([saved.status, saved.data.product.images]).toEqual([200, []]);
      });

      it("a price list save that fails in the middle changes nothing", async () => {
        const id = await newList([price(0, 900), price(1, 700)]);
        const rows = await pricing().listPrices(
          { price_list_id: [id] },
          { order: { amount: "ASC" } },
        );
        const update = (amount: number, more: object = {}) =>
          pricing().updatePriceListPrices([
            {
              price_list_id: id,
              prices: rows.map((r, i) => ({
                id: r.id,
                price_set_id: r.price_set_id!,
                currency_code: "bdt",
                amount: amount + i,
                ...(i && more),
              })),
            } as never,
          ]);
        // The database refuses the second price (no such price set).
        await expect(update(500, { price_set_id: "pset_none" })).rejects.toThrow();
        expect(await amounts(id)).toEqual([700, 900]);

        // Several writes in one transaction: the last one fails, and all are undone.
        const service = pricing() as unknown as OwnTransaction;
        const all = service.baseRepository_.transaction(async (transactionManager) => {
          const shared = { transactionManager } as never;
          const line = { currency_code: "bdt", price_set_id: rows[0]!.price_set_id! };
          await pricing().updatePriceLists([{ id, title: "Changed" }], shared);
          await pricing().updatePriceListPrices(
            [{ price_list_id: id, prices: [{ ...line, id: rows[0]!.id, amount: 1 }] } as never],
            shared,
          );
          await pricing().addPriceListPrices(
            [{ price_list_id: id, prices: [{ ...line, amount: 2, min_quantity: 5 }] } as never],
            shared,
          );
          await pricing().removePrices([rows[1]!.id], shared);
          await pricing().setPriceListRules(
            { price_list_id: id, rules: { region_id: ["reg_1"] } },
            shared,
          );
          throw new Error("test failure");
        });
        await expect(all).rejects.toThrow("test failure");
        expect(await amounts(id)).toEqual([700, 900]);
        const [list] = await pricing().listPriceLists({ id: [id] });
        expect([list!.title, list!.rules_count]).toEqual(["List", 0]);
      });
    });
  },
});
