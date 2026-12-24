import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import {
  ContainerRegistrationKeys,
  generateJwtToken,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils";
import { createOrderWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

const encodeAt = (path: string, word: string) =>
  path.replace(word, `%${word.charCodeAt(0).toString(16)}${word.slice(1)}`);

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    it("closed store order routes answer not found; reading an order works", async () => {
      resetRateLimits();
      const container = getContainer();
      const seeded = await seedStore(container, client!);
      const guest = { "x-publishable-api-key": seeded.publishableKey };
      const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
      const signedIn = async (email: string) => {
        const customer = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email, has_account: true });
        const login = await container.resolve(Modules.AUTH).createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: email }],
          app_metadata: { customer_id: customer.id },
        });
        const token = generateJwtToken(
          {
            actor_id: customer.id,
            actor_type: "customer",
            auth_identity_id: login.id,
            app_metadata: { customer_id: customer.id },
          },
          { secret: http.jwtSecret, expiresIn: "1h" },
        );
        return { id: customer.id, headers: { ...guest, authorization: `Bearer ${token}` } };
      };
      const buyer = await signedIn("buyer@example.test");
      const other = await signedIn("other@example.test");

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
      const { result: order } = await createOrderWorkflow(container).run({
        input: {
          region_id: seeded.regionId,
          sales_channel_id: seeded.salesChannelId,
          currency_code: "bdt",
          customer_id: buyer.id,
          email: "buyer@example.test",
          items: [
            {
              variant_id: product!.variants[0]!.id,
              title: "Camera",
              quantity: 1,
              unit_price: 5000,
            },
          ],
        },
      });
      const items = order.items!.map((i) => ({ id: i.id, quantity: 1 }));

      const routes: [string, string, object][] = [
        [`/store/orders/${order.id}/transfer/request`, "request", {}],
        [`/store/orders/${order.id}/transfer/accept`, "accept", { token: "x" }],
        [`/store/orders/${order.id}/transfer/decline`, "decline", { token: "x" }],
        [`/store/orders/${order.id}/transfer/cancel`, "cancel", {}],
        [
          "/store/returns",
          "returns",
          { order_id: order.id, items, return_shipping: { option_id: "so_x" } },
        ],
      ];
      const answers: [string, string, number][] = [];
      for (const [path, word, body] of routes) {
        const upper = path.replace("/store/", "/STORE/").replace(word, word.toUpperCase());
        const spellings = [
          path,
          `${path}/`,
          `${path}?fields=id`,
          upper,
          `${upper}/`,
          encodeAt(path, word),
          encodeAt(path, "transfer"),
          encodeAt(path, "store"),
        ];
        for (const url of spellings) {
          for (const [who, headers] of [
            ["guest", guest],
            ["buyer", buyer.headers],
            ["other", other.headers],
          ] as const) {
            const res = await api.post(url, body, { headers, ...ok });
            answers.push([who, url, res.status]);
          }
        }
      }
      expect(answers.filter(([, , status]) => status !== 404)).toEqual([]);

      const query = container.resolve(ContainerRegistrationKeys.QUERY);
      for (const entity of ["order_change", "return"]) {
        const { data } = await query.graph({
          entity,
          fields: ["id"],
          filters: { order_id: order.id },
        });
        expect([entity, data]).toEqual([entity, []]);
      }
      for (const path of ["", "/tracking"]) {
        const res = await api.get(`/store/orders/${order.id}${path}`, {
          headers: buyer.headers,
          ...ok,
        });
        expect([path, res.status, res.data.order.id]).toEqual([path, 200, order.id]);
      }
    });
  },
});
