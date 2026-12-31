import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "./clients";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Api = {
  get: (path: string, config?: object) => Promise<{ status: number; data: any }>;
  post: (path: string, body?: object, config?: object) => Promise<{ status: number; data: any }>;
};

const [client] = loadAllClients();

/**
 * A seeded store and a cart with one ৳5,000 product and a delivery method, driven step by step
 * like the storefront does for an online gateway: start the payment, come back, complete.
 */
export async function gatewayCart(api: Api, container: MedusaContainer, option = DELIVERY_DHAKA) {
  const seeded = await seedStore(container, client!);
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
  const headers = { "x-publishable-api-key": seeded.publishableKey };
  const created = await api.post(
    "/store/carts",
    {
      region_id: seeded.regionId,
      email: "shopper@example.test",
      shipping_address: {
        first_name: "Test",
        last_name: "Shopper",
        address_1: "Road 1",
        city: "Dhaka",
        country_code: "bd",
        phone: "01700000000",
      },
      items: [{ variant_id: product!.variants[0]!.id, quantity: 1 }],
    },
    { headers },
  );
  const cartId: string = created.data.cart.id;
  const options = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingOptions({}, { relations: ["type"] });
  const {
    data: { cart },
  } = await api.post(
    `/store/carts/${cartId}/shipping-methods`,
    { option_id: options.find((o) => o.type.code === option)!.id },
    { headers },
  );
  const {
    data: { payment_collection },
  } = await api.post("/store/payment-collections", { cart_id: cartId }, { headers });
  const query = container.resolve(ContainerRegistrationKeys.QUERY);

  return {
    cartId,
    headers,
    variantId: product!.variants[0]!.id,
    locationId: seeded.locationIds[0]!,
    /** "5060.00": what the gateway must be asked for. */
    total: Number(cart.total).toFixed(2),
    /** The codes of the payment methods the payment step shows. */
    methods: async () =>
      (
        (await api.get(`/store/carts/${cartId}/payment-methods`, { headers })).data
          .payment_methods as { code: string }[]
      ).map((m) => m.code),
    startPayment: (provider_id: string, data?: object) =>
      api.post(
        `/store/payment-collections/${payment_collection.id}/payment-sessions`,
        { provider_id, ...(data && { data }) },
        { headers, validateStatus: () => true },
      ),
    /** The order, or "refused": Medusa answers 400 while the payment is not authorized. */
    complete: async () => {
      const res = await api.post(
        `/store/carts/${cartId}/complete`,
        {},
        { headers, validateStatus: () => true },
      );
      return res.status === 200 && res.data.type === "order"
        ? { type: "order" as const, order: res.data.order as { id: string } }
        : { type: "refused" as const, order: undefined };
    },
    /** "Cancel payment" (issue 1887): `cancelled`, `paid`, `ordered` or `unknown`. */
    cancel: async (): Promise<string> =>
      (await api.post(`/store/carts/${cartId}/cancel-payment`, {}, { headers })).data.status,
    session: async () => {
      const { data } = await query.graph({
        entity: "payment_session",
        fields: ["id", "status", "data", "provider_id"],
        filters: { payment_collection_id: payment_collection.id },
      });
      return data[0] as {
        id: string;
        status: string;
        provider_id: string;
        data: Record<string, any>;
      };
    },
    /** What the shop asks before it offers the link to pay: `open`, `settled` or `unknown`. */
    ask: async (): Promise<string> =>
      (await api.get(`/store/carts/${cartId}/open-payment`, { headers })).data.status,
  };
}

/** An order's payments with their captures and refunds. */
export async function orderPayments(container: MedusaContainer, orderId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "payment_collections.payments.*",
      "payment_collections.payments.captures.*",
      "payment_collections.payments.refunds.*",
    ],
    filters: { id: orderId },
  });
  return ((data[0] as any)?.payment_collections?.[0]?.payments ?? []) as any[];
}
