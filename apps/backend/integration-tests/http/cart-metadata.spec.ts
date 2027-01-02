import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { NOTE_MAX } from "../../src/lib/cart-metadata";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

/** What a shopper might try to plant on the order. */
const STAFF_DATA = {
  cod_call: [{ outcome: "confirmed", by: "user_x" }],
  pickup_ready: { at: "2026-12-01T00:00:00Z", by: "user_x" },
  courier: "Pathao",
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("store cart metadata allowlist: locale and note only (#720)", () => {
      let headers: Record<string, string>;
      let regionId: string;
      let variantId: string;

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Bullet camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 2500 }],
                  },
                ],
              },
            ],
          },
        });
        variantId = result[0]!.variants[0]!.id;
      });

      it("a name or an address line that nobody has is refused with a clear message", async () => {
        const text = (n: number) => "a.".repeat(n / 2);
        const create = (body: object) =>
          api.post("/store/carts", { region_id: regionId, ...body }, { headers, ...ok });
        const refused = (what: string, max: number, field: string) => ({
          status: 400,
          data: { message: `${what} can have at most ${max} characters (${field}).` },
        });
        const made = await create({
          shipping_address: { first_name: text(200), address_1: text(300) },
        });
        expect(made.status).toBe(200);
        expect(await create({ shipping_address: { first_name: text(202) } })).toMatchObject(
          refused("A name", 200, "first_name"),
        );
        for (const [field, what, max] of [
          ["last_name", "A name", 200],
          ["address_1", "An address line", 300],
          ["city", "An address line", 300],
          ["phone", "A phone number", 40],
        ] as const) {
          const res = await api.post(
            `/store/carts/${made.data.cart.id}`,
            { billing_address: { [field]: text(40_000) } },
            { headers, ...ok },
          );
          expect(res).toMatchObject(refused(what, max, field));
        }
      });

      const createCart = (metadata: unknown) =>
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
            items: [{ variant_id: variantId, quantity: 1 }],
            metadata,
          },
          { headers, ...ok },
        );

      it("staff keys never reach the cart or the order; locale and note do", async () => {
        const container = getContainer();
        const created = await createCart({ locale: "bn", note: "Call before 5pm", ...STAFF_DATA });
        expect(created.status).toBe(200);
        const cartId = created.data.cart.id;
        expect(created.data.cart.metadata).toEqual({ locale: "bn", note: "Call before 5pm" });

        // A later update cannot add them either.
        const updated = await api.post(
          `/store/carts/${cartId}`,
          { metadata: { ...STAFF_DATA, note: "Ring the bell" } },
          { headers, ...ok },
        );
        expect(updated.status).toBe(200);
        expect(updated.data.cart.metadata).not.toHaveProperty("cod_call");
        expect(updated.data.cart.metadata).not.toHaveProperty("pickup_ready");
        expect(updated.data.cart.metadata).not.toHaveProperty("courier");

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
        const done = await api.post(`/store/carts/${cartId}/complete`, {}, { headers, ...ok });
        expect(done.data.type).toBe("order");

        // Read the stored order directly (store order responses filter metadata anyway).
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["metadata"],
          filters: { id: done.data.order.id },
        });
        const metadata = (data[0] as { metadata: Record<string, unknown> | null }).metadata ?? {};
        expect(metadata).not.toHaveProperty("cod_call");
        expect(metadata).not.toHaveProperty("pickup_ready");
        expect(metadata).not.toHaveProperty("courier");
        expect(metadata).toMatchObject({ locale: "bn", note: "Ring the bell" });
      });

      it('note: "" is accepted and clears the note (no 400 for checkouts without one)', async () => {
        const created = await createCart({ locale: "en", note: "" });
        expect(created.status).toBe(200);
        expect(created.data.cart.metadata?.note ?? "").toBe(""); // empty: kept or dropped, never a 400
        const cartId = created.data.cart.id;
        await api.post(
          `/store/carts/${cartId}`,
          { metadata: { note: "Leave at gate" } },
          { headers },
        );
        const cleared = await api.post(
          `/store/carts/${cartId}`,
          { metadata: { note: "" } },
          { headers, ...ok },
        );
        expect(cleared.status).toBe(200);
        expect(cleared.data.cart.metadata?.note ?? "").toBe("");
        expect(cleared.data.cart.metadata).toMatchObject({ locale: "en" });
      });

      it("invalid locale or an over-long note is dropped, not stored", async () => {
        const res = await createCart({ locale: "fr", note: "x".repeat(NOTE_MAX + 1) });
        expect(res.status).toBe(200);
        expect(res.data.cart.metadata ?? {}).toEqual({});
        // Prototype keys are not allowed keys (no `in` lookup), and __proto__ is no 500.
        const proto = await createCart(
          JSON.parse(
            '{"toString":"x","constructor":"y","valueOf":"z","__proto__":{"cod_call":[1]},"note":"ok"}',
          ),
        );
        expect(proto.status).toBe(200);
        expect(proto.data.cart.metadata).toEqual({ note: "ok" });
        const okNote = await createCart({ locale: "en", note: "y".repeat(NOTE_MAX) });
        expect(okNote.data.cart.metadata).toEqual({ locale: "en", note: "y".repeat(NOTE_MAX) });
      });
    });
  },
});
