import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { TEMPLATE_NOT_SET_UP } from "../../src/lib/product-import-template";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

// The CSV file for new products has the shop's own currency and sales channel (issue 1994). That it
// can be imported is tested in product-import-check.spec.ts.
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe.each(loadAllClients().map((c) => [c.id, c] as const))(
      "template of %s",
      (_, client) => {
        let channel: string;
        const get = async (role: string) =>
          api.get("/admin/products/import-template", {
            headers: (await staffUser(getContainer(), role)).headers,
            ...ok,
          });

        beforeEach(async () => {
          channel = (await seedStore(getContainer(), client)).salesChannelId;
          await seedRoles(getContainer());
        });

        it("has one example row with the currency and the channel of the shop", async () => {
          const { status, data } = await get("manager");
          expect(status).toBe(200);
          // The mark for Excel, then the first name without a quote: Medusa's reader stops at one.
          const bytes = Buffer.from(data.csv, "utf8");
          expect(bytes.subarray(0, 4)).toEqual(Buffer.from([0xef, 0xbb, 0xbf, 0x50]));
          const [columns, example, ...rest] = data.csv
            .slice(1)
            .split("\r\n")
            .map((line: string) => line.split(","));
          expect(rest).toEqual([[""]]);
          expect(columns).toEqual([
            "Product Handle",
            "Product Title",
            "Product Description",
            "Product Status",
            "Product Sales Channel 1",
            "Variant Title",
            "Variant SKU",
            "Variant Manage Inventory",
            "Variant Allow Backorder",
            "Variant Option 1 Name",
            "Variant Option 1 Value",
            "Variant Price BDT",
          ]);
          expect(example).toHaveLength(columns.length);
          expect(example[4]).toBe(channel);
        });

        it("follows the settings of the shop, and says so when they are missing", async () => {
          const stores = getContainer().resolve(Modules.STORE);
          const other = await getContainer()
            .resolve(Modules.SALES_CHANNEL)
            .createSalesChannels({ name: "Other" });
          const [store] = await stores.listStores({}, { take: 1 });
          const set = (is_default: boolean, default_sales_channel_id: string | null) =>
            stores.updateStores(store!.id, {
              supported_currencies: [
                { currency_code: "usd", is_default },
                { currency_code: "bdt", is_default: !is_default },
              ],
              default_sales_channel_id,
            } as never);

          await set(true, other.id);
          const { csv } = (await get("manager")).data;
          expect(csv).toContain("Variant Price USD\r\n");
          expect(csv).toContain(`,${other.id},`);

          await set(true, null);
          const missing = await get("manager");
          expect([missing.status, missing.data.message]).toEqual([400, TEMPLATE_NOT_SET_UP]);
        });

        it("is only for roles that can import products", async () => {
          expect((await get("content_seo")).status).toBe(403);
          expect((await get("owner")).status).toBe(200);
        });

        it("a role that may not change prices gets the file, and the reason when it has a price", async () => {
          const owner = { headers: (await staffUser(getContainer(), "owner")).headers, ...ok };
          const name = { en: "Catalogue helper", bn: "ক্যাটালগ সহকারী" };
          const made = await api.post("/admin/roles/manager/duplicate", { name }, owner);
          expect(made.status).toBe(201);
          const { key } = made.data.role;
          const permissions = [
            "catalogue.view",
            "prices.view",
            "stock.view",
            "catalogue.edit",
            "stock.adjust",
          ];
          const saved = await api.post(`/admin/roles/${key}/permissions`, { permissions }, owner);
          expect(saved.status).toBe(200);

          const { status, data } = await get(key);
          expect(status).toBe(200);
          const upload = async (csv: string) => {
            const body = new FormData();
            body.append("file", new Blob([csv], { type: "text/csv" }), "products.csv");
            const { headers } = await staffUser(getContainer(), key);
            return api.post("/admin/products/import", body, { headers, ...ok });
          };
          const priced = await upload(data.csv.replace(/4500 \(EXAMPLE[^)]*\)/, "4500"));
          expect([priced.status, priced.data.message]).toEqual([
            403,
            "Nothing was saved: your role cannot change prices, or whether a product is sold by the piece or by the metre. It needs the permission “Change selling prices”. Ask the Owner if you need it.",
          ]);
        });
      },
    );
  },
});
