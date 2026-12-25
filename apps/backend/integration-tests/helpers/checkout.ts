import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "./clients";

type Api = {
  post: (path: string, body: object, config: object) => Promise<{ data: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const [client] = loadAllClients();

type Staff = { headers: object };
type Answers = {
  get: (path: string, config: object) => Promise<{ data: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any
  post: (path: string, body: object, config: object) => Promise<{ status: number; data: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

/**
 * Staff record money on a cash on delivery order that is not delivered (issue 1921): `amount`, or
 * all that is open. Resolves with the server's answer, also when it refuses.
 */
export async function recordAdvance(api: Answers, id: string, staff: Staff, amount?: number) {
  const opts = { headers: staff.headers, validateStatus: () => true };
  const { data } = await api.get(`/admin/orders/${id}/advance`, opts);
  const open = data.advance?.open || 1;
  return api.post(`/admin/orders/${id}/advance`, { amount: amount ?? open, open }, opts);
}

/**
 * Places an order through the Store API like the storefront does: seeded store, one product,
 * a shipping option by code (delivery-dhaka / store-pickup) and a payment provider. Test data
 * only (example.test addresses).
 */
export async function placeOrder(
  api: Api,
  container: MedusaContainer,
  {
    option,
    provider,
    locale = "en",
    authorization,
    email = "shopper@example.test",
    variantId,
    quantity = 1,
    seed = client!,
    address = {},
    note,
  }: {
    option: string;
    provider: string;
    locale?: string;
    authorization?: string;
    /** null = a guest who gives a mobile number only. */
    email?: string | null;
    /** Order this variant instead of the helper's own test product. */
    variantId?: string;
    quantity?: number;
    /** The client the store is seeded with; the first one in clients/ when not given. */
    seed?: NonNullable<typeof client>;
    /** Fields of the delivery address that differ from the helper's own. */
    address?: Record<string, string>;
    /** The checkout note. */
    note?: string;
  },
) {
  const seeded = await seedStore(container, seed);
  const {
    result: [product],
  } = await createProductsWorkflow(container).run({
    input: {
      products: [
        {
          title: `Test camera ${Date.now()}`,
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
  // With `authorization` (a customer token) the order belongs to that customer.
  const headers = {
    "x-publishable-api-key": seeded.publishableKey,
    ...(authorization && { authorization }),
  };
  const {
    data: { cart },
  } = await api.post(
    "/store/carts",
    {
      region_id: seeded.regionId,
      ...(email && { email }),
      metadata: { locale, ...(note && { note }) },
      shipping_address: {
        first_name: "Test",
        last_name: "Shopper",
        address_1: "Road 1",
        city: "Dhaka",
        country_code: "bd",
        phone: "01700000000",
        ...address,
      },
      items: [{ variant_id: variantId ?? product!.variants[0]!.id, quantity }],
    },
    { headers },
  );
  const options = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingOptions({}, { relations: ["type"] });
  const shippingOption = options.find((o) => o.type.code === option)!;
  await api.post(
    `/store/carts/${cart.id}/shipping-methods`,
    { option_id: shippingOption.id },
    { headers },
  );
  const {
    data: { payment_collection },
  } = await api.post("/store/payment-collections", { cart_id: cart.id }, { headers });
  await api.post(
    `/store/payment-collections/${payment_collection.id}/payment-sessions`,
    { provider_id: provider },
    { headers },
  );
  const res = await api.post(`/store/carts/${cart.id}/complete`, {}, { headers });
  if (res.data.type !== "order") throw new Error(`checkout failed: ${JSON.stringify(res.data)}`);
  return {
    order: res.data.order as { id: string; display_id: number },
    /** Opens GET /store/orders/:id for a guest (header x-order-token, security review L3). */
    orderToken: res.data.order_token as string,
    seeded,
    headers,
  };
}
