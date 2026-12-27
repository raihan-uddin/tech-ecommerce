import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { resetBkashTokens } from "../../src/lib/payments/bkash";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { ipnSignature } from "../../src/lib/payments/sslcommerz";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  seedStore,
} from "../../src/lib/seed-store";
import { loadAllClients } from "./clients";
import { staffUser } from "./staff";

// The shop, the carts and the two gateways of the online-payments*.spec.ts files (#491, #494, #500,
// #506). Both gateways are mocked from their docs (SSLCOMMERZ v4, bKash tokenised checkout v2): no
// request leaves the test.

export const SSL = "https://sandbox.sslcommerz.com";
export const BKASH = "https://tokenized.sandbox.bka.sh/v2/tokenized-checkout";
export const SSL_PROVIDER = "pp_sslcommerz_default";
export const BKASH_PROVIDER = "pp_bkash_default";

// Obviously fake values, built at run time; no real key is ever used in tests.
export const fake = (name: string) => ["test", name, "0".repeat(8)].join("-");
export const SSL_KEYS = { store_id: fake("store"), store_password: fake("storepw") };
export const BKASH_KEYS = {
  username: fake("user"),
  password: fake("pw"),
  app_key: fake("appkey"),
  app_secret: fake("appsecret"),
};

type SslRow = { status: string; amount: string; currency?: string; risk?: string };

/** Both gateways as the docs describe them; the test decides what each payment did. */
function mockGateways() {
  const realFetch = global.fetch;
  const gw = {
    down: false,
    /** So many of the next questions get no answer. */
    unanswered: 0,
    /** Goes down when it is asked to take the money. */
    downAtExecute: false,
    /** Takes the money when it is asked to, but the answer gets lost, and it stays away. */
    loseExecute: false,
    /** SSLCOMMERZ's transaction query answers only after this. */
    slow: null as Promise<void> | null,
    requests: [] as { url: string; body: string; headers: Record<string, string> }[],
    /** SSLCOMMERZ: what the transaction query answers per tran_id. */
    sslRows: new Map<string, SslRow[]>(),
    /** bKash: payments by id. */
    bkash: new Map<string, { amount: string; approved: boolean; executed: number }>(),
    grants: 0,
  };
  const json = (body: object) => new Response(JSON.stringify(body), { status: 200 });

  jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (!url.startsWith(SSL) && !url.startsWith(BKASH)) return realFetch(input, init);
    if (gw.downAtExecute && url.endsWith("/payment/execute")) gw.down = true;
    if (gw.down || gw.unanswered-- > 0) throw new TypeError("fetch failed");
    const body = String(init?.body ?? "");
    gw.requests.push({ url, body, headers: (init?.headers ?? {}) as Record<string, string> });

    if (url === `${SSL}/gwprocess/v4/api.php`) {
      const form = new URLSearchParams(body);
      if (form.get("store_passwd") !== SSL_KEYS.store_password) {
        return json({ status: "FAILED", failedreason: "Store Credential Error" });
      }
      return json({
        status: "SUCCESS",
        failedreason: "",
        sessionkey: "S".repeat(32),
        GatewayPageURL: `${SSL}/EasyCheckOut/test${form.get("tran_id")}`,
      });
    }
    if (url.startsWith(`${SSL}/validator/api/merchantTransIDvalidationAPI.php`)) {
      if (gw.slow) await gw.slow;
      const tranId = new URL(url).searchParams.get("tran_id")!;
      const rows = gw.sslRows.get(tranId) ?? [{ status: "PROCESSING", amount: "0" }];
      return json({
        APIConnect: "DONE",
        no_of_trans_found: rows.length,
        element: rows.map((r) => ({
          tran_id: tranId,
          val_id: `val-${tranId}`,
          bank_tran_id: `bank-${tranId}`,
          status: r.status,
          amount: r.amount,
          currency_amount: r.amount,
          currency_type: r.currency ?? "BDT",
          currency: r.currency ?? "BDT",
          card_type: "VISA-Test Bank",
          card_no: "432155******3964",
          risk_level: r.risk ?? "0",
        })),
      });
    }

    if (url === `${BKASH}/auth/grant-token`) {
      gw.grants++;
      return json({
        statusCode: "0000",
        token_type: "Bearer",
        id_token: fake("id-token"),
        expires_in: 3600,
      });
    }
    const { paymentId, amount } = JSON.parse(body) as { paymentId?: string; amount?: string };
    if (url === `${BKASH}/payment/create`) {
      const id = `TR0011${gw.bkash.size}${Date.now()}`;
      gw.bkash.set(id, { amount: amount!, approved: false, executed: 0 });
      return json({
        paymentId: id,
        bkashURL: `https://sandbox.payment.bkash.com/?paymentId=${id}&mode=0011`,
        transactionStatus: "Initiated",
        amount,
        currency: "BDT",
      });
    }
    const payment = gw.bkash.get(paymentId!);
    if (!payment) return json({ externalCode: "2002", errorMessageEn: "Invalid Payment ID" });
    if (url === `${BKASH}/payment/execute`) {
      if (++payment.executed > 1) {
        return json({
          externalCode: "2062",
          errorMessageEn: "The payment has already been completed",
        });
      }
      if (!payment.approved)
        return json({ externalCode: "2056", errorMessageEn: "Invalid Payment State" });
      if (gw.loseExecute) {
        gw.loseExecute = false;
        gw.down = true;
        throw new TypeError("fetch failed");
      }
      return json({
        paymentId,
        trxId: "TRX1",
        transactionStatus: "Completed",
        amount: payment.amount,
      });
    }
    // Query Payment
    const done = payment.approved && payment.executed > 0;
    return json({
      paymentId,
      transactionStatus: done ? "Completed" : "Initiated",
      amount: payment.amount,
      currency: "BDT",
      payerAccount: "01700000001",
      ...(done && { trxId: "TRX1" }),
    });
  });
  return gw;
}

export const clients = loadAllClients();

type Options = Pick<
  Parameters<Parameters<typeof medusaIntegrationTestRunner>[0]["testSuite"]>[0],
  "api" | "getContainer"
>;
export type OnlinePaymentShop = ReturnType<ReturnType<typeof onlinePaymentShop>["now"]>;

/** Call it in the spec's `describe`: before each test it starts the gateways' mocks and the staff. */
export function onlinePaymentShop({ api, getContainer }: Options) {
  let gw: ReturnType<typeof mockGateways>;
  let container: MedusaContainer;
  let owner: { authorization: string };
  /** Every warning and error the backend logged in this test. */
  let logged: () => string[];

  beforeEach(async () => {
    container = getContainer();
    gw = mockGateways();
    resetBkashTokens();
    resetRateLimits();
    const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
    const spies = [jest.spyOn(logger, "error"), jest.spyOn(logger, "warn")];
    logged = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0])));
    await seedRoles(container);
    owner = (await staffUser(container, "owner")).headers;
  });
  afterEach(() => jest.restoreAllMocks());

  const save = (slug: string, values: Record<string, string>, headers: object = owner) =>
    api.post(`/admin/integrations/${slug}`, { values }, { headers, validateStatus: () => true });
  /** The owner switches a gateway on in an installed (seeded) store. */
  const switchOn = async (slug: string, keys: Record<string, string>) => {
    await seedStore(container, clients[0]!);
    const res = await save(slug, { enabled: "on", mode: "sandbox", ...keys });
    expect(res.status).toBe(200);
  };

  /** A seeded store and a cart with one product and a shipping method, like the storefront. */
  async function openCart(
    option = DELIVERY_DHAKA,
    client = clients[0]!,
    signedIn: { authorization?: string } = {},
    /** Of another cart's product; else a new product. */
    sameVariant?: string,
    /** The quantity of each line of the one product, or one piece of another variant (its id). */
    lines: (number | string)[] = [1],
  ) {
    const seeded = await seedStore(container, client);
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
    const store = { "x-publishable-api-key": seeded.publishableKey };
    const headers = { ...store, ...signedIn };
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
        items: lines.map((of, line) => ({
          variant_id: typeof of === "string" ? of : (sameVariant ?? product!.variants[0]!.id),
          quantity: typeof of === "string" ? 1 : of,
          ...(line && { metadata: { line } }),
        })),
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

    const methods = async () =>
      (await api.get(`/store/carts/${cartId}/payment-methods`, { headers })).data;
    const startPayment = (provider_id: string, data?: object) =>
      api.post(
        `/store/payment-collections/${payment_collection.id}/payment-sessions`,
        { provider_id, ...(data && { data }) },
        { headers, validateStatus: () => true },
      );
    /** The order, or "refused": Medusa answers 400 while the payment is not authorized. */
    const complete = async () => {
      const res = await api.post(
        `/store/carts/${cartId}/complete`,
        {},
        { headers, validateStatus: () => true },
      );
      return res.status === 200 && res.data.type === "order"
        ? { ...(res.data as { type: "order"; order: { id: string } }), error: undefined }
        : { type: "refused" as const, order: undefined, error: res.data };
    };
    /** "Cancel payment" (issue 1887): `cancelled`, `paid` or `unknown`. */
    const cancel = async () =>
      (await api.post(`/store/carts/${cartId}/cancel-payment`, {}, { headers })).data.status;
    const session = async () => {
      const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "payment_session",
        fields: ["id", "status", "data", "provider_id"],
        filters: { payment_collection_id: payment_collection.id },
      });
      return data[0] as { id: string; status: string; data: Record<string, string> };
    };
    /** What the shop asks before it offers the link to pay. */
    const ask = async () =>
      (await api.get(`/store/carts/${cartId}/open-payment`, { headers })).data.status as string;
    return {
      cartId,
      collectionId: payment_collection.id as string,
      store,
      headers,
      variantId: product!.variants[0]!.id,
      locationId: seeded.locationIds[0]!,
      total: Number(cart.total).toFixed(2),
      methods,
      startPayment,
      complete,
      cancel,
      ask,
      session,
    };
  }

  const orderPayment = async (orderId: string) => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: ["payment_collections.payments.*", "payment_collections.payments.captures.*"],
      filters: { id: orderId },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return ((data[0] as any)?.payment_collections?.[0]?.payments ?? []) as any[];
  };

  // Names and districts from Admin → Payments (#494): the defaults, nothing saved (no logo, issue 1115).
  const cod = {
    provider_id: COD_PROVIDER,
    code: "cod",
    name: "Cash on Delivery",
    districts: [],
    fee_percent: 0,
    logo: null,
  };
  const showroom = {
    provider_id: SHOWROOM_PROVIDER,
    code: "showroom",
    name: "Pay at showroom",
    districts: [],
    fee_percent: 0,
    logo: null,
  };
  const ssl = {
    provider_id: SSL_PROVIDER,
    code: "sslcommerz",
    name: "Card, mobile banking or net banking",
    districts: [],
    fee_percent: 0,
    logo: null,
  };
  const bkash = {
    provider_id: BKASH_PROVIDER,
    code: "bkash",
    name: "bKash",
    districts: [],
    fee_percent: 0,
    logo: null,
  };

  /** The cart's product becomes a tracked one with `stocked` at the shop's location. */
  const trackStock = async (
    cart: { variantId: string; locationId: string },
    stocked_quantity: number,
    sku = "TRACKED",
  ) => {
    const inventory = container.resolve(Modules.INVENTORY);
    const [item] = await inventory.createInventoryItems([{ sku }]);
    await inventory.createInventoryLevels([
      { inventory_item_id: item!.id, location_id: cart.locationId, stocked_quantity },
    ]);
    await container.resolve(ContainerRegistrationKeys.LINK).create({
      [Modules.PRODUCT]: { variant_id: cart.variantId },
      [Modules.INVENTORY]: { inventory_item_id: item!.id },
      data: { required_quantity: 1 },
    });
    await container
      .resolve(Modules.PRODUCT)
      .updateProductVariants(cart.variantId, { manage_inventory: true });
    return (stocked: number) =>
      inventory.updateInventoryLevels([
        {
          inventory_item_id: item!.id,
          location_id: cart.locationId,
          stocked_quantity: stocked,
        },
      ]);
  };
  const paidWithoutStock = () =>
    container
      .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
      .listAuditEntries({ action: "order.paid_without_stock" });

  // Signed like SSLCOMMERZ signs it: an unsigned IPN is dropped before anything is asked.
  const ipn = (fields: Record<string, string>, provider = "sslcommerz_default") => {
    const signed: Record<string, string> = {
      ...fields,
      store_id: SSL_KEYS.store_id,
      verify_key: "status,store_id,tran_id",
    };
    signed.verify_sign = ipnSignature(signed, SSL_KEYS.store_password);
    return api.post(`/hooks/payment/${provider}`, new URLSearchParams(signed).toString(), {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      validateStatus: () => true,
    });
  };
  const orderOf = async (cartId: string) => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order_cart",
      fields: ["order_id"],
      filters: { cart_id: cartId },
    });
    return (data[0] as { order_id?: string } | undefined)?.order_id;
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /**
   * Medusa handles a webhook a few seconds after it arrives, and creates the order
   * before it authorizes the payment (the order is undone when that fails). So "placed"
   * is an order with a captured payment, and "not placed" is checked after it settled.
   */
  const paidOrder = async (cartId: string) => {
    for (const end = Date.now() + 30_000; Date.now() < end; await sleep(500)) {
      const orderId = await orderOf(cartId);
      if (orderId && (await orderPayment(orderId))[0]?.captured_at) return orderId;
    }
    return undefined;
  };

  return {
    /** What this test has: read it in a `beforeEach`. */
    now: () => ({ gw, container, owner, logged }),
    save,
    switchOn,
    openCart,
    orderPayment,
    cod,
    showroom,
    ssl,
    bkash,
    trackStock,
    paidWithoutStock,
    ipn,
    orderOf,
    sleep,
    paidOrder,
  };
}
