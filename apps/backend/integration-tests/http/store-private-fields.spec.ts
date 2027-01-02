import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import {
  ContainerRegistrationKeys,
  generateJwtToken,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils";
import {
  createCartCreditLinesWorkflow,
  createOrderCreditLinesWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

/** Everything a store answer can be asked to include, on every route below. */
const FIELDS = [
  "metadata",
  "created_by",
  "customer",
  "order",
  "orders",
  "items",
  "fulfillments",
  "returns",
  "promotions",
  "shipping_methods",
  "credit_lines",
  "payment_collection",
  "payment_collections",
  "payment_collections.payments",
  "payment_sessions",
  "payment_collection.payment_sessions",
  "payment_collections.payment_sessions",
];

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    it("store answers carry only customer-facing order fields", async () => {
      resetRateLimits();
      const container = getContainer();
      const seeded = await seedStore(container, client!);
      await seedRoles(container);
      const key = { "x-publishable-api-key": seeded.publishableKey };

      const customer = await container.resolve(Modules.CUSTOMER).createCustomers({
        email: "buyer@example.test",
        has_account: true,
        metadata: { signed_up_with: "google" },
      });
      const login = await container.resolve(Modules.AUTH).createAuthIdentities({
        provider_identities: [{ provider: "emailpass", entity_id: "buyer@example.test" }],
        app_metadata: { customer_id: customer.id },
      });
      const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
      const token = generateJwtToken(
        {
          actor_id: customer.id,
          actor_type: "customer",
          auth_identity_id: login.id,
          app_metadata: { customer_id: customer.id },
        },
        { secret: http.jwtSecret, expiresIn: "1h" },
      );
      const headers = { ...key, authorization: `Bearer ${token}` };

      const {
        result: [product],
      } = await createProductsWorkflow(container).run({
        input: {
          products: [
            {
              title: "Camera",
              status: ProductStatus.PUBLISHED,
              options: [{ title: "Default", values: ["Default"] }],
              sales_channels: [{ id: seeded.salesChannelId }],
              variants: [
                {
                  title: "Default",
                  options: { Default: "Default" },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: 5000 }],
                },
              ],
            },
          ],
        },
      });

      // An order made through the store, then worked on by staff.
      const { cart } = (
        await api.post(
          "/store/carts",
          {
            region_id: seeded.regionId,
            email: "buyer@example.test",
            metadata: { note: "Call before delivery" },
            shipping_address: {
              first_name: "Test",
              last_name: "Buyer",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items: [{ variant_id: product!.variants[0]!.id, quantity: 1 }],
          },
          { headers },
        )
      ).data;
      const options = await container
        .resolve(Modules.FULFILLMENT)
        .listShippingOptions({}, { relations: ["type"] });
      await api.post(
        `/store/carts/${cart.id}/shipping-methods`,
        { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
        { headers },
      );
      const pay = async (cart_id: string) => {
        const { payment_collection } = (
          await api.post("/store/payment-collections", { cart_id }, { headers })
        ).data;
        const path = `/store/payment-collections/${payment_collection.id}/payment-sessions`;
        await api.post(path, { provider_id: COD_PROVIDER }, { headers });
        return path;
      };
      await pay(cart.id);
      const { order } = (await api.post(`/store/carts/${cart.id}/complete`, {}, { headers })).data;

      const sales = await staffUser(container, "sales_showroom");
      const warehouse = await staffUser(container, "warehouse_stock");
      const staff = async (who: typeof sales, path: string, body: object) => {
        const res = await api.post(`/admin/orders/${order.id}${path}`, body, {
          headers: who.headers,
          ...ok,
        });
        expect([path, res.status, res.data.message]).toEqual([path, 200, undefined]);
      };
      await staff(sales, "/cod-call", { outcome: "confirmed", note: "written by staff" });
      await staff(sales, "/notes", { text: "written by staff" });
      const { items } = await container
        .resolve(Modules.ORDER)
        .retrieveOrder(order.id, { relations: ["items"] });
      await staff(warehouse, "/fulfillments", {
        location_id: seeded.locationIds[0]!,
        items: items!.map((i) => ({ id: i.id, quantity: 1 })),
      });

      await createOrderCreditLinesWorkflow(container).run({
        input: {
          id: order.id,
          credit_lines: [
            { amount: 100, reference: "written by staff", reference_id: "note by staff" },
          ],
        },
      });

      // A second, open cart of the same customer.
      const open = (await api.post("/store/carts", { region_id: seeded.regionId }, { headers }))
        .data.cart.id as string;
      const openPaymentPath = await pay(open);
      await createCartCreditLinesWorkflow(container).run({
        input: [
          {
            cart_id: open,
            amount: 10,
            reference: "written by staff",
            reference_id: "note by staff",
            metadata: { note: "note by staff" },
          },
        ],
      });

      const internal = [
        "cod_call",
        "staff_notes",
        "written by staff",
        "note by staff",
        "created_by",
        '"context"', // of a payment session
        sales.user.id,
        sales.user.email,
        warehouse.user.id,
        warehouse.user.email,
      ];
      const found: string[] = [];
      const refused = new Set<string>();
      const answered = new Set<string>();
      const address = {
        first_name: "Test",
        address_1: "Road 1",
        city: "Dhaka",
        country_code: "bd",
      };
      const routes: [string, object?][] = [
        ["/store/customers/me"],
        ["/store/customers/me", { first_name: "Test" }],
        ["/store/customers/me/addresses", address],
        ["/store/orders"],
        [`/store/orders/${order.id}`],
        [`/store/carts/${cart.id}`],
        [`/store/carts/${cart.id}/complete`, {}],
        [`/store/carts/${open}`],
        [`/store/carts/${open}`, {}],
        ["/store/payment-collections", { cart_id: open }],
        [openPaymentPath, { provider_id: COD_PROVIDER }],
      ];
      for (const [path, body] of routes) {
        for (const field of FIELDS) {
          for (const mark of ["*", "+"]) {
            const url = `${path}?fields=${encodeURIComponent(mark + field)}`;
            const res = body
              ? await api.post(url, body, { headers, ...ok })
              : await api.get(url, { headers, ...ok });
            if (res.status === 200) answered.add(`${body ? "post" : "get"} ${path}`);
            if (res.status !== 200) refused.add(`${path} ${res.status} ${res.data.message}`);
            const text = JSON.stringify(res.data);
            const seen = internal.filter((s) => text.includes(s));
            if (seen.length) found.push(`${path} ${mark}${field}: ${seen.join(", ")}`);
          }
        }
      }
      expect(found).toEqual([]);
      expect([...refused]).toEqual([]);
      expect([...answered]).toEqual(
        routes.map(([path, body]) => `${body ? "post" : "get"} ${path}`),
      );

      // What the customer wrote or owns stays.
      const me = await api.get("/store/customers/me", { headers });
      expect(me.data.customer.metadata).toEqual({ signed_up_with: "google" });
      const cartCredit = await api.get(`/store/carts/${open}?fields=*credit_lines`, { headers });
      expect(cartCredit.data.cart.credit_lines).toMatchObject([{ amount: 10 }]);
      const asked = await api.get(
        `/store/carts/${open}?fields=%2Bmetadata,%2Bcredit_lines.metadata,%2Bcredit_lines.amount`,
        { headers },
      );
      expect(asked.data.cart.credit_lines).toMatchObject([{ amount: 10 }]);
      expect(asked.data.cart.credit_lines[0]).not.toHaveProperty("metadata");
      const own = await api.get(`/store/carts/${cart.id}`, { headers });
      expect(own.data.cart.metadata).toMatchObject({ note: "Call before delivery" });
      const again = await api.post(`/store/carts/${cart.id}/complete`, {}, { headers });
      expect(again.data).toMatchObject({ type: "order", order: { id: order.id } });
      expect(again.data.order_token).toBeTruthy();

      // A name or an address line that nobody has is refused, for the account too.
      for (const [path, change] of [
        ["/store/customers/me", { first_name: "a".repeat(201) }],
        ["/store/customers/me/addresses", { ...address, address_1: "a".repeat(301) }],
      ] as const) {
        const long = await api.post(path, change, { headers, ...ok });
        expect([long.status, long.data.message]).toEqual([
          400,
          expect.stringMatching(/can have at most [23]00 characters/),
        ]);
      }

      // A credit line shows its amount.
      const credited = await api.get(`/store/orders/${order.id}?fields=*credit_lines`, { headers });
      expect(credited.data.order.credit_lines).toMatchObject([{ amount: 100 }]);

      // Amounts and quantities are plain numbers, on a completed cart and on the customer's order.
      const read = await api.get(`/store/orders/${order.id}`, { headers });
      const amounts = ["total", "subtotal", "item_total", "shipping_total", "discount_total"];
      for (const answer of [order, again.data.order, read.data.order]) {
        expect(amounts.map((k) => typeof answer[k])).toEqual(amounts.map(() => "number"));
        expect(answer.total).toBe(
          answer.item_total + answer.shipping_total - (answer.credit_line_total ?? 0),
        );
        expect(answer.items[0]).toMatchObject({ quantity: 1, unit_price: 5000 });
      }
    });
  },
});
