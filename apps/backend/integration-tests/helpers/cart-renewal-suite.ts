import type { IPaymentModuleService, MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  Modules,
  PaymentSessionStatus,
  ProductStatus,
} from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { GATEWAYS } from "../../src/lib/payments/gateways";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "./clients";
import { newCustomer } from "./customer";

const [client] = loadAllClients();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = { status: number; data: any };
const ADDRESS = {
  first_name: "Test",
  last_name: "Shopper",
  address_1: "House 1, Road 1",
  city: "Dhaka",
  country_code: "bd",
  phone: "01711111111",
};

/**
 * Renewing a customer's cart and a checkout of the same cart (issue 2156): the same tests on
 * Medusa's in-memory lock (cart-renewal.spec.ts) and on the Redis lock production uses
 * (cart-renewal-redis.spec.ts).
 */
export function cartRenewalSuite(
  api: Parameters<typeof newCustomer>[0],
  getContainer: () => MedusaContainer,
) {
  let container: MedusaContainer;
  let store: Record<string, string>;

  beforeEach(() => {
    resetRateLimits();
    container = getContainer();
  });
  afterEach(() => jest.restoreAllMocks());

  /** A signed-in customer's cart, complete but for the last step. */
  async function readyCart() {
    const seeded = await seedStore(container, client!);
    store = { "x-publishable-api-key": seeded.publishableKey };
    const { result } = await createProductsWorkflow(container).run({
      input: {
        products: [
          {
            title: "Test camera",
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
    const { headers } = await newCustomer(api, store, "owner@example.test");
    const { data } = await api.post(
      "/store/carts",
      {
        region_id: seeded.regionId,
        shipping_address: ADDRESS,
        items: [{ variant_id: result[0]!.variants[0]!.id, quantity: 1 }],
      },
      { headers },
    );
    const id = data.cart.id as string;
    const options = await container
      .resolve(Modules.FULFILLMENT)
      .listShippingOptions({}, { relations: ["type"] });
    await api.post(
      `/store/carts/${id}/shipping-methods`,
      { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
      { headers },
    );
    const paying = await api.post("/store/payment-collections", { cart_id: id }, { headers });
    await api.post(
      `/store/payment-collections/${paying.data.payment_collection.id}/payment-sessions`,
      { provider_id: COD_PROVIDER },
      { headers },
    );
    const post = (path: string, as: Record<string, string>) =>
      api.post(
        `/store/carts/${id}${path}`,
        {},
        { headers: as, validateStatus: () => true },
      ) as Promise<Answer>;
    return {
      id,
      complete: () => post("/complete", headers),
      renew: () => post("/renew", store),
      renewOwn: () => post("/renew", headers),
    };
  }

  /** The next order stops while it is being made, with its checkout holding the cart. */
  function holdOrder() {
    const orders = container.resolve(Modules.ORDER);
    const create = orders.createOrders.bind(orders) as (...args: unknown[]) => Promise<never>;
    let release!: () => void;
    const until = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const reached = new Promise<void>((r) => (started = r));
    jest.spyOn(orders, "createOrders").mockImplementation((async (...args: unknown[]) => {
      started();
      await until;
      return create(...args);
    }) as never);
    return { reached, release };
  }

  const counts = async () => [
    (await container.resolve(Modules.ORDER).listOrders({})).length,
    (await container.resolve(Modules.CART).listCarts({}, { select: ["id"] })).length,
  ];

  it("while the order is being placed: the renewal waits, then there is one order and no copy", async () => {
    const cart = await readyCart();
    const order = holdOrder();
    const placing = cart.complete();
    await order.reached;
    let answered = false;
    const renewing = cart.renew().finally(() => (answered = true));
    await new Promise((r) => setTimeout(r, 1_500));
    expect(answered).toBe(false);
    order.release();
    expect((await placing).data.type).toBe("order");
    expect((await renewing).status).toBe(404);
    expect(await counts()).toEqual([1, 1]);
  });

  it("the order takes longer than the wait: busy, no copy; the customer's own cart does not wait", async () => {
    const cart = await readyCart();
    const order = holdOrder();
    const placing = cart.complete();
    await order.reached;
    const busy = await cart.renew();
    expect([busy.status, busy.data.type, busy.data.code]).toEqual([409, "conflict", "cart_busy"]);
    expect((await cart.renewOwn()).data.cart_id).toBe(cart.id);
    order.release();
    expect((await placing).data.type).toBe("order");
    expect(await counts()).toEqual([1, 1]);
  });

  it("an order request that comes after the copy: refused, so there is no second order", async () => {
    const cart = await readyCart();
    expect((await cart.renew()).status).toBe(200);
    const late = await cart.complete();
    expect([late.status, late.data.type]).toEqual([400, "not_allowed"]);
    expect(await counts()).toEqual([0, 2]);
    // A customer who has only the old cart, on another device: a minute later they can order it.
    const now = Date.now;
    jest.spyOn(Date, "now").mockImplementation(() => now() + 61_000);
    expect((await cart.complete()).data.type).toBe("order");
    expect((await counts())[0]).toBe(1);
  });

  describe("a gateway payment started 61 minutes ago: the renewal completes the cart itself", () => {
    async function oldPayment(status: PaymentSessionStatus) {
      const cart = await readyCart();
      const { provider_id } = GATEWAYS.find((g) => g.slug === "sslcommerz")!;
      // As saving the gateway's keys does; without it Medusa refuses the order.
      const [region] = await container.resolve(Modules.REGION).listRegions();
      await container.resolve(ContainerRegistrationKeys.LINK).create({
        [Modules.REGION]: { region_id: region!.id },
        [Modules.PAYMENT]: { payment_provider_id: provider_id },
      });
      await container
        .resolve(ContainerRegistrationKeys.PG_CONNECTION)
        .raw(
          "update payment_session set provider_id = ?, created_at = now() - interval '61 minutes'",
          [provider_id],
        );
      const { paymentProviderService_: providers } = container.resolve(
        Modules.PAYMENT,
      ) as unknown as IPaymentModuleService & {
        paymentProviderService_: Record<"authorizePayment" | "getStatus", () => Promise<object>>;
      };
      const answer = async () => ({ status, data: {} });
      jest.spyOn(providers, "authorizePayment").mockImplementation(answer);
      jest.spyOn(providers, "getStatus").mockImplementation(answer);
      return cart;
    }
    // Its own lock would hold it for 5 seconds, then answer "busy".
    const timed = async (work: Promise<Answer>) => {
      const start = Date.now();
      return { res: await work, ms: Date.now() - start };
    };

    it("paid: it is the customer's order, and there is no copy", async () => {
      const cart = await oldPayment(PaymentSessionStatus.AUTHORIZED);
      const { res, ms } = await timed(cart.renew());
      expect([res.status, res.data.code]).toEqual([409, "cart_paid"]);
      expect(ms).toBeLessThan(5_000);
      expect(await counts()).toEqual([1, 1]);
    });

    it("not paid: a new cart", async () => {
      const cart = await oldPayment(PaymentSessionStatus.PENDING);
      const { res, ms } = await timed(cart.renew());
      expect([res.status, res.data.skipped]).toEqual([200, 0]);
      expect(ms).toBeLessThan(5_000);
      expect(await counts()).toEqual([0, 2]);
    });
  });
}
