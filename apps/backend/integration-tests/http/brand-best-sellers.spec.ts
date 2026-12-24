import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, ProductStatus } from "@medusajs/framework/utils";
import { resetBrandBestSellersCache } from "../../src/lib/brand-best-sellers";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { seedBuilderCatalogue } from "../helpers/builder";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Brand hub best-sellers (issue 165): GET /store/brands/:handle/best-sellers ranks the brand's
// published products by units delivered in the last 30 days (the #1458 rules), as handles only.

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const DAY_MS = 24 * 60 * 60 * 1000;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("brand best-sellers (#165)", () => {
      let store: Record<string, string>;
      let variant: Record<string, string>;
      let owner: Awaited<ReturnType<typeof staffUser>>;

      beforeEach(async () => {
        resetRateLimits();
        resetBrandBestSellersCache();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        store = { "x-publishable-api-key": seeded.publishableKey };
        owner = await staffUser(container, "owner");
        variant = await seedBuilderCatalogue(container, seeded.salesChannelId);
      });

      const admin = () => ({ headers: owner.headers, ...ok });
      const sql = (query: string, bindings: (string | Date)[]) =>
        getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(query, bindings);
      const productOf = async (variantId: string) => {
        const { rows } = await sql(`select product_id from product_variant where id = ?`, [
          variantId,
        ]);
        return (rows as { product_id: string }[])[0]!.product_id;
      };

      /** A guest orders `quantity`; with `deliver`, staff pack, ship and deliver it. */
      async function order(variantId: string, quantity: number, deliver = true) {
        const { order } = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          variantId,
          quantity,
        });
        if (!deliver) return order.id;
        const { data } = await api.get(`/admin/orders/${order.id}`, admin());
        const items = data.order.items.map((i: { id: string; quantity: number }) => ({
          id: i.id,
          quantity: Number(i.quantity),
        }));
        expect(
          (await api.post(`/admin/orders/${order.id}/fulfillments`, { items }, admin())).status,
        ).toBe(200);
        const { data: rows } = await getContainer()
          .resolve("query")
          .graph({ entity: "order", fields: ["fulfillments.id"], filters: { id: order.id } });
        const f = (rows[0] as { fulfillments: { id: string }[] }).fulfillments[0]!.id;
        const shipped = await api.post(
          `/admin/orders/${order.id}/fulfillments/${f}/shipments`,
          {
            items,
            labels: [{ tracking_number: "T10001", tracking_url: "", label_url: "" }],
            additional_data: { courier: "pathao" },
          },
          admin(),
        );
        expect(shipped.status).toBe(200);
        expect(
          (
            await api.post(
              `/admin/orders/${order.id}/fulfillments/${f}/mark-as-delivered`,
              {},
              admin(),
            )
          ).status,
        ).toBe(200);
        return order.id;
      }

      const handleOf = async (variantId: string) => {
        const { rows } = await sql(
          `select p.handle from product_variant v join product p on p.id = v.product_id where v.id = ?`,
          [variantId],
        );
        return (rows as { handle: string }[])[0]!.handle;
      };

      const bestSellers = async (handle: string) => {
        resetBrandBestSellersCache();
        return api.get(`/store/brands/${handle}/best-sellers`, { headers: store, ...ok });
      };

      it("ranks delivered units of the last 30 days per brand; handles only; 404 unknown brand", async () => {
        const brand = (await api.post("/admin/brands", { name: "Dahua" }, admin())).data.brand;
        const other = (await api.post("/admin/brands", { name: "Uniview" }, admin())).data.brand;
        const link = async (variantId: string, brandId: string) =>
          expect(
            (
              await api.post(
                `/admin/products/${await productOf(variantId)}`,
                { additional_data: { brand_id: brandId } },
                admin(),
              )
            ).status,
          ).toBe(200);
        await link(variant.cam!, brand.id);
        await link(variant.xvr!, brand.id);
        await link(variant.disk!, brand.id);
        await link(variant.balun!, other.id);

        await order(variant.xvr!, 2); // 2 delivered
        await order(variant.cam!, 3); // 3 delivered
        await order(variant.cam!, 5, false); // placed only: not sold
        await order(variant.balun!, 1); // the other brand
        const old = await order(variant.disk!, 9); // delivered, but 31 days ago
        await sql(`update "order" set created_at = ? where id = ?`, [
          new Date(Date.now() - 31 * DAY_MS),
          old,
        ]);

        const res = await bestSellers("dahua");
        expect(res.status).toBe(200);
        expect(res.data).toEqual({
          products: [await handleOf(variant.cam!), await handleOf(variant.xvr!)],
        });
        expect(JSON.stringify(res.data)).not.toMatch(/order_|cus_|units|@/);
        expect((await bestSellers("uniview")).data.products).toEqual([
          await handleOf(variant.balun!),
        ]);

        // Out of stock now (tracked, nothing on hand): left out by the server.
        const products = getContainer().resolve("product");
        await products.updateProductVariants(variant.cam!, { manage_inventory: true });
        expect((await bestSellers("dahua")).data.products).toEqual([await handleOf(variant.xvr!)]);
        await products.updateProductVariants(variant.cam!, { manage_inventory: false });
        expect((await bestSellers("dahua")).data.products).toHaveLength(2);

        // A product taken off sale leaves the list.
        await getContainer()
          .resolve("product")
          .updateProducts(await productOf(variant.cam!), { status: ProductStatus.DRAFT });
        expect((await bestSellers("dahua")).data.products).toEqual([await handleOf(variant.xvr!)]);

        expect((await bestSellers("no-such-brand")).status).toBe(404);
        await api.post(`/admin/brands/${other.id}`, { is_active: false }, admin());
        expect((await bestSellers("uniview")).status).toBe(404);
      });

      it("a brand with nothing sold has an empty list", async () => {
        await api.post("/admin/brands", { name: "Imou" }, admin());
        const res = await bestSellers("imou");
        expect(res.status).toBe(200);
        expect(res.data).toEqual({ products: [] });
      });
    });
  },
});
