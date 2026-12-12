import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { buildSearchDocuments } from "../../src/lib/search/documents";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("sold by the metre or as one piece, per variant (issue 840)", () => {
      let headers: Record<string, string>;
      let regionId: string;
      let cableId: string;
      let metre: string; // Cat 6 by the metre: min 5 m, step 5 m
      let coil: string; // the same cable as a 305 m coil: one piece
      let imported: string; // a product the import marked `unit: m`, nothing on the variant
      let importedId: string;
      let camera: string; // an ordinary product

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        const base = {
          status: ProductStatus.PUBLISHED,
          sales_channels: [{ id: seeded.salesChannelId }],
        };
        const single = (title: string, amount: number, metadata?: Record<string, unknown>) => ({
          ...base,
          title,
          ...(metadata ? { metadata } : {}),
          options: [{ title: "Default", values: ["Default"] }],
          variants: [
            {
              title: "Default",
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount }],
            },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                ...base,
                title: "Cat 6 cable",
                options: [{ title: "Pack", values: ["Per metre", "305 m coil"] }],
                variants: [
                  {
                    title: "Per metre",
                    options: { Pack: "Per metre" },
                    manage_inventory: false,
                    metadata: { sold_by: "metre", metre_min: 5, metre_step: 5, colour: "grey" },
                    prices: [{ currency_code: "bdt", amount: 25 }],
                  },
                  {
                    title: "305 m coil",
                    options: { Pack: "305 m coil" },
                    manage_inventory: false,
                    metadata: { sold_by: "piece" },
                    prices: [{ currency_code: "bdt", amount: 6500 }],
                  },
                ],
              },
              single("Imported cable", 23, { unit: "m", sell_by_length: true }),
              single("Dome camera", 5000),
            ],
          },
        });
        cableId = result[0]!.id;
        metre = result[0]!.variants.find((v) => v.title === "Per metre")!.id;
        coil = result[0]!.variants.find((v) => v.title === "305 m coil")!.id;
        importedId = result[1]!.id;
        imported = result[1]!.variants[0]!.id;
        camera = result[2]!.variants[0]!.id;
      });

      const newCart = (items: { variant_id: string; quantity: number }[]) =>
        api.post(
          "/store/carts",
          {
            region_id: regionId,
            email: "shopper@example.com",
            shipping_address: {
              first_name: "Test",
              last_name: "Shopper",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items,
          },
          { headers, ...ok },
        );
      const add = (cartId: string, variant_id: string, quantity: number) =>
        api.post(`/store/carts/${cartId}/line-items`, { variant_id, quantity }, { headers, ...ok });
      const BELOW = "This item is sold by the metre: the least is 5 m";
      const OFF_STEP = "This item is sold by the metre in steps of 5 m from 5 m";
      const WHOLE = "The quantity must be a whole number";

      describe("cart", () => {
        it("a new cart: below the minimum, off the step and a fractional piece are refused", async () => {
          for (const [variant_id, quantity, message] of [
            [metre, 4, BELOW],
            [metre, 7, OFF_STEP],
            [metre, 7.5, OFF_STEP],
            [coil, 1.5, WHOLE],
            [camera, 0.5, WHOLE],
          ] as const) {
            const res = await newCart([{ variant_id, quantity }]);
            expect([variant_id, quantity, res.status]).toEqual([variant_id, quantity, 400]);
            expect(res.data.message).toBe(message);
          }
          const good = await newCart([
            { variant_id: metre, quantity: 10 },
            { variant_id: coil, quantity: 2 },
          ]);
          expect(good.status).toBe(200);
        });

        it("adding: the line's new quantity is judged", async () => {
          const { data } = await newCart([{ variant_id: camera, quantity: 1 }]);
          const id = data.cart.id;
          expect((await add(id, metre, 3)).data.message).toBe(BELOW);
          expect((await add(id, coil, 0.5)).data.message).toBe(WHOLE);
          expect((await add(id, metre, 5)).status).toBe(200);
          // 3 m more on the 5 m line is 8 m: off the step. 5 m more is 10 m.
          expect((await add(id, metre, 3)).data.message).toBe(OFF_STEP);
          const more = await add(id, metre, 5);
          expect(more.status).toBe(200);
          const line = more.data.cart.items.find(
            (i: { variant_id: string }) => i.variant_id === metre,
          );
          expect(line.quantity).toBe(10);
        });

        it("changing a line's quantity; removing is always allowed", async () => {
          const { data } = await newCart([
            { variant_id: metre, quantity: 10 },
            { variant_id: coil, quantity: 1 },
          ]);
          const id = data.cart.id;
          const lineOf = (variantId: string) =>
            data.cart.items.find((i: { variant_id: string }) => i.variant_id === variantId).id;
          const set = (variantId: string, quantity: number) =>
            api.post(
              `/store/carts/${id}/line-items/${lineOf(variantId)}`,
              { quantity },
              { headers, ...ok },
            );
          expect((await set(metre, 4)).data.message).toBe(BELOW);
          expect((await set(metre, 12)).data.message).toBe(OFF_STEP);
          expect((await set(coil, 2.5)).data.message).toBe(WHOLE);
          expect((await set(metre, 15)).status).toBe(200);
          expect((await set(coil, 3)).status).toBe(200);
          expect((await set(metre, 0)).status).toBe(200);
        });

        it("a product the import marked unit m sells by the metre from 1 m, as before", async () => {
          const res = await newCart([{ variant_id: imported, quantity: 1 }]);
          expect(res.status).toBe(200);
          expect((await add(res.data.cart.id, imported, 36)).status).toBe(200);
          expect((await add(res.data.cart.id, imported, 0.5)).data.message).toBe(
            "This item is sold by the metre in steps of 1 m from 1 m",
          );
        });

        it("completing: a line that no longer fits (staff raised the minimum) is refused", async () => {
          const container = getContainer();
          const { data } = await newCart([{ variant_id: metre, quantity: 5 }]);
          const cartId = data.cart.id;
          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          await api.post(
            `/store/carts/${cartId}/shipping-methods`,
            { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
            { headers },
          );
          const {
            data: { payment_collection },
          } = await api.post("/store/payment-collections", { cart_id: cartId }, { headers });
          await api.post(
            `/store/payment-collections/${payment_collection.id}/payment-sessions`,
            { provider_id: COD_PROVIDER },
            { headers },
          );
          const owner = await staffUser(container, "owner");
          const setMin = (metre_min: number) =>
            api.post(
              `/admin/variants/${metre}/sale-unit`,
              { sold_by: "metre", metre_min, metre_step: 5 },
              { headers: owner.headers },
            );
          await setMin(10);
          const res = await api.post(`/store/carts/${cartId}/complete`, {}, { headers, ...ok });
          expect(res.data.type).not.toBe("order");
          expect(JSON.stringify(res.data)).toMatch(/the least is 10 m/);

          await setMin(5);
          const done = await api.post(`/store/carts/${cartId}/complete`, {}, { headers, ...ok });
          expect(done.data.type).toBe("order");
        });
      });

      describe("admin: /admin/variants/:id/sale-unit", () => {
        const path = (id: string) => `/admin/variants/${id}/sale-unit`;

        it("reads the variant's setting, or the product's imported one", async () => {
          const viewer = await staffUser(getContainer(), "order_manager"); // catalogue.view
          const get = async (id: string) =>
            (await api.get(path(id), { headers: viewer.headers })).data.sale_unit;
          expect(await get(metre)).toEqual({
            sold_by: "metre",
            metre_min: 5,
            metre_step: 5,
            set_on_variant: true,
          });
          expect(await get(coil)).toMatchObject({ sold_by: "piece", set_on_variant: true });
          expect(await get(imported)).toEqual({
            sold_by: "metre",
            metre_min: 1,
            metre_step: 1,
            set_on_variant: false,
          });
          expect(await get(camera)).toMatchObject({ sold_by: "piece", set_on_variant: false });
        });

        it("saving is live at once, keeps the variant's other metadata, and is audited", async () => {
          const container = getContainer();
          const manager = await staffUser(container, "manager");
          // The imported per-metre cable becomes a coil: one piece, with no re-import.
          const res = await api.post(
            path(imported),
            { sold_by: "piece", metre_min: 1, metre_step: 1 },
            { headers: manager.headers, ...ok },
          );
          expect(res.status).toBe(200);
          expect(res.data.sale_unit).toMatchObject({ sold_by: "piece", set_on_variant: true });
          expect((await newCart([{ variant_id: imported, quantity: 1.5 }])).data.message).toBe(
            WHOLE,
          );

          await api.post(
            path(metre),
            { sold_by: "metre", metre_min: 10, metre_step: 1 },
            { headers: manager.headers },
          );
          expect((await newCart([{ variant_id: metre, quantity: 5 }])).data.message).toBe(
            "This item is sold by the metre: the least is 10 m",
          );
          expect((await newCart([{ variant_id: metre, quantity: 11 }])).status).toBe(200);
          const [variant] = await container
            .resolve(Modules.PRODUCT)
            .listProductVariants({ id: metre }, { select: ["metadata"] });
          expect(variant!.metadata).toEqual({
            sold_by: "metre",
            metre_min: 10,
            metre_step: 1,
            colour: "grey",
          });

          const entries = await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ entity_id: metre, action: "variant.sale_unit.update" });
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({
            actor_user_id: manager.user.id,
            entity_type: "product_variant",
            before: { sold_by: "metre", metre_min: 5, metre_step: 5, set_on_variant: true },
            after: { sold_by: "metre", metre_min: 10, metre_step: 1 },
          });
        });

        it("needs catalogue.edit; the body is checked; an unknown variant is 404", async () => {
          const container = getContainer();
          const body = { sold_by: "metre", metre_min: 5, metre_step: 1 };
          // catalogue.view without catalogue.edit, then no catalogue access at all.
          const orders = await staffUser(container, "order_manager");
          expect(
            (await api.post(path(coil), body, { headers: orders.headers, ...ok })).status,
          ).toBe(403);
          const none = await staffUser(container);
          expect((await api.get(path(coil), { headers: none.headers, ...ok })).status).toBe(403);
          expect((await api.post(path(coil), body, { headers: none.headers, ...ok })).status).toBe(
            403,
          );
          expect((await api.post(path(coil), body, ok)).status).toBe(401);
          const [untouched] = await container
            .resolve(Modules.PRODUCT)
            .listProductVariants({ id: coil }, { select: ["metadata"] });
          expect(untouched!.metadata).toEqual({ sold_by: "piece" });

          const owner = await staffUser(container, "owner");
          for (const bad of [
            {},
            { sold_by: "metre" },
            { ...body, sold_by: "yard" },
            { ...body, metre_min: 0 },
            { ...body, metre_min: 2.5 },
            { ...body, metre_step: 1000 },
            { ...body, price: 5 },
          ]) {
            expect(
              (await api.post(path(coil), bad, { headers: owner.headers, ...ok })).status,
            ).toBe(400);
          }
          expect(
            (await api.post(path("variant_missing"), body, { headers: owner.headers, ...ok }))
              .status,
          ).toBe(404);
        });
      });

      it("the Store API says how each variant, cart line and order line is sold", async () => {
        const fields = "id,metadata,*variants.calculated_price";
        const { data } = await api.get(
          `/store/products?id[]=${cableId}&id[]=${importedId}&region_id=${regionId}&fields=${fields}`,
          { headers },
        );
        const variants = (data.products as { variants: Record<string, unknown>[] }[]).flatMap(
          (p) => p.variants,
        );
        const unitOf = (id: string) => variants.find((v) => v.id === id)!.sale_unit;
        expect(unitOf(metre)).toEqual({ sold_by: "metre", min: 5, step: 5 });
        expect(unitOf(coil)).toEqual({ sold_by: "piece", min: 1, step: 1 });
        expect(unitOf(imported)).toEqual({ sold_by: "metre", min: 1, step: 1 });
        // The variant's metadata itself stays private.
        expect(variants.every((v) => v.metadata === undefined)).toBe(true);
        const one = await api.get(`/store/products/${cableId}?region_id=${regionId}`, { headers });
        expect(
          one.data.product.variants.find((v: { id: string }) => v.id === metre).sale_unit,
        ).toEqual({ sold_by: "metre", min: 5, step: 5 });

        const created = await newCart([
          { variant_id: metre, quantity: 20 },
          { variant_id: camera, quantity: 1 },
        ]);
        type Line = { variant_id: string; quantity: number; sale_unit: unknown };
        const lines = (items: Line[]) =>
          Object.fromEntries(items.map((i) => [i.variant_id, [i.quantity, i.sale_unit]]));
        const expected = {
          [metre]: [20, { sold_by: "metre", min: 5, step: 5 }],
          [camera]: [1, { sold_by: "piece", min: 1, step: 1 }],
        };
        expect(lines(created.data.cart.items)).toEqual(expected);
        const cartId = created.data.cart.id;
        const read = await api.get(`/store/carts/${cartId}`, { headers });
        expect(lines(read.data.cart.items)).toEqual(expected);
        const added = await add(cartId, camera, 1);
        expect(lines(added.data.cart.items)[metre]).toEqual(expected[metre]);

        const options = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        await api.post(
          `/store/carts/${cartId}/shipping-methods`,
          { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
          { headers },
        );
        const {
          data: { payment_collection },
        } = await api.post("/store/payment-collections", { cart_id: cartId }, { headers });
        await api.post(
          `/store/payment-collections/${payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          { headers },
        );
        const done = await api.post(`/store/carts/${cartId}/complete`, {}, { headers });
        expect(done.data.type).toBe("order");
        expect(lines(done.data.order.items)[metre]).toEqual(expected[metre]);
        // A guest reads the order with the token handed out at checkout (security review L3).
        const ownOrder = { ...headers, "x-order-token": done.data.order_token as string };
        const order = await api.get(`/store/orders/${done.data.order.id}`, { headers: ownOrder });
        expect(lines(order.data.order.items)[metre]).toEqual(expected[metre]);

        // The order keeps the unit it was sold in (saved on the line), whatever staff do later.
        const owner = await staffUser(getContainer(), "owner");
        await api.post(
          `/admin/variants/${metre}/sale-unit`,
          { sold_by: "piece", metre_min: 1, metre_step: 1 },
          { headers: owner.headers },
        );
        const admin = await api.get(
          `/admin/orders/${done.data.order.id}?fields=id,items.variant_id,items.metadata`,
          { headers: owner.headers },
        );
        expect(
          admin.data.order.items.find((i: Line) => i.variant_id === metre).metadata.sale_unit,
        ).toEqual({ sold_by: "metre", min: 5, step: 5 });
        const later = await api.get(`/store/orders/${done.data.order.id}`, { headers: ownOrder });
        expect(lines(later.data.order.items)[metre]).toEqual(expected[metre]);
        // The cart line itself carries no such metadata, so a second add still merges.
        expect(JSON.stringify(read.data.cart.items.map((i: Line) => i))).not.toMatch(
          /"metadata":\{[^}]*sale_unit/,
        );
      });

      it("adding with metadata of its own makes a separate line, judged alone", async () => {
        const { data } = await newCart([{ variant_id: metre, quantity: 5 }]);
        const id = data.cart.id;
        const gift = (quantity: number) =>
          api.post(
            `/store/carts/${id}/line-items`,
            { variant_id: metre, quantity, metadata: { note: "for the gate" } },
            { headers, ...ok },
          );
        // It will not join the 5 m line, so 5 m more is a line of 5 m, and 3 m is below the minimum.
        expect((await gift(3)).data.message).toBe(BELOW);
        const added = await gift(5);
        expect(added.status).toBe(200);
        expect(
          added.data.cart.items
            .filter((i: { variant_id: string }) => i.variant_id === metre)
            .map((i: { quantity: number }) => i.quantity),
        ).toEqual([5, 5]);
      });

      it("a failed sale_unit lookup: a saved cart change still answers 200, a product read 503", async () => {
        const container = getContainer();
        const { data } = await newCart([{ variant_id: camera, quantity: 1 }]);
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const graph = query.graph.bind(query);
        // Both the cart hook's check and the response's lookup read product_variant with
        // product.metadata: `allow` such reads pass, then they fail.
        let allow = 0;
        const spy = jest.spyOn(query, "graph").mockImplementation(((args: {
          entity: string;
          fields: string[];
        }) => {
          const ours =
            args.entity === "product_variant" && args.fields.includes("product.metadata");
          return ours && allow-- <= 0
            ? Promise.reject(new Error("lookup down"))
            : graph(args as never);
        }) as never);
        try {
          allow = 1; // the hook's check passes; the lookup for the response fails
          const added = await add(data.cart.id, camera, 1);
          expect(added.status).toBe(200);
          expect(added.data.cart.items[0].quantity).toBe(2);
          expect(added.data.cart.items[0].sale_unit).toBeUndefined();

          allow = 0;
          const products = await api.get(`/store/products?id[]=${cableId}&region_id=${regionId}`, {
            headers,
            ...ok,
          });
          expect(products.status).toBe(503);
        } finally {
          spy.mockRestore();
        }
        // The line was added once.
        const read = await api.get(`/store/carts/${data.cart.id}`, { headers });
        expect(read.data.cart.items[0].quantity).toBe(2);
      });

      it("search documents: the unit of the variant whose price the card shows", async () => {
        const container = getContainer();
        const { docs } = await buildSearchDocuments(container, [cableId, importedId]);
        // The cheapest variant (25 a metre) is the card's: per metre, from 5 m.
        expect(docs.find((d) => d.id === cableId)).toMatchObject({
          price: 25,
          per_metre: true,
          min_quantity: 5,
          quantity_step: 5,
        });
        expect(docs.find((d) => d.id === importedId)).toMatchObject({
          per_metre: true,
          min_quantity: 1,
          quantity_step: 1,
        });

        const owner = await staffUser(container, "owner");
        await api.post(
          `/admin/variants/${imported}/sale-unit`,
          { sold_by: "piece", metre_min: 1, metre_step: 1 },
          { headers: owner.headers },
        );
        const after = await buildSearchDocuments(container, [importedId]);
        expect(after.docs[0]).toMatchObject({ per_metre: false, min_quantity: 1 });
      });
    });
  },
});
