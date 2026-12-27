import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow, refreshCartItemsWorkflow } from "@medusajs/medusa/core-flows";
import { resetBkashTokens } from "../../src/lib/payments/bkash";
import { noteExecute } from "../../src/lib/payments/execute-note";
import { refuseShortOrder } from "../../src/lib/payments/short-order";
import {
  dropKeptDiscounts,
  keepDiscounts,
  repairKeptDiscounts,
} from "../../src/lib/payments/kept-discount";
import { tellRefundNeeded } from "../../src/lib/payments/refund-needed";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import orderLineLocations from "../../src/subscribers/order-line-locations";
import orderPaidWithoutStock from "../../src/subscribers/order-paid-without-stock";
import { ipnSignature } from "../../src/lib/payments/sslcommerz";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { inTurn } from "../../src/lib/cart-owner";
import { reopenFailedPayment } from "../../src/lib/payments/failed-payment";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
  seedStore,
} from "../../src/lib/seed-store";
import { INTEGRATIONS_MODULE } from "../../src/modules/integrations";
import type IntegrationsModuleService from "../../src/modules/integrations/service";
import { loadAllClients } from "../helpers/clients";
import { newCustomer } from "../helpers/customer";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Online gateways (#491, #494, #500, #506). Both gateways are mocked from their docs
// (SSLCOMMERZ v4, bKash tokenised checkout v2): no request leaves the test.

const SSL = "https://sandbox.sslcommerz.com";
const BKASH = "https://tokenized.sandbox.bka.sh/v2/tokenized-checkout";
const SSL_PROVIDER = "pp_sslcommerz_default";
const BKASH_PROVIDER = "pp_bkash_default";

// Obviously fake values, built at run time; no real key is ever used in tests.
const fake = (name: string) => ["test", name, "0".repeat(8)].join("-");
const SSL_KEYS = { store_id: fake("store"), store_password: fake("storepw") };
const BKASH_KEYS = {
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

const clients = loadAllClients();

medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    describe("online payment gateways (#491)", () => {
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
        api.post(
          `/admin/integrations/${slug}`,
          { values },
          { headers, validateStatus: () => true },
        );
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
          return data[0] as {
            id: string;
            status: string;
            provider_id: string;
            data: Record<string, string>;
          };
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

      it("a payment session cannot be updated from the store; starting one works", async () => {
        const cart = await openCart();
        const long = "x".repeat(50_000);
        const started = await cart.startPayment(COD_PROVIDER, {
          locale: "bn",
          shopper: { name: long },
          other: long,
        });
        expect(started.status).toBe(200);
        // Only an online gateway's session starts with data.
        expect(JSON.stringify((await cart.session()).data)).not.toMatch(/xxx|locale|shopper|other/);
        const headers = {
          "x-publishable-api-key": started.config.headers["x-publishable-api-key"],
        };
        const before = await cart.session();
        const start = started.config.url!;
        const path = `${start}/${before.id}`;
        const upper = path.replace("/store/", "/STORE/").replace("sessions", "SESSIONS");
        for (const url of [
          path,
          `${path}/`,
          `${path}?fields=id`,
          upper,
          `${upper}/`,
          path.replace("payses_", "%70ayses_"),
          path.replace("payment-sessions", "%70ayment-sessions"),
          path.replace("/store/", "/%73tore/"),
        ]) {
          for (const body of [{ client_data: { any: 1 } }, {}]) {
            const res = await api.post(url, body, { headers, validateStatus: () => true });
            expect([url, body, res.status]).toEqual([url, body, 404]);
          }
        }
        expect((await cart.session()).data).toEqual(before.data);
        for (const url of [start, `${start}/`]) {
          const res = await api.post(url, { provider_id: COD_PROVIDER }, { headers });
          expect([url, res.status]).toEqual([url, 200]);
        }
        expect((await cart.complete()).type).toBe("order");
      });

      describe("switched off (the default)", () => {
        it.each(clients.map((c) => [c.id, c] as const))(
          "%s: checkout offers COD and pay at showroom only, and a gateway cannot be started",
          async (_id, client) => {
            const cart = await openCart(DELIVERY_DHAKA, client);
            expect(await cart.methods()).toEqual({
              shipping: "delivery",
              payment_methods: [cod],
              by_shipping: { delivery: [cod], pickup: [showroom] },
            });
            for (const provider of [SSL_PROVIDER, BKASH_PROVIDER]) {
              expect((await cart.startPayment(provider)).status).toBeGreaterThanOrEqual(400);
            }
            expect(gw.requests).toHaveLength(0);
            expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
            expect((await cart.complete()).type).toBe("order");
          },
        );

        it("keys without the switch, or the switch without keys, change nothing", async () => {
          const cart = await openCart();
          await save("sslcommerz", { mode: "sandbox", ...SSL_KEYS });
          await save("bkash", { enabled: "on", mode: "sandbox" });
          expect((await cart.methods()).by_shipping).toEqual({
            delivery: [cod],
            pickup: [showroom],
          });
          expect((await cart.startPayment(SSL_PROVIDER)).status).toBeGreaterThanOrEqual(400);
          expect((await cart.startPayment(BKASH_PROVIDER)).status).toBeGreaterThanOrEqual(400);
          expect(gw.requests).toHaveLength(0);
        });
      });

      describe("settings", () => {
        it("only the Owner may switch a gateway on; the change is audited without the keys", async () => {
          const manager = (await staffUser(container, "manager")).headers;
          expect((await save("sslcommerz", { enabled: "on" }, manager)).status).toBe(403);

          const saved = await save("sslcommerz", { enabled: "on", mode: "sandbox", ...SSL_KEYS });
          expect(saved.status).toBe(200);
          expect(saved.data.integration).toMatchObject({ slug: "sslcommerz", configured: true });
          expect(JSON.stringify(saved.data)).not.toContain(SSL_KEYS.store_password);

          const entries = await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ entity_id: "sslcommerz" });
          expect(entries).toHaveLength(1);
          expect(entries[0]!.after).toMatchObject({
            enabled: "on",
            mode: "sandbox",
            rotated_fields: ["store_password"],
          });
          expect(JSON.stringify(entries)).not.toContain(SSL_KEYS.store_password);
        });
      });

      describe("SSLCOMMERZ", () => {
        beforeEach(async () => {
          await switchOn("sslcommerz", SSL_KEYS);
        });

        it("is listed after the default method, for delivery and pickup", async () => {
          const delivery = await openCart();
          expect(await delivery.methods()).toMatchObject({
            payment_methods: [cod, ssl],
            by_shipping: { delivery: [cod, ssl], pickup: [showroom, ssl] },
          });
          const pickup = await openCart(STORE_PICKUP);
          expect((await pickup.methods()).payment_methods).toEqual([showroom, ssl]);
        });

        it("an email or a phone number reaches the gateway whole, or the fallback does", async () => {
          const cart = await openCart();
          const sent = async (shopper: object) => {
            expect((await cart.startPayment(SSL_PROVIDER, { shopper })).status).toBe(200);
            const form = new URLSearchParams(
              gw.requests.filter((r) => r.url.endsWith("/gwprocess/v4/api.php")).at(-1)!.body,
            );
            // One open payment per cart (issue 1887).
            expect(await cart.cancel()).toBe("cancelled");
            return [form.get("cus_email"), form.get("cus_phone")];
          };
          const own = ["shopper@example.test", "01700000000"];
          expect(await sent({ email: own[0], phone: own[1] })).toEqual(own);
          const fallback = [expect.stringMatching(/^customer@/), "00000000000"];
          for (const [email, phone] of [
            ["a\0b@example.test", "0170\u00000000000"],
            [`a${"\ud83d"}b@example.test`, `0170${"\ud83d"}000000`],
            [`${"x".repeat(300)}@example.test`, "0".repeat(300)],
          ]) {
            expect(await sent({ email, phone })).toEqual(fallback);
          }
        });

        it("session → paid at the gateway → order captured; a repeat changes nothing", async () => {
          const cart = await openCart();
          const started = await cart.startPayment(SSL_PROVIDER, {
            locale: "bn",
            shopper: { name: "Test Shopper", phone: "01700000000" },
            // A shopper cannot choose the amount or the reference: the server's own are used.
            amount: "1.00",
            ref: "SOMEONEELSE",
            other: "not kept",
          });
          expect(started.status).toBe(200);
          const s = await cart.session();
          const ref = s.id.replace("payses_", "");
          expect(started.data.payment_collection.payment_sessions).toMatchObject([{ id: s.id }]);
          expect(s.data).not.toHaveProperty("other");
          // The browser gets the payment page only.
          expect(started.data.payment_collection.payment_sessions[0].data).toEqual({
            redirect_url: `${SSL}/EasyCheckOut/test${ref}`,
          });
          expect(s.data).toMatchObject({
            ref,
            amount: cart.total,
            redirect_url: `${SSL}/EasyCheckOut/test${ref}`,
            shopper: null,
          });

          const init = new URLSearchParams(gw.requests[0]!.body);
          expect(Object.fromEntries(init)).toMatchObject({
            total_amount: cart.total,
            currency: "BDT",
            tran_id: ref,
            success_url: "http://localhost:3000/bn/checkout/payment/callback",
            fail_url: "http://localhost:3000/bn/checkout/payment/callback",
            cancel_url: "http://localhost:3000/bn/checkout/payment/callback",
            ipn_url: "https://api.shop.test/hooks/payment/sslcommerz_default",
            cus_name: "Test Shopper",
          });

          // Coming back before paying (or opening the return page by hand) places no order.
          const early = await cart.complete();
          expect(early.type).toBe("refused");
          expect((await cart.session()).status).toBe("pending");
          // ... and tells nobody an order was placed (no confirmation email, no staff alert).
          const notifications = container.resolve(Modules.NOTIFICATION);
          await new Promise((r) => setTimeout(r, 1500));
          expect(await notifications.listNotifications({})).toHaveLength(0);

          gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
          const done = await cart.complete();
          expect(done.type).toBe("order");
          for (let i = 0; i < 16 && !(await notifications.listNotifications({})).length; i++) {
            await new Promise((r) => setTimeout(r, 500));
          }
          expect(await notifications.listNotifications({})).toEqual([
            expect.objectContaining({ template: "order-placed" }),
          ]);
          const payments = await orderPayment(done.order!.id);
          expect(payments).toHaveLength(1);
          expect(payments[0]).toMatchObject({
            provider_id: SSL_PROVIDER,
            amount: Number(cart.total),
          });
          expect(payments[0].captured_at).toBeTruthy();
          expect(payments[0].data).toMatchObject({
            val_id: `val-${ref}`,
            bank_tran_id: `bank-${ref}`,
          });
          const shown = await api.post(
            `/store/carts/${cart.cartId}/complete?fields=${encodeURIComponent("*payment_collections.payments")}`,
            {},
            {
              headers: { "x-publishable-api-key": started.config.headers["x-publishable-api-key"] },
            },
          );
          expect(shown.data.order.payment_collections[0].payments).toMatchObject([
            { id: payments[0].id, provider_id: SSL_PROVIDER, data: {} },
          ]);
          expect(JSON.stringify(shown.data)).not.toContain(`val-${ref}`);
          // No card number is kept.
          expect(JSON.stringify(payments)).not.toMatch(/\b432155\b/);

          // Refresh, back button, double callback: the same order, one payment, one capture.
          const again = await cart.complete();
          expect(again).toMatchObject({ type: "order", order: { id: done.order!.id } });
          const after = await orderPayment(done.order!.id);
          expect(after).toHaveLength(1);
          expect(after[0].captures).toHaveLength(1);
        });

        it("failed at the gateway: no order, and the shopper can still pay cash on delivery", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const ref = (await cart.session()).data.ref!;
          gw.sslRows.set(ref, [{ status: "FAILED", amount: cart.total }]);
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");

          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
        });

        it.each([
          ["a smaller amount", { status: "VALID", amount: "10.00" }],
          ["another currency", { status: "VALID", amount: "", currency: "USD" }],
        ])("paid with %s is never accepted", async (_name, row) => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const ref = (await cart.session()).data.ref!;
          gw.sslRows.set(ref, [{ ...row, amount: row.amount || cart.total }]);
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");
        });

        it("gateway timeout: nothing is lost, the payment is confirmed on the next check", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const ref = (await cart.session()).data.ref!;
          gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);

          gw.down = true;
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("pending");

          gw.down = false;
          expect((await cart.complete()).type).toBe("order");
        });

        it("a gateway that does not answer cannot start a payment", async () => {
          const cart = await openCart();
          gw.down = true;
          const res = await cart.startPayment(SSL_PROVIDER);
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect(JSON.stringify(res.data)).not.toContain(SSL_KEYS.store_password);
          expect(await cart.session()).toBeUndefined();
        });

        it("a session dropped while the gateway does not answer is logged; an unpaid one is not", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const unpaid = (await cart.session()).data.ref!;
          expect(await cart.cancel()).toBe("cancelled");
          expect(logged().join("\n")).not.toContain(unpaid);

          await cart.startPayment(SSL_PROVIDER);
          const { id, data } = await cart.session();
          gw.down = true;
          await container.resolve(Modules.PAYMENT).deletePaymentSession(id);
          expect(logged()).toContainEqual(
            expect.stringMatching(
              new RegExp(
                `session closed without an order, reference ${data.ref}: check the merchant`,
              ),
            ),
          );
        });

        describe("marked completed 25 hours ago", () => {
          const old = () =>
            container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
              `update cart set completed_at = now() - interval '25 hours';
                 update payment_session set created_at = now() - interval '25 hours'`,
            );
          const orders = async () =>
            (await container.resolve(Modules.ORDER).listOrders({})).map((o) => o.id);
          const press = async (cart: { cartId: string; headers: object }) => {
            const { status, data } = await api.post(
              `/store/carts/${cart.cartId}/complete`,
              {},
              { headers: cart.headers, validateStatus: () => true },
            );
            return { status, data };
          };
          const PLACED = { status: 409, data: { code: "order_placed" } };

          /** The payment step fails, and so does taking the mark off the cart again. */
          async function withoutOrder(provider: string) {
            await switchOn("sslcommerz", SSL_KEYS);
            const cart = await openCart();
            await cart.startPayment(provider);
            const away = () => Promise.reject(new Error("database away"));
            const carts = container.resolve(Modules.CART);
            jest
              .spyOn(container.resolve(Modules.PAYMENT), "authorizePaymentSession")
              .mockImplementationOnce((() => {
                jest.spyOn(carts, "updateCarts").mockImplementationOnce(away as never);
                return away();
              }) as never);
            expect((await cart.complete()).type).toBe("refused");
            expect(await orders()).toEqual([]);
            expect((await carts.retrieveCart(cart.cartId)).completed_at).toBeTruthy();
            await old();
            return cart;
          }

          it("no order, and paid: completing it places one order", async () => {
            const cart = await withoutOrder(SSL_PROVIDER);
            const ref = (await cart.session()).data.ref!;
            gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
            const both = await Promise.all([press(cart), press(cart)]);
            const [id, ...more] = await orders();
            expect(more).toEqual([]);
            // Medusa refuses a second request while the first one runs.
            const placed = both.filter((r) => r.status === 200);
            expect(placed.length).toBeGreaterThan(0);
            for (const r of placed) expect(r.data).toMatchObject({ type: "order", order: { id } });
            expect(await orderPayment(id!)).toHaveLength(1);
            await old();
            expect(await press(cart)).toMatchObject(PLACED);
            expect(await orders()).toEqual([id]);
          });

          it("no order, and staff decide about the payment: refused, and it stays in their list", async () => {
            const cart = await withoutOrder(SSL_PROVIDER);
            const { ref, amount } = (await cart.session()).data as { ref: string; amount: string };
            gw.sslRows.set(ref, [{ status: "VALID", amount }]);
            const needed = { gateway: "sslcommerz" as const, ref, reference: ref, amount };
            expect(await tellRefundNeeded(needed)).toBe(true);
            expect((await press(cart)).status).not.toBe(200);
            expect(await orders()).toEqual([]);
            const { data } = await api.get("/admin/unsettled-payments", { headers: owner });
            expect(data.notes).toMatchObject([{ kind: "payment_not_saved", reference: ref }]);
          });

          it("no order, and not paid: still no order, and nothing of the cart is shown", async () => {
            const cart = await withoutOrder(SSL_PROVIDER);
            const { data } = await press(cart);
            expect(data).not.toMatchObject({ code: "order_placed" });
            expect(JSON.stringify(data)).not.toMatch(/01700000000|shopper@|Road 1/);
            expect(await orders()).toEqual([]);
            const read = await api.get(`/store/carts/${cart.cartId}`, { headers: cart.headers });
            expect(JSON.stringify(read.data)).not.toMatch(/01700000000|shopper@|Road 1/);
          });

          it("no order, cash on delivery: refused", async () => {
            expect(await press(await withoutOrder(COD_PROVIDER))).toMatchObject(PLACED);
            expect(await orders()).toEqual([]);
          });
        });

        it("a risky payment places the order and warns staff", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const ref = (await cart.session()).data.ref!;
          gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total, risk: "1" }]);
          expect((await cart.complete()).type).toBe("order");
          expect(logged()).toContainEqual(
            expect.stringContaining(`RISKY PAYMENT, check before shipping, reference ${ref}`),
          );
        });

        it("paid, then too little stock for the lines together: the order is still placed, staff are told once (issues 1775, 1795)", async () => {
          const cart = await openCart();
          const line = { variant_id: cart.variantId, quantity: 1, metadata: { gift: "x" } };
          await api.post(`/store/carts/${cart.cartId}/line-items`, line, { headers: cart.headers });
          await cart.startPayment(SSL_PROVIDER);
          // While the shopper pays, the product becomes tracked with 1 left for two lines of 1.
          await trackStock(cart, 1);
          const { ref, amount } = (await cart.session()).data;
          gw.sslRows.set(ref!, [{ status: "VALID", amount: amount! }]);
          // Refusing here would leave money taken with no order.
          const { type, order } = await cart.complete();
          expect(type).toBe("order");
          // The event bus may deliver an event more than once, also at the same moment.
          const again = { event: { data: { id: order!.id } }, container } as never;
          await Promise.all([1, 2, 3].map(() => orderPaidWithoutStock(again)));
          await new Promise((r) => setTimeout(r, 1500));
          const { display_id } = await container.resolve(Modules.ORDER).retrieveOrder(order!.id);
          expect(await paidWithoutStock()).toEqual([
            expect.objectContaining({
              entity_id: order!.id,
              actor_user_id: null,
              after: {
                gateway: "sslcommerz",
                reference: ref,
                amount,
                order: display_id,
                products: [{ title: expect.stringMatching(/^Test camera/), short: 1 }],
              },
            }),
          ]);
        });

        it("a session whose amount is not the cart total never completes the cart", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const s = await cart.session();
          gw.sslRows.set(s.data.ref!, [{ status: "VALID", amount: cart.total }]);
          // Cannot happen through the Store API (Medusa drops the session when the total
          // changes); this is the second lock.
          await container.resolve(Modules.PAYMENT).updatePaymentSession({
            id: s.id,
            amount: Number(cart.total) - 1000,
            currency_code: "bdt",
            data: s.data,
          });
          expect((await cart.complete()).type).toBe("refused");
        });

        it("starting gateway payments is limited per cart; cash on delivery is not", async () => {
          const cart = await openCart();
          for (let i = 0; i < 5; i++) {
            expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
            expect(await cart.cancel()).toBe("cancelled");
          }
          expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(429);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          // Another cart from the same address still has room (30 per address).
          const other = await openCart();
          expect((await other.startPayment(SSL_PROVIDER)).status).toBe(200);
        });

        it("the limit counts the payment collection, however its id is written", async () => {
          const cart = await openCart();
          for (let i = 0; i < 5; i++) {
            expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
            expect(await cart.cancel()).toBe("cancelled");
          }
          for (const path of [
            `/store/payment-collections/${cart.collectionId.replace("_", "%5F")}/payment-sessions`,
            `/store/Payment-Collections/${cart.collectionId}/Payment-Sessions`,
          ]) {
            const res = await api.post(
              path,
              { provider_id: SSL_PROVIDER },
              { headers: cart.headers, validateStatus: () => true },
            );
            expect([path, res.status]).toEqual([path, 429]);
          }
        });

        describe("IPN", () => {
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

          it("places the order when the shopper never comes back, after asking the gateway", async () => {
            const cart = await openCart();
            await cart.startPayment(SSL_PROVIDER);
            const ref = (await cart.session()).data.ref!;
            gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);

            expect((await ipn({ status: "VALID", tran_id: ref, amount: cart.total })).status).toBe(
              200,
            );
            const orderId = await paidOrder(cart.cartId);
            expect(orderId).toBeTruthy();
            expect(await orderPayment(orderId!)).toHaveLength(1);

            // The shopper's own return afterwards finds the same order.
            expect(await cart.complete()).toMatchObject({ type: "order", order: { id: orderId } });
          });

          it("a failed payment that is paid later: the notification places one order (issue 2101)", async () => {
            const cart = await openCart();
            await cart.startPayment(SSL_PROVIDER);
            const ref = (await cart.session()).data.ref!;
            gw.sslRows.set(ref, [{ status: "FAILED", amount: cart.total }]);
            expect((await cart.complete()).type).toBe("refused");
            expect((await cart.session()).status).toBe("error");

            gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
            const paid = { status: "VALID", tran_id: ref, amount: cart.total };
            expect((await ipn(paid)).status).toBe(200);
            const orderId = await paidOrder(cart.cartId);
            expect(orderId).toBeTruthy();
            expect((await ipn(paid)).status).toBe(200);
            await sleep(8_000);
            expect(await orderOf(cart.cartId)).toBe(orderId);
            expect(await orderPayment(orderId!)).toHaveLength(1);
          });

          it.each([-40, 0, 40])(
            "a failed payment, paid: the notification and a new start at the same moment (%i ms) make one order (issue 2101)",
            async (ms) => {
              const cart = await openCart();
              await cart.startPayment(SSL_PROVIDER);
              const ref = (await cart.session()).data.ref!;
              gw.sslRows.set(ref, [{ status: "FAILED", amount: cart.total }]);
              expect((await cart.complete()).type).toBe("refused");
              gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
              const starts = () => gw.requests.filter((r) => r.url.endsWith("api.php")).length;
              const before = starts();
              // Medusa handles the notification itself some seconds after it arrives: a start then,
              // and one at each moment around it.
              const [message, first] = await Promise.all([
                sleep(Math.max(0, -ms)).then(() =>
                  ipn({ status: "VALID", tran_id: ref, amount: cart.total }),
                ),
                sleep(Math.max(0, ms)).then(() => cart.startPayment(SSL_PROVIDER)),
              ]);
              expect([message.status, first.status]).toEqual([200, 409]);
              const orderId = paidOrder(cart.cartId);
              for (let i = 0; i < 12; i++) {
                expect((await cart.startPayment(COD_PROVIDER)).status).toBe(409);
                await sleep(500);
              }
              expect(await orderId).toBeTruthy();
              expect(starts()).toBe(before);
              expect(await orderPayment((await orderId)!)).toHaveLength(1);
            },
          );

          it("a notification waits for the turn of a payment start, and asks again then (issue 2101)", async () => {
            const cart = await openCart();
            await cart.startPayment(SSL_PROVIDER);
            const ref = (await cart.session()).data.ref!;
            gw.sslRows.set(ref, [{ status: "FAILED", amount: cart.total }]);
            expect((await cart.complete()).type).toBe("refused");
            gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
            let free!: () => void;
            const turn = inTurn(container, cart.cartId, () => new Promise<void>((r) => (free = r)));
            await ipn({ status: "VALID", tran_id: ref, amount: cart.total });
            // Handled by now, had it not waited.
            await sleep(8_000);
            expect((await cart.session()).status).toBe("error");
            free();
            await turn;
            expect(await paidOrder(cart.cartId)).toBeTruthy();
          });

          it.each(["cart", "payment"])(
            "a failed payment whose cart has an order (by its %s link): left to staff (issue 2101)",
            async (by) => {
              const cart = await openCart();
              await cart.startPayment(SSL_PROVIDER);
              const ref = (await cart.session()).data.ref!;
              gw.sslRows.set(ref, [{ status: "FAILED", amount: cart.total }]);
              expect((await cart.complete()).type).toBe("refused");

              // The order exists, and the cart is not marked as ordered.
              const other = await openCart();
              await other.startPayment(COD_PROVIDER);
              const orderId = (await other.complete()).order!.id;
              const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
              if (by === "cart") {
                await pg.raw("update order_cart set cart_id = ? where order_id = ?", [
                  cart.cartId,
                  orderId,
                ]);
              } else {
                await pg.raw(
                  `update order_payment_collection set payment_collection_id =
                     (select payment_collection_id from cart_payment_collection where cart_id = ?)
                    where order_id = ?`,
                  [cart.cartId, orderId],
                );
              }
              const orders = async () =>
                (await pg.raw('select count(*)::int as n from "order"')).rows[0].n;
              const before = await orders();

              gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
              const paid = { status: "VALID", tran_id: ref, amount: cart.total };
              expect((await ipn(paid)).status).toBe(200);
              await sleep(8_000);
              expect(await reopenFailedPayment(container, cart.cartId)).toBe(false);
              expect((await cart.session()).status).toBe("error");
              expect(await orders()).toBe(before);
            },
          );

          describe("a coupon is kept for the payment that was started with it (issue 1814)", () => {
            type Cart = Awaited<ReturnType<typeof openCart>>;
            const pg = () => container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
            const rows = async (sql: string, bindings: unknown[] = []) =>
              (await pg().raw(sql, bindings as string[])).rows;
            const marked = async () =>
              Number(
                (
                  await rows(
                    `select (select count(*) from cart_line_item_adjustment
                              where deleted_at is null and code like 'paying:%')
                          + (select count(*) from cart_shipping_method_adjustment
                              where deleted_at is null and code like 'paying:%')
                          + (select count(*) from order_line_item_adjustment
                              where code like 'paying:%')
                          + (select count(*) from order_shipping_method_adjustment
                              where code like 'paying:%') as n`,
                  )
                )[0].n,
              );
            const used = async () =>
              (await rows("select used from promotion where code = 'PAYING10'"))[0].used as number;
            const makeCoupon = async (extra: object = {}) => {
              const res = await api.post(
                "/admin/promotions",
                {
                  code: "PAYING10",
                  type: "standard",
                  status: "active",
                  limit: 1,
                  application_method: {
                    type: "percentage",
                    target_type: "order",
                    allocation: "across",
                    value: 10,
                    currency_code: "bdt",
                  },
                  campaign: {
                    name: "Paying",
                    campaign_identifier: "paying",
                    ends_at: new Date(Date.now() + 86_400_000).toISOString(),
                  },
                  ...extra,
                },
                { headers: owner },
              );
              return res.data.promotion as { id: string; campaign_id: string };
            };
            const read = (cart: Cart) =>
              api.get(`/store/carts/${cart.cartId}`, { headers: cart.headers });
            const withCoupon = async (cart: Cart) => {
              await api.post(
                `/store/carts/${cart.cartId}/coupon`,
                { code: "PAYING10" },
                { headers: cart.headers },
              );
              return cart;
            };
            const start = async (cart: Cart) => {
              expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
              const { ref, amount } = (await cart.session()).data;
              expect(Number(amount)).toBe(Number(cart.total) - 500);
              return { cart, ref: ref!, amount: amount! };
            };
            const paid = (p: { ref: string; amount: string }) =>
              gw.sslRows.set(p.ref, [{ status: "VALID", amount: p.amount }]);
            const end = (promo: { id: string }) =>
              container
                .resolve(Modules.PROMOTION)
                .updatePromotions({ id: promo.id, status: "inactive" });
            const keptEntries = () =>
              container
                .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
                .listAuditEntries({ action: "payment.discount_kept" });
            const NOTE = "coupon had ended, price kept because the payment had started";

            it.each(["set to Inactive", "end date reached", "limit used up"])(
              "%s while the customer pays: one order at the price shown, the use counted once",
              async (how) => {
                const promo = await makeCoupon();
                const p = await start(await withCoupon(await openCart()));
                expect(await marked()).toBe(1);
                expect(JSON.stringify((await read(p.cart)).data)).not.toContain("paying:");
                const promotions = container.resolve(Modules.PROMOTION);
                if (how === "set to Inactive") await end(promo);
                else if (how === "end date reached") {
                  await promotions.updateCampaigns({
                    id: promo.campaign_id,
                    ends_at: new Date(Date.now() - 1000),
                  });
                } else {
                  await promotions.registerUsage([{ code: "PAYING10", amount: 500 }] as never, {
                    customer_id: null,
                    customer_email: null,
                  });
                }
                const before = await used();
                paid(p);

                // The gateway's notification and the customer's return at the same moment.
                const [back] = await Promise.all([
                  p.cart.complete(),
                  ipn({ status: "VALID", tran_id: p.ref, amount: p.amount }),
                ]);
                const orderId = (await paidOrder(p.cart.cartId))!;
                expect(orderId).toBeTruthy();
                if (back.type === "order") expect(back.order!.id).toBe(orderId);
                const again = await api.post(
                  `/store/carts/${p.cart.cartId}/complete`,
                  {},
                  { headers: p.cart.headers },
                );
                expect(again.data.order.id).toBe(orderId);
                expect(await used()).toBe(before + 1);
                expect(await marked()).toBe(0);
                expect(await rows('select id from "order"')).toHaveLength(1);

                // Staff see the coupon, the discount and why it was kept; nobody sees the mark.
                const admin = await api.get(
                  `/admin/orders/${orderId}?fields=total,discount_total,*items.adjustments,*promotions`,
                  { headers: owner },
                );
                expect(admin.data.order).toMatchObject({
                  total: Number(p.amount),
                  discount_total: 500,
                  items: [{ adjustments: [{ code: "PAYING10", amount: 500 }] }],
                  promotions: [{ code: "PAYING10" }],
                });
                const entries = await keptEntries();
                expect(entries).toMatchObject([
                  { entity_id: orderId, after: { codes: "PAYING10", note: NOTE } },
                ]);
                expect(logged().filter((l) => l.includes(NOTE))).toHaveLength(1);
                const mails = await rows("select data from notification");
                for (const seen of [again.data, admin.data, entries, mails, logged()]) {
                  expect(JSON.stringify(seen)).not.toContain("paying:");
                }
              },
            );

            it("still valid: counted once like any order, and nothing special is noted", async () => {
              await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              paid(p);
              expect((await p.cart.complete()).type).toBe("order");
              expect(await used()).toBe(1);
              expect(await marked()).toBe(0);
              expect(await keptEntries()).toHaveLength(0);
            });

            const discount = async (cart: Cart) =>
              Number((await read(cart)).data.cart.discount_total);
            /** As when the customer cancels it to choose something else. */
            const dropPayment = async (cart: Cart) =>
              container.resolve(Modules.PAYMENT).deletePaymentSession((await cart.session()).id);
            /** Every payment that is open now was started so many minutes ago. */
            const minutesLater = (n: number) =>
              pg().raw(`update payment_session set created_at = now() - interval '${n} minutes'`);
            const budget = (type: string, limit: number, attribute?: string) => ({
              limit: undefined,
              campaign: {
                name: "Budget",
                campaign_identifier: "budget",
                budget: { type, limit, ...(attribute && { attribute }) },
                ...(type === "spend" && {
                  budget: { type, limit, currency_code: "bdt" },
                }),
              },
            });

            it.each([
              ["uses of the coupon", { limit: 1 }],
              ["uses in the campaign", budget("usage", 1)],
              ["taka in the campaign", budget("spend", 900)],
              ["uses per email", budget("use_by_attribute", 1, "customer_email")],
            ])(
              "limit on %s: an open payment holds the last use for 30 minutes, and later still gets its price",
              async (_what, limit) => {
                await makeCoupon(limit);
                const first = await start(await withCoupon(await openCart()));
                const other = await withCoupon(await openCart());
                expect(await discount(other)).toBe(500);

                const res = await other.startPayment(SSL_PROVIDER);
                expect([res.status, res.data]).toMatchObject([
                  409,
                  { code: "price_changed", changes: [], coupon_removed: "PAYING10" },
                ]);
                expect(await discount(other)).toBe(0);
                // One line for staff: it is not used up.
                const held = () => logged().filter((l) => l.includes("coupon PAYING10 refused"));
                expect(held()).toHaveLength(1);
                // The customer has seen the new total and goes on without the coupon.
                expect((await other.startPayment(SSL_PROVIDER)).status).toBe(200);
                // The first payment is as it was.
                expect(await marked()).toBe(1);

                await minutesLater(31);
                const late = await start(await withCoupon(await openCart()));
                for (const p of [late, first]) {
                  paid(p);
                  expect((await p.cart.complete()).type).toBe("order");
                }
                expect(await keptEntries()).toHaveLength(1);
                expect(await marked()).toBe(0);
              },
            );

            it("the last use, two payments started at the same moment: one gets it", async () => {
              await makeCoupon();
              const carts = [
                await withCoupon(await openCart()),
                await withCoupon(await openCart()),
              ];
              const answers = await Promise.all(carts.map((c) => c.startPayment(SSL_PROVIDER)));
              expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
              const refused = answers.findIndex((a) => a.status === 409);
              // The text is how the storefront knows it.
              expect(answers[refused]!.data).toMatchObject({
                code: "price_changed",
                message: expect.stringMatching(/^Prices in this cart have changed/),
              });
              expect(await marked()).toBe(1);
              // Its next price check takes the coupon off, and says so.
              const { cartId, store } = carts[refused]!;
              const asked = await api.post(
                `/store/carts/${cartId}/prices`,
                {},
                { headers: store, validateStatus: () => true },
              );
              expect([asked.status, asked.data]).toMatchObject([
                409,
                { code: "price_changed", coupon_removed: "PAYING10" },
              ]);
            });

            it("the gateway does not answer: the coupon is free again", async () => {
              await makeCoupon();
              const cart = await withCoupon(await openCart());
              gw.down = true;
              expect((await cart.startPayment(SSL_PROVIDER)).status).toBeGreaterThanOrEqual(400);
              gw.down = false;
              expect(await marked()).toBe(0);
              await start(await withCoupon(await openCart()));
            });

            it("a code that a deleted coupon had before: the coupon on the cart is counted", async () => {
              const each = budget("use_by_attribute", 1, "customer_email");
              const old = await makeCoupon(each);
              await api.delete(`/admin/promotions/${old.id}`, { headers: owner });
              const now = await makeCoupon({
                ...each,
                limit: 5,
                campaign: { ...each.campaign, campaign_identifier: "again" },
              });
              const p = await start(await withCoupon(await openCart()));
              paid(p);
              expect((await p.cart.complete()).type).toBe("order");
              expect(await rows("select id, used from promotion where used > 0")).toEqual([
                { id: now.id, used: 1 },
              ]);
              expect(
                await rows(
                  `select b.campaign_id, u.used::int from promotion_campaign_budget_usage u
                     join promotion_campaign_budget b on b.id = u.budget_id`,
                ),
              ).toEqual([{ campaign_id: now.campaign_id, used: 1 }]);
              expect(await keptEntries()).toHaveLength(0);
              expect(logged().join()).not.toContain(NOTE);
            });

            it("a cart that is busy does not keep the others from being repaired", async () => {
              await makeCoupon({ limit: undefined });
              const busy = await start(await withCoupon(await openCart()));
              await start(await withCoupon(await openCart()));
              await pg().raw("update payment_session set created_at = now() - interval '25 hours'");
              await container
                .resolve(Modules.LOCKING)
                .execute(busy.cart.cartId, () => repairKeptDiscounts(container));
              expect(await marked()).toBe(1);
              expect(logged().join()).toContain(
                `coupon of cart ${busy.cart.cartId} left for the next run`,
              );
              await repairKeptDiscounts(container);
              expect(await marked()).toBe(0);
            });

            it("the coupon is held by somebody else: the order does not wait, and is counted later", async () => {
              const promo = await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              paid(p);
              const trx = await pg().transaction();
              await trx.raw("select id from promotion where id = ? for update", [promo.id]);
              expect((await p.cart.complete()).type).toBe("order");
              await trx.rollback();
              expect(await used()).toBe(0);
              expect(await repairKeptDiscounts(container)).toBe(1);
              expect(await used()).toBe(1);
            });

            it.each(["payment-sessions", "prices"])(
              "%s while the payment is open, the coupon ended: refused, nothing changes, paid means one order",
              async (route) => {
                const promo = await makeCoupon();
                const p = await start(await withCoupon(await openCart()));
                await end(promo);
                const res =
                  route === "prices"
                    ? await api.post(
                        `/store/carts/${p.cart.cartId}/prices`,
                        {},
                        { headers: p.cart.headers, validateStatus: () => true },
                      )
                    : await p.cart.startPayment(SSL_PROVIDER);
                expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
                expect(await marked()).toBe(1);
                expect((await p.cart.session()).data.ref).toBe(p.ref);
                paid(p);
                expect((await p.cart.complete()).type).toBe("order");
                expect(await rows('select id from "order"')).toHaveLength(1);
                expect(await used()).toBe(1);
                expect(await marked()).toBe(0);
              },
            );

            it("failed, the coupon ended, then paid after all: one order at the price that was paid", async () => {
              const promo = await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              gw.sslRows.set(p.ref, [{ status: "FAILED", amount: p.amount }]);
              expect((await p.cart.complete()).type).toBe("refused");
              await end(promo);
              paid(p);
              const done = await p.cart.complete();
              expect(done.type).toBe("order");
              expect((await p.cart.complete()).order!.id).toBe(done.order!.id);
              expect(await rows('select id from "order"')).toHaveLength(1);
              expect(Number((await orderPayment(done.order!.id))[0].amount)).toBe(Number(p.amount));
              expect([await used(), await marked()]).toEqual([1, 0]);
            });

            it("the coupon ended before the payment starts: the answer names it", async () => {
              const promo = await makeCoupon();
              const cart = await withCoupon(await openCart());
              await end(promo);
              const res = await cart.startPayment(SSL_PROVIDER);
              expect([res.status, res.data]).toMatchObject([
                409,
                { code: "price_changed", coupon_removed: "PAYING10" },
              ]);
              // Nobody holds it, so there is nothing to tell staff.
              expect(logged().join()).not.toContain("coupon PAYING10 refused");
            });

            it("a limit per signed-in customer: their own open payment counts for 24 hours", async () => {
              await makeCoupon(budget("use_by_attribute", 1, "customer_id"));
              const { publishableKey } = await seedStore(container, clients[0]!);
              const pk = { "x-publishable-api-key": publishableKey };
              const { headers } = await newCustomer(api, pk, "own@example.test");
              const own = () => openCart(DELIVERY_DHAKA, clients[0]!, headers).then(withCoupon);
              const first = await start(await own());
              const second = await own();
              await minutesLater(23 * 60);
              const res = await second.startPayment(SSL_PROVIDER);
              expect([res.status, res.data.coupon_removed]).toEqual([409, "PAYING10"]);
              await minutesLater(25 * 60);
              await start(await own());
              paid(first);
              expect((await first.cart.complete()).type).toBe("order");
            });

            it("10 payments with a limited coupon per address and hour; without it, or cash, goes on", async () => {
              await makeCoupon({ limit: 100 });
              for (let i = 0; i < 10; i++) await start(await withCoupon(await openCart()));
              const cart = await withCoupon(await openCart());
              const asked = gw.requests.length;
              const res = await cart.startPayment(SSL_PROVIDER);
              // The text is how the storefront knows it.
              expect([res.status, res.data]).toMatchObject([
                429,
                {
                  code: "coupon_starts",
                  message: expect.stringContaining("payments were started with this coupon"),
                },
              ]);
              const told = logged().filter((l) => l.includes("10 started from one address"));
              expect(told).toHaveLength(1);
              expect(told[0]).not.toMatch(/127\.0\.0\.1|::1/);
              // Refused before anything was started.
              expect(gw.requests.length).toBe(asked);
              expect(await cart.session()).toBeUndefined();
              expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
              expect((await (await openCart()).startPayment(SSL_PROVIDER)).status).toBe(200);
            });

            it("a limit per customer counts it too, also above the limit", async () => {
              await makeCoupon({
                limit: undefined,
                campaign: {
                  name: "Each",
                  campaign_identifier: "each",
                  budget: { type: "use_by_attribute", attribute: "customer_email", limit: 1 },
                },
              });
              const one = await start(await withCoupon(await openCart()));
              await minutesLater(31);
              const two = await start(await withCoupon(await openCart()));
              for (const p of [one, two]) {
                paid(p);
                expect((await p.cart.complete()).type).toBe("order");
              }
              const usage = await rows(
                "select attribute_value, used::int, raw_used->>'value' as raw from promotion_campaign_budget_usage",
              );
              expect(usage).toEqual([
                { attribute_value: "shopper@example.test", used: 2, raw: "2" },
              ]);
              expect(await keptEntries()).toHaveLength(1);
              // Medusa reads the count: the coupon is used up for this customer.
              await expect(openCart().then(withCoupon)).rejects.toMatchObject({
                response: { status: 400 },
              });
            });

            it("cash instead, or another start: the coupon is checked again by today's rules", async () => {
              const promo = await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              await end(promo);
              await dropPayment(p.cart);
              for (const provider of [COD_PROVIDER, SSL_PROVIDER]) {
                // The first asks again for the new total; nothing of the old discount is left.
                const res = await p.cart.startPayment(provider);
                if (provider === COD_PROVIDER) {
                  expect([res.status, res.data.code]).toEqual([409, "price_changed"]);
                }
                expect(await marked()).toBe(0);
                expect(Number((await read(p.cart)).data.cart.discount_total)).toBe(0);
              }
              expect(await used()).toBe(0);
            });

            it("cash instead while the coupon is good: the normal code, counted by Medusa", async () => {
              await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              await dropPayment(p.cart);
              expect((await p.cart.startPayment(COD_PROVIDER)).status).toBe(200);
              expect(await marked()).toBe(0);
              expect((await p.cart.complete()).type).toBe("order");
              expect(await used()).toBe(1);
            });

            it('"Cancel payment" in the shop: the coupon is free for another customer', async () => {
              await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              // A refused change leaves the payment and its price as they are.
              await expect(withCoupon(p.cart)).rejects.toMatchObject({ response: { status: 409 } });
              expect(await marked()).toBe(1);

              expect(await p.cart.cancel()).toBe("cancelled");
              expect(await marked()).toBe(0);
              expect(await used()).toBe(0);
              const other = await start(await withCoupon(await openCart()));
              expect(await marked()).toBe(1);
              paid(other);
              expect((await other.cart.complete()).type).toBe("order");
              expect(await used()).toBe(1);
              expect(await keptEntries()).toHaveLength(0);
            });

            it.each(["no answer", "paid just before"])(
              '"Cancel payment", and the gateway says: %s. The coupon stays with that payment',
              async (says) => {
                await makeCoupon();
                const p = await start(await withCoupon(await openCart()));
                const other = await withCoupon(await openCart());
                if (says === "no answer") {
                  gw.down = true;
                  expect(await p.cart.cancel()).toBe("unknown");
                  gw.down = false;
                } else {
                  paid(p);
                  expect(await p.cart.cancel()).toBe("paid");
                }
                expect(await marked()).toBe(1);
                await repairKeptDiscounts(container);
                expect(await marked()).toBe(1);
                // The last use is still held: nobody else pays with it.
                const res = await other.startPayment(SSL_PROVIDER);
                expect([res.status, res.data]).toMatchObject([
                  409,
                  { code: "price_changed", coupon_removed: "PAYING10" },
                ]);

                // The money arrives after all: the order has the price that was paid.
                paid(p);
                const done = await p.cart.complete();
                expect(done.type).toBe("order");
                expect(await marked()).toBe(0);
                expect(await used()).toBe(1);
              },
            );

            it("a failed payment keeps its price but holds no use; a dropped one frees the coupon", async () => {
              await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              gw.sslRows.set(p.ref, [{ status: "FAILED", amount: p.amount }]);
              expect((await p.cart.complete()).type).toBe("refused");
              // It may still be paid on the gateway's page.
              await repairKeptDiscounts(container);
              expect(await marked()).toBe(1);
              const other = await start(await withCoupon(await openCart()));
              await dropPayment(other.cart);
              expect(await marked()).toBe(1);

              const q = await start(p.cart);
              expect(await marked()).toBe(1);
              await dropPayment(q.cart);
              expect(await marked()).toBe(0);
              expect(await used()).toBe(0);
            });

            it("a cart that has become an order is not marked: its coupon is counted once", async () => {
              await makeCoupon();
              const cart = await withCoupon(await openCart());
              expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
              const { id } = await cart.session();
              expect((await cart.complete()).type).toBe("order");
              expect(await used()).toBe(1);
              // As when a gateway payment was starting in another tab at that moment.
              await expect(keepDiscounts(container, id)).rejects.toThrow("is already completed");
              expect(await marked()).toBe(0);
              expect(await repairKeptDiscounts(container)).toBe(0);
              expect(await used()).toBe(1);
            });

            it("a link to an order that does not exist: nothing is counted, and the price stays", async () => {
              await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              const link = {
                [Modules.ORDER]: { order_id: "order_broken_off" },
                [Modules.CART]: { cart_id: p.cart.cartId },
              };
              const links = container.resolve(ContainerRegistrationKeys.LINK);
              await links.create(link);
              expect(await repairKeptDiscounts(container)).toBe(0);
              expect([await used(), await marked()]).toEqual([0, 1]);
              await links.dismiss(link);
              paid(p);
              expect((await p.cart.complete()).type).toBe("order");
              expect([await used(), await marked()]).toEqual([1, 0]);
            });

            it("an older payment that ends does not take the coupon of a newer one", async () => {
              await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              const old = "payses_old";
              await pg().raw(
                `insert into payment_session
                   (id, currency_code, amount, raw_amount, provider_id, data, status, payment_collection_id)
                 select ?, currency_code, amount, raw_amount, provider_id, data, 'pending', payment_collection_id
                   from payment_session where id = ?`,
                [old, (await p.cart.session()).id],
              );
              await dropKeptDiscounts(container, old);
              expect(await marked()).toBe(1);
            });

            it("a changed cart gets the discounts of that day, once", async () => {
              await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              await refreshCartItemsWorkflow(container).run({ input: { cart_id: p.cart.cartId } });
              expect(await marked()).toBe(0);
              expect(Number((await read(p.cart)).data.cart.discount_total)).toBe(500);
            });

            it("is kept for 24 hours, not longer; an open payment younger than that keeps it", async () => {
              await makeCoupon();
              await start(await withCoupon(await openCart()));
              await repairKeptDiscounts(container);
              expect(await marked()).toBe(1);
              await pg().raw("update payment_session set created_at = now() - interval '25 hours'");
              await repairKeptDiscounts(container);
              expect(await marked()).toBe(0);
              expect(await used()).toBe(0);
            });

            it("the count fails: the order stays, staff are told, and the repair finishes it once", async () => {
              const promo = await makeCoupon();
              const p = await start(await withCoupon(await openCart()));
              await end(promo);
              paid(p);
              await pg().raw(
                `create function no_count() returns trigger language plpgsql as
                 $$ begin raise exception 'not now'; end $$`,
              );
              await pg().raw(
                "create trigger no_count before update of used on promotion for each row execute function no_count()",
              );
              const done = await p.cart.complete();
              expect(done.type).toBe("order");
              expect(logged().join()).toContain("the use of a coupon is not counted yet: ");
              expect(await used()).toBe(0);
              const admin = await api.get(
                `/admin/orders/${done.order!.id}?fields=*items.adjustments`,
                { headers: owner },
              );
              expect(admin.data.order.items[0].adjustments[0].code).toBe("PAYING10");

              await pg().raw("drop trigger no_count on promotion");
              expect(await repairKeptDiscounts(container)).toBe(1);
              expect(await used()).toBe(1);
              expect(await repairKeptDiscounts(container)).toBe(0);
              expect(await used()).toBe(1);
              expect(await keptEntries()).toHaveLength(1);
            });

            it("staff cannot make a coupon that starts like the mark", async () => {
              const promo = await makeCoupon();
              for (const path of ["/admin/promotions", `/admin/promotions/${promo.id}`]) {
                const res = await api.post(
                  path,
                  { code: " Paying:10" },
                  { headers: owner, validateStatus: () => true },
                );
                expect(res.status).toBe(400);
                expect(res.data.message).toContain('cannot start with "paying:"');
              }
            });

            it("Medusa and an unknown code: takes it off when it works the cart out, ignores it when it counts", async () => {
              // If a new Medusa version changes this, kept-discount.ts does not work any more.
              const promotions = container.resolve(Modules.PROMOTION);
              const actions = await promotions.computeActions([], {
                currency_code: "bdt",
                items: [
                  {
                    id: "item_1",
                    quantity: 1,
                    subtotal: 5000,
                    original_total: 5000,
                    is_discountable: true,
                    adjustments: [{ id: "adj_1", code: "paying:PAYING10" }],
                  },
                ],
              } as never);
              expect(actions).toEqual([
                expect.objectContaining({ action: "removeItemAdjustment", adjustment_id: "adj_1" }),
              ]);
              await expect(
                promotions.registerUsage([{ code: "paying:PAYING10", amount: 500 }] as never, {
                  customer_id: null,
                  customer_email: null,
                }),
              ).resolves.toBeUndefined();
            });
          });

          it("a forged IPN marks nothing paid, and one for an unknown transaction is dropped", async () => {
            const cart = await openCart();
            await cart.startPayment(SSL_PROVIDER);
            const ref = (await cart.session()).data.ref!;
            // The gateway knows of no payment for this session.
            expect((await ipn({ status: "VALID", tran_id: ref, amount: cart.total })).status).toBe(
              200,
            );
            expect((await ipn({ status: "VALID", tran_id: "0".repeat(26) })).status).toBe(200);
            expect((await ipn({ status: "VALID", tran_id: "'; drop table" })).status).toBe(200);
            // Past Medusa's webhook delay, then until the refused completion has been undone.
            await sleep(8_000);
            for (let i = 0; i < 20 && (await orderOf(cart.cartId)); i++) await sleep(500);
            expect(await orderOf(cart.cartId)).toBeUndefined();
            expect((await cart.session()).status).toBe("pending");
          });

          it("is limited per transaction", async () => {
            const fields = { status: "VALID", tran_id: "1".repeat(26) };
            for (let i = 0; i < 5; i++) expect((await ipn(fields)).status).toBe(200);
            expect((await ipn(fields)).status).toBe(429);
            // Medusa takes the provider with or without its "pp_" prefix: one limit for both.
            expect((await ipn(fields, "pp_sslcommerz_default")).status).toBe(429);
            expect((await ipn({ ...fields, tran_id: "2".repeat(26) })).status).toBe(200);
          });
        });
      });

      describe("bKash", () => {
        beforeEach(async () => {
          await switchOn("bkash", BKASH_KEYS);
        });

        it("create → approved → execute + query → order captured; a repeat changes nothing", async () => {
          const cart = await openCart();
          expect((await cart.methods()).payment_methods).toEqual([cod, bkash]);
          const started = await cart.startPayment(BKASH_PROVIDER, {
            shopper: { phone: "01700000000" },
            payment_id: "SOMEONE-ELSES-PAYMENT",
          });
          expect(started.status).toBe(200);
          const s = await cart.session();
          const [paymentId] = [...gw.bkash.keys()];
          expect(s.data).toMatchObject({
            payment_id: paymentId,
            amount: cart.total,
            redirect_url: expect.stringContaining("https://sandbox.payment.bkash.com/"),
          });
          const create = gw.requests.find((r) => r.url.endsWith("/payment/create"))!;
          expect(JSON.parse(create.body)).toMatchObject({
            amount: cart.total,
            currency: "BDT",
            intent: "sale",
            payerReference: "01700000000",
            merchantInvoiceNumber: s.data.ref,
            callbackURL: "http://localhost:3000/checkout/payment/return",
          });
          expect(create.headers["x-app-key"]).toBe(BKASH_KEYS.app_key);

          gw.bkash.get(paymentId!)!.approved = true;
          const done = await cart.complete();
          expect(done.type).toBe("order");
          const payments = await orderPayment(done.order!.id);
          expect(payments[0]).toMatchObject({
            provider_id: BKASH_PROVIDER,
            amount: Number(cart.total),
          });
          expect(payments[0].captured_at).toBeTruthy();
          expect(payments[0].data).toMatchObject({ trx_id: "TRX1" });
          // The payer's wallet number is not kept.
          expect(JSON.stringify(payments)).not.toContain("01700000001");

          const again = await cart.complete();
          expect(again).toMatchObject({ type: "order", order: { id: done.order!.id } });
          expect(await orderPayment(done.order!.id)).toHaveLength(1);
          // One token for the whole flow (bKash allows two grants an hour).
          expect(gw.grants).toBe(1);
        });

        it("cancelled on bKash's page: no order, the cart is kept for another try", async () => {
          const cart = await openCart();
          await cart.startPayment(BKASH_PROVIDER);
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");
          // A new payment can be started for the same cart.
          expect((await cart.startPayment(BKASH_PROVIDER)).status).toBe(200);
          expect(gw.bkash.size).toBe(2);
        });

        it("dropping a session the shopper approved never takes their money", async () => {
          const cart = await openCart();
          await cart.startPayment(BKASH_PROVIDER);
          const [paymentId] = [...gw.bkash.keys()];
          gw.bkash.get(paymentId!)!.approved = true;
          // Approved on bKash's page, then cancelled in the shop: the payment is only looked at.
          expect(await cart.cancel()).toBe("cancelled");
          expect(gw.bkash.get(paymentId!)!.executed).toBe(0);
          expect(gw.requests.some((r) => r.url.endsWith("/query/payment"))).toBe(true);
          expect(logged().join("\n")).not.toContain("REFUND NEEDED");
          // The shopper's return from bKash's page afterwards confirms nothing either.
          expect((await cart.complete()).type).toBe("refused");
          expect(gw.bkash.get(paymentId!)!.executed).toBe(0);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
        });

        it("bKash not answering: the payment stays open, and only bKash's own answer ends it", async () => {
          const cart = await openCart();
          await cart.startPayment(BKASH_PROVIDER);
          const [paymentId] = [...gw.bkash.keys()];
          gw.bkash.get(paymentId!)!.approved = true;

          gw.down = true;
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("pending");

          gw.down = false;
          expect((await cart.complete()).type).toBe("refused");
          expect(gw.bkash.get(paymentId!)!.executed).toBe(0);
          gw.bkash.get(paymentId!)!.executed = 1; // the confirmation got through after all
          expect((await cart.complete()).type).toBe("order");
        });
      });

      // Owner decision: no money goes back by itself; staff check and approve every refund.
      it("staff cancelling a paid order moves no money at the gateway", async () => {
        await switchOn("bkash", BKASH_KEYS);
        const cart = await openCart();
        await cart.startPayment(BKASH_PROVIDER, { shopper: { phone: "01700000000" } });
        const [paymentId] = [...gw.bkash.keys()];
        gw.bkash.get(paymentId!)!.approved = true;
        const { order } = await cart.complete();
        expect((await orderPayment(order!.id))[0].captured_at).toBeTruthy();

        const staff = (await staffUser(container, "order_manager")).headers;
        const asked = gw.requests.length;
        await api.post(
          `/admin/orders/${order!.id}/cancel`,
          {},
          { headers: staff, validateStatus: () => true },
        );
        // Whether the cancel is refused or goes on, the gateway is asked for nothing.
        expect(gw.requests.slice(asked).map((r) => r.url)).toEqual([]);
      });

      describe("the shopper's own cart while a payment is open (issue 1887)", () => {
        const PROVIDERS = { sslcommerz: SSL_PROVIDER, bkash: BKASH_PROVIDER };
        const KEYS = { sslcommerz: SSL_KEYS, bkash: BKASH_KEYS };
        type Gateway = keyof typeof PROVIDERS;
        const OPEN = {
          type: "not_allowed",
          code: "cart_payment_open",
          message: "An online payment for this cart is open.",
        };

        /** A guest's or a signed-in customer's cart with a payment open at the gateway. */
        async function paying(gateway: Gateway, who: "guest" | "account" = "guest") {
          await switchOn(gateway, KEYS[gateway]);
          const { publishableKey } = await seedStore(container, clients[0]!);
          const pk = { "x-publishable-api-key": publishableKey };
          const signedIn =
            who === "account" ? (await newCustomer(api, pk, "owner@example.test")).headers : {};
          const cart = await openCart(DELIVERY_DHAKA, clients[0]!, signedIn);
          expect((await cart.startPayment(PROVIDERS[gateway])).status).toBe(200);
          const state = async () => {
            const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
              entity: "cart",
              fields: [
                "email",
                "total",
                "customer.id",
                "items.id",
                "items.quantity",
                "shipping_methods.id",
                "shipping_address.city",
                "payment_collection.payment_sessions.id",
              ],
              filters: { id: cart.cartId },
            });
            return JSON.parse(JSON.stringify(data[0])) as {
              items: { id: string }[];
              shipping_methods: { id: string }[];
            };
          };
          /** The shopper finishes the payment on the gateway's page. */
          const pay = async () => {
            const { ref, amount, payment_id } = (await cart.session()).data;
            if (gateway === "bkash") gw.bkash.get(payment_id!)!.approved = true;
            else gw.sslRows.set(ref!, [{ status: "VALID", amount: amount! }]);
          };
          return { ...cart, state, pay };
        }
        const audited = async (action: string) => {
          const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
            raw: (sql: string, b: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
          };
          return (await pg.raw(`select * from audit_entry where action = ?`, [action])).rows;
        };

        it.each([
          ["guest", "sslcommerz"],
          ["account", "sslcommerz"],
          ["guest", "bkash"],
          ["account", "bkash"],
        ] as const)(
          "%s, %s: nothing changes the cart; after the cancel everything does",
          async (who, gateway) => {
            const cart = await paying(gateway, who);
            const before = await cart.state();
            const line = before.items[0]!.id;
            const own = `/store/carts/${cart.cartId}`;
            const changes: [string, string, object?][] = [
              ["post", own, { email: "other@example.test" }],
              ["post", `${own}/`, { email: "other@example.test" }],
              ["post", `${own}/line-items`, { variant_id: cart.variantId, quantity: 1 }],
              ["post", `${own}/line-items/${line}`, { quantity: 3 }],
              ["delete", `${own}/line-items/${line}`],
              ["post", `${own}/coupon`, { code: "SAVE10" }],
              ["delete", `${own}/coupon`],
              ["post", `${own}/shipping-methods`, { option_id: "so_x" }],
              ["post", `${own}/customer`],
              ["post", `${own}/prices`, {}],
              ["post", `${own}/packages`, {}],
              ["delete", `${own}/packages/pkg_12345678`],
              ["post", "/store/payment-collections", { cart_id: cart.cartId }],
              [
                "post",
                `/store/payment-collections/${cart.collectionId}/payment-sessions`,
                { provider_id: COD_PROVIDER },
              ],
            ];
            if (who === "account") {
              // Refused for the cart, before the quotation is looked for.
              changes.push([
                "post",
                "/store/customers/me/quotations/quo_x/accept",
                { cart_id: cart.cartId },
              ]);
            }
            const send = ([method, url, data]: (typeof changes)[number]) =>
              api.request({
                method,
                url,
                data: data ?? {},
                headers: cart.headers,
                validateStatus: () => true,
              });
            for (const change of changes) {
              const res = await send(change);
              expect([change[0], change[1], res.status, res.data]).toEqual([
                change[0],
                change[1],
                409,
                OPEN,
              ]);
            }
            // The customer is no field of a cart update, with or without a payment.
            expect((await send(["post", own, { customer_id: "cus_other" }])).status).toBe(400);
            expect(await cart.state()).toEqual(before);
            expect((await api.get(own, { headers: cart.headers })).status).toBe(200);

            expect(await cart.cancel()).toBe("cancelled");
            expect(await cart.cancel()).toBe("cancelled"); // pressed twice
            expect(await cart.session()).toBeUndefined();
            expect((await send(changes[3]!)).status).toBe(200);
            // Kept for staff, with the cart and without anything about the person.
            const [entry, ...more] = await audited("payment.cancelled_by_shopper");
            expect(more).toEqual([]);
            expect(entry!.after).toEqual({
              gateway,
              reference: expect.any(String),
              amount: cart.total,
              cart_id: cart.cartId,
            });

            expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
            // Cash on delivery holds nothing.
            expect((await send(["post", own, { email: "new@example.test" }])).status).toBe(200);
          },
        );

        it.each(["sslcommerz", "bkash"] as const)(
          "%s: a guest signs in while the payment is open: the cart stays a guest's, and so does its order",
          async (gateway) => {
            const cart = await paying(gateway);
            const before = await cart.state();
            const own = `/store/carts/${cart.cartId}`;
            // An account with the very email of the cart, made while the payment is open.
            const me = await newCustomer(api, cart.headers, "shopper@example.test");
            const as = { headers: me.headers, validateStatus: () => true };
            for (const [path, body] of [
              ["/customer", {}],
              ["", { email: "me@example.test" }],
            ] as const) {
              const res = await api.post(own + path, body, as);
              expect([path, res.status, res.data]).toEqual([path, 409, OPEN]);
            }
            expect(await cart.state()).toEqual(before);

            await cart.pay();
            const done = await api.post(`${own}/complete`, {}, as);
            expect([done.status, done.data.type]).toEqual([200, "order"]);
            const { id, display_id } = done.data.order;
            // The confirmation opens it with the order's token, and it can be tracked.
            const shown = await api.get(`/store/orders/${id}`, {
              ...as,
              headers: { ...me.headers, "x-order-token": done.data.order_token },
            });
            expect(shown.status).toBe(200);
            const found = await api.post(
              "/store/orders/lookup",
              { display_id, phone: "01700000000" },
              as,
            );
            expect(found.status).toBe(200);
            // The account does not list it, although the email is the same.
            expect((await api.get("/store/orders", as)).data.orders).toEqual([]);
            expect((await api.get(`/store/orders/${id}`, as)).status).toBe(404);
          },
        );

        it("the payment ended without success: signing in takes the cart over", async () => {
          const cart = await paying("sslcommerz");
          const me = await newCustomer(api, cart.headers, "me@example.test");
          const take = () =>
            api.post(
              `/store/carts/${cart.cartId}/customer`,
              {},
              { headers: me.headers, validateStatus: () => true },
            );
          expect((await take()).status).toBe(409);
          expect(await cart.cancel()).toBe("cancelled");
          expect((await take()).status).toBe(200);
          expect(await cart.state()).toMatchObject({
            email: "me@example.test",
            customer: { id: me.id },
          });
        });

        it("already paid at SSLCOMMERZ: the cancel changes nothing, and the cart becomes the order", async () => {
          const cart = await paying("sslcommerz");
          await cart.pay();
          expect(await cart.cancel()).toBe("paid");
          expect((await cart.session()).status).toBe("pending");
          const done = await cart.complete();
          expect(done.type).toBe("order");
          expect(await orderPayment(done.order!.id)).toHaveLength(1);
          expect(await cart.cancel()).toBe("paid");
          expect(await audited("payment.cancelled_by_shopper")).toEqual([]);
        });

        it.each(["sslcommerz", "bkash"] as const)(
          "%s, asked before the link to pay: only a question, and paid at once ends the link",
          async (gateway) => {
            const cart = await paying(gateway);
            expect(await cart.ask()).toBe("open");
            await cart.pay();
            // bKash takes the money only when the cart is completed: until then nothing was paid.
            expect(await cart.ask()).toBe(gateway === "bkash" ? "open" : "settled");
            expect([...gw.bkash.values()].map((p) => p.executed)).toEqual(
              gateway === "bkash" ? [0] : [],
            );
            expect((await cart.session()).status).toBe("pending");
            const done = await cart.complete();
            expect(done.type).toBe("order");
            expect(await orderPayment(done.order!.id)).toHaveLength(1);
            expect(await cart.ask()).toBe("settled");
            expect(await audited("payment.unanswered")).toEqual([]);
          },
        );

        it("asked before the link to pay, no answer: unknown, and staff find it once", async () => {
          const cart = await paying("sslcommerz");
          const { data } = await cart.session();
          gw.down = true;
          expect(await cart.ask()).toBe("unknown");
          expect(await cart.ask()).toBe("unknown");
          expect(await cart.cancel()).toBe("unknown");
          expect((await audited("payment.unanswered")).map((e) => e.after)).toEqual([
            {
              gateway: "sslcommerz",
              reference: data.ref,
              amount: cart.total,
              cart_id: cart.cartId,
            },
          ]);
          gw.down = false;
          expect(await cart.ask()).toBe("open");
        });

        it("asked before the link to pay: for whoever may read the cart, only the status, limited", async () => {
          const cart = await paying("sslcommerz", "account");
          const ask = async (headers: Record<string, string>) => {
            const path = `/store/carts/${cart.cartId}/open-payment`;
            const res = await api.get(path, { headers, validateStatus: () => true });
            return [res.status, res.data] as const;
          };
          const own = cart.headers as Record<string, string>;
          expect(await ask(own)).toEqual([200, { status: "open" }]);
          const guest = { "x-publishable-api-key": own["x-publishable-api-key"]! };
          expect(await ask(guest)).toEqual([
            409,
            {
              type: "not_allowed",
              code: "cart_paying",
              message: "A payment for this cart is in progress.",
            },
          ]);
          let last = 200;
          for (let i = 0; i < 30 && last === 200; i++) [last] = await ask(own);
          expect(last).toBe(429);
          // Only the question is limited: the payment still becomes the order.
          await cart.pay();
          expect((await cart.complete()).type).toBe("order");
        });

        it("asked before the link to pay: refused, or paid with another amount, is not open", async () => {
          for (const row of [
            { status: "FAILED", amount: "0.00" },
            { status: "VALID", amount: "10.00" },
          ]) {
            const cart = await paying("sslcommerz");
            gw.sslRows.set((await cart.session()).data.ref!, [row]);
            expect(await cart.ask()).toBe("settled");
          }
        });

        it("the gateway does not answer: nothing changes, and the shopper can try again", async () => {
          const cart = await paying("sslcommerz");
          gw.down = true;
          expect(await cart.cancel()).toBe("unknown");
          expect(await cart.cancel()).toBe("unknown"); // pressed again
          const { status, data } = await cart.session();
          expect(status).toBe("pending");
          // Staff find the payment, also when the shopper goes on with a new cart.
          const noted = await audited("payment.unanswered");
          expect(noted.map((e) => e.after)).toEqual([
            {
              gateway: "sslcommerz",
              reference: data.ref,
              amount: cart.total,
              cart_id: cart.cartId,
            },
          ]);
          gw.down = false;
          expect(await cart.cancel()).toBe("cancelled");
        });

        it("paid with another amount: the shopper is told and orders again, the staff entry stays", async () => {
          const cart = await paying("sslcommerz");
          const { ref } = (await cart.session()).data;
          gw.sslRows.set(ref!, [{ status: "VALID", amount: "10.00" }]);
          expect(await cart.cancel()).toBe("cancelled_paid");
          expect(await cart.session()).toBeUndefined();
          expect(await audited("payment.refund_needed")).toHaveLength(1);

          // The money is not of the new order, which is paid in cash.
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          const { order } = await cart.complete();
          const { notes, payments } = (
            await api.get("/admin/unsettled-payments", { headers: owner })
          ).data;
          expect(payments).toEqual([]);
          // Still open, by the earlier payment's reference; the new order is only named beside it.
          expect(notes).toMatchObject([
            {
              kind: "payment_not_saved",
              reference: ref,
              order: null,
              newer_order: { id: order!.id },
            },
          ]);
          // Nothing was sent back by the shop itself.
          expect(gw.requests.filter((r) => /refund/i.test(r.url))).toEqual([]);
        });

        it.each(["sslcommerz", "bkash"] as const)(
          "%s, a cancel and the shopper's return at once: an order or a free cart, never both",
          async (gateway) => {
            for (let i = 0; i < 4; i++) {
              const cart = await paying(gateway);
              await cart.pay();
              const both = [() => cart.cancel(), () => cart.complete()] as const;
              const [cancelled, done] = (await Promise.all(
                i % 2 ? [both[0](), both[1]()] : [both[1](), both[0]()].reverse(),
              )) as [string, { type: string }];
              const payment = gateway === "bkash" ? [...gw.bkash.values()].at(-1)! : null;
              if (done.type === "order") {
                expect(cancelled).toBe("paid");
              } else if (cancelled === "cancelled") {
                expect(await cart.session()).toBeUndefined();
                expect(payment?.executed).toBe(0); // only bKash can still say "not paid" here
              } else {
                // Asked first and paid already: the return finishes it.
                expect(cancelled).toBe("paid");
                expect((await cart.complete()).type).toBe("order");
              }
            }
          },
        );
      });

      describe("a payment that failed is asked about once more (issue 2101)", () => {
        const PROVIDERS = { sslcommerz: SSL_PROVIDER, bkash: BKASH_PROVIDER };
        type Gateway = keyof typeof PROVIDERS;
        const both = ["sslcommerz", "bkash"] as const;

        /** A cart whose payment the gateway called failed; `pay`: paid on its page after all. */
        async function failed(gateway: Gateway, signedIn: { authorization?: string } = {}) {
          await switchOn(gateway, gateway === "bkash" ? BKASH_KEYS : SSL_KEYS);
          const cart = await openCart(DELIVERY_DHAKA, clients[0]!, signedIn);
          expect((await cart.startPayment(PROVIDERS[gateway])).status).toBe(200);
          const { data } = await cart.session();
          if (gateway === "sslcommerz") {
            gw.sslRows.set(data.ref!, [{ status: "FAILED", amount: data.amount! }]);
          }
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");
          const pay = () => {
            if (gateway === "bkash") gw.bkash.get(data.payment_id!)!.approved = true;
            else gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          };
          return { ...cart, pay };
        }

        it.each(both)("%s, paid: one order with one captured payment", async (gateway) => {
          const cart = await failed(gateway);
          cart.pay();
          const done = await cart.complete();
          expect(done.type).toBe("order");
          expect((await cart.complete()).order!.id).toBe(done.order!.id);
          const payments = await orderPayment(done.order!.id);
          expect(payments).toHaveLength(1);
          expect(payments[0].captured_at).toBeTruthy();
        });

        it.each(both)(
          "%s, no answer: the payment is open, not failed, and the next answer settles it",
          async (gateway) => {
            const cart = await failed(gateway);
            gw.down = true;
            expect((await cart.complete()).type).toBe("refused");
            expect((await cart.session()).status).toBe("pending");
            expect(await cart.ask()).toBe("unknown");
            gw.down = false;
            // Nobody pays twice meanwhile.
            expect((await cart.startPayment(COD_PROVIDER)).status).toBe(409);
            expect((await cart.complete()).type).toBe("refused");
            expect((await cart.session()).status).toBe("error");
            cart.pay();
            expect((await cart.complete()).type).toBe("order");
            // bKash refused to take the money once: it was only asked after that.
            for (const p of gw.bkash.values()) expect(p.executed).toBe(1);
          },
        );

        it.each(both)("%s, still failed: no order, and every method is free", async (gateway) => {
          const cart = await failed(gateway);
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          // Cash is chosen: the old payment is not opened next to it.
          expect(await reopenFailedPayment(container, cart.cartId)).toBe(false);
          expect((await cart.complete()).type).toBe("order");
        });

        const starts = () =>
          gw.requests.filter((r) => /api\.php$|payment\/create$/.test(r.url)).length;

        it.each(
          both.flatMap((gateway) =>
            [SSL_PROVIDER, BKASH_PROVIDER, COD_PROVIDER].map((next) => [gateway, next] as const),
          ),
        )("%s, paid: %s does not start, and the cart becomes one order", async (gateway, next) => {
          const cart = await failed(gateway);
          const other = gateway === "bkash" ? "sslcommerz" : "bkash";
          const keys = other === "bkash" ? BKASH_KEYS : SSL_KEYS;
          expect((await save(other, { enabled: "on", mode: "sandbox", ...keys })).status).toBe(200);
          cart.pay();
          const before = starts();
          const res = await cart.startPayment(next);
          expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
          expect(starts()).toBe(before);
          const done = await cart.complete();
          expect(done.type).toBe("order");
          const payments = await orderPayment(done.order!.id);
          expect(payments).toHaveLength(1);
          expect(payments[0]).toMatchObject({ provider_id: PROVIDERS[gateway] });
          expect(payments[0].captured_at).toBeTruthy();
        });

        it.each(both)(
          "%s, paid: the return and a new start at the same moment make one order, one payment",
          async (gateway) => {
            // Before (a minus), with or after the return.
            for (const ms of [-60, -10, 0, 10, 60, 250]) {
              const cart = await failed(gateway);
              cart.pay();
              const before = starts();
              const later = async <T>(wait: number, send: () => Promise<T>): Promise<T> => {
                await new Promise((r) => setTimeout(r, Math.max(0, wait)));
                return send();
              };
              const [done, start] = await Promise.all([
                later(-ms, () => cart.complete()),
                later<{ status: number; data: { code?: string } }>(ms, () =>
                  cart.startPayment(PROVIDERS[gateway]),
                ),
              ]);
              expect([start.status, start.data.code]).toEqual([
                409,
                expect.stringMatching(/^cart_(payment_open|paying)$/),
              ]);
              expect(done.type).toBe("order");
              expect(starts()).toBe(before);
              const payments = await orderPayment(done.order!.id);
              expect(payments).toHaveLength(1);
              expect(payments[0].captured_at).toBeTruthy();
            }
          },
        );

        it.each(both)("%s, no answer: nothing else starts", async (gateway) => {
          const cart = await failed(gateway);
          gw.down = true;
          const before = starts();
          for (const next of [PROVIDERS[gateway], COD_PROVIDER]) {
            expect((await cart.startPayment(next)).status).toBe(409);
          }
          expect(starts()).toBe(before);
          expect((await cart.session()).status).toBe("pending");
        });

        it.each(both)("%s, still failed: it can be paid again", async (gateway) => {
          const cart = await failed(gateway);
          const { id } = await cart.session();
          expect((await cart.startPayment(PROVIDERS[gateway])).status).toBe(200);
          expect((await cart.session()).id).not.toBe(id);
        });

        it.each(both)("%s: checkout asks about it before anything is shown", async (gateway) => {
          const cart = await failed(gateway);
          await cart.ask();
          expect((await cart.session()).status).toBe("error");
          cart.pay();
          expect(await cart.ask()).toBe("settled");
          expect((await cart.session()).status).toBe("pending");
          expect((await cart.complete()).type).toBe("order");
        });

        it("another payment that began while the gateway was asked stays the only one", async () => {
          const cart = await failed("sslcommerz");
          cart.pay();
          let answer!: () => void;
          gw.slow = new Promise((r) => (answer = r));
          const asked = gw.requests.length;
          const question = reopenFailedPayment(container, cart.cartId);
          while (gw.requests.length === asked) await new Promise((r) => setTimeout(r, 20));
          const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "cart",
            fields: ["payment_collection.id"],
            filters: { id: cart.cartId },
          });
          const cash = await container
            .resolve(Modules.PAYMENT)
            .createPaymentSession(data[0]!.payment_collection!.id, {
              provider_id: COD_PROVIDER,
              currency_code: "bdt",
              amount: Number(cart.total),
              data: {},
            });
          answer();
          gw.slow = null;
          expect(await question).toBe(false);
          const { data: sessions } = await container
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({
              entity: "payment_session",
              fields: ["id", "status"],
              filters: { payment_collection_id: data[0]!.payment_collection!.id },
            });
          expect(sessions.filter((x) => x.status !== "error").map((x) => x.id)).toEqual([cash.id]);
        });

        it("asked 30 times for a cart in 15 minutes: refused, and the payment is not touched", async () => {
          const cart = await failed("sslcommerz");
          for (let i = 0; i < 30; i++) expect((await cart.complete()).type).toBe("refused");
          cart.pay();
          const asked = gw.requests.length;
          const post = (path: string, body: object) =>
            api.post(path, body, { headers: cart.headers, validateStatus: () => true });
          expect((await post(`/store/carts/${cart.cartId}/complete`, {})).status).toBe(429);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(429);
          expect(gw.requests.length).toBe(asked);
          expect((await cart.session()).status).toBe("error");
        });

        it("paid, but the order cannot be placed: the payment holds the cart, no second one", async () => {
          const cart = await failed("sslcommerz");
          cart.pay();
          await container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw("update cart_shipping_method set deleted_at = now()");
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("pending");
          expect(await cart.ask()).toBe("settled");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(409);
        });

        it("the customer's session ended: the order is theirs all the same", async () => {
          const { publishableKey } = await seedStore(container, clients[0]!);
          const pk = { "x-publishable-api-key": publishableKey };
          const { headers } = await newCustomer(api, pk, "late@example.test");
          const cart = await failed("sslcommerz", headers);
          cart.pay();
          const res = await api.post(`/store/carts/${cart.cartId}/complete`, {}, { headers: pk });
          expect(res.data).toMatchObject({ type: "order", guest_return: true });
          expect((await api.get("/store/orders", { headers })).data.orders).toHaveLength(1);
        });
      });

      it("a payment never starts for a cart without the stock, also with one line (issue 1795)", async () => {
        await switchOn("sslcommerz", SSL_KEYS);
        expect(
          (await save("bkash", { enabled: "on", mode: "sandbox", ...BKASH_KEYS })).status,
        ).toBe(200);
        const cart = await openCart();
        const setStock = await trackStock(cart, 0);
        for (const provider of [SSL_PROVIDER, BKASH_PROVIDER]) {
          const res = await cart.startPayment(provider);
          expect([res.status, res.data.message]).toEqual([
            400,
            // What the storefront shows its stock message for.
            "Some variant does not have the required inventory",
          ]);
        }
        // The gateway was not asked for anything, and the cart has no payment.
        expect(gw.requests).toEqual([]);
        expect(await cart.session()).toBeUndefined();

        // Cash on delivery as before: it starts, and the order is refused.
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
        expect((await cart.complete()).type).toBe("refused");

        await setStock(1);
        expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
        const { ref, amount } = (await cart.session()).data;
        gw.sslRows.set(ref!, [{ status: "VALID", amount: amount! }]);
        expect((await cart.complete()).type).toBe("order");
        // The last one is not one too many.
        await new Promise((r) => setTimeout(r, 1500));
        expect(await paidWithoutStock()).toEqual([]);
      });

      describe("an open payment, and the last piece is sold meanwhile (issue 1795)", () => {
        const refundNeeded = () =>
          container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "payment.refund_needed" });
        /** The shopper came back, no order could be made, and they press "Place order" again. */
        const soldOut = async (slug: string, keys: Record<string, string>, provider: string) => {
          await switchOn(slug, keys);
          const cart = await openCart();
          await cart.startPayment(provider);
          const setStock = await trackStock(cart, 0);
          return { ...cart, setStock, again: () => cart.startPayment(provider) };
        };

        it("paid: the payment stays on the cart, no second one, and the cart becomes the order (issue 1820)", async () => {
          const cart = await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
          const { id, data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          const starts = () => gw.requests.filter((r) => r.url.endsWith("api.php")).length;
          const before = starts();
          for (const res of [
            ...(await Promise.all([cart.again(), cart.again()])),
            await cart.again(),
          ]) {
            expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
          }
          expect(starts()).toBe(before);
          // The shop asks before it shows the payment again. No entry for staff: with one the cart
          // could not become the order any more.
          expect(await Promise.all([cart.ask(), cart.ask()])).toEqual(["settled", "settled"]);
          expect(await cart.cancel()).toBe("paid");
          // Neither a change of the cart nor a cancel takes the payment off the cart.
          const change = await api.post(
            `/store/carts/${cart.cartId}/line-items`,
            { variant_id: cart.variantId, quantity: 1 },
            { headers: cart.headers, validateStatus: () => true },
          );
          expect([change.status, change.data.code]).toEqual([409, "cart_payment_open"]);
          expect((await cart.session()).id).toBe(id);
          expect((await cart.again()).status).toBe(409);
          expect(await refundNeeded()).toEqual([]);
          expect((await cart.complete()).type).toBe("order");
          expect(starts()).toBe(before);
          expect(await refundNeeded()).toEqual([]);
        });

        it("paid, and staff were told to send it back: never an order, one entry, no second payment", async () => {
          const cart = await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
          const { id, data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          const starts = () => gw.requests.filter((r) => r.url.endsWith("api.php")).length;
          const before = starts();
          const needed = { gateway: "sslcommerz" as const, ref: data.ref!, reference: data.ref! };
          for (let i = 0; i < 2; i++) {
            expect(await tellRefundNeeded({ ...needed, amount: data.amount! })).toBe(true);
            expect([await cart.ask(), await cart.cancel()]).toEqual(["settled", "paid"]);
          }
          // Also while the gateway says "not paid yet" about the payment staff were told of.
          const rows = gw.sslRows.get(data.ref!)!;
          gw.sslRows.set(data.ref!, [{ status: "PENDING", amount: data.amount! }]);
          expect([await cart.ask(), await cart.cancel()]).toEqual(["settled", "paid"]);
          expect(await cart.session()).toMatchObject({ id, status: "pending" });
          gw.sslRows.set(data.ref!, rows);
          expect(await refundNeeded()).toEqual([
            expect.objectContaining({
              entity_type: "payment",
              entity_id: id,
              after: {
                gateway: "sslcommerz",
                reference: data.ref,
                amount: data.amount,
                cart_id: cart.cartId,
              },
            }),
          ]);
          expect(logged().filter((l) => l.includes("REFUND NEEDED BY HAND"))).toHaveLength(1);
          // Theirs from now on: they may have sent the money back, so also with stock again no order.
          await cart.setStock(1);
          expect((await cart.complete()).type).toBe("refused");
          expect(await cart.session()).toMatchObject({ id, status: "pending" });
          // And no second payment next to the money the shop holds: not online, not in cash.
          for (const res of [await cart.again(), await cart.startPayment(COD_PROVIDER)]) {
            expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
          }
          expect(starts()).toBe(before);
          expect(await cart.session()).toMatchObject({ id, status: "pending" });
          // Staff sent the money back and said so: the shopper can order again.
          const list = "/admin/unsettled-payments";
          const { notes } = (await api.get(list, { headers: owner })).data;
          expect(notes).toMatchObject([{ kind: "payment_not_saved", reference: data.ref }]);
          const done = { note: "Sent back" };
          await api.post(`${list}/notes/${notes[0].id}/settle`, done, { headers: owner });
          expect(await cart.session()).toBeUndefined();
          expect(await refundNeeded()).toHaveLength(1);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
        });

        it("paid, and there is stock: nothing for staff, and the cart becomes the order", async () => {
          const cart = await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
          const { data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          await cart.setStock(1);
          expect(await cart.ask()).toBe("settled");
          expect(await cart.cancel()).toBe("paid");
          expect(await refundNeeded()).toEqual([]);
          expect((await cart.complete()).type).toBe("order");
        });

        it("the order fails after the money was taken: no other payment until all of it is sent back", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const { id, data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          jest
            .spyOn(container.resolve(Modules.ORDER), "addOrderTransactions")
            .mockRejectedValueOnce(new Error("order could not be saved"));
          expect((await cart.complete()).type).toBe("refused");
          const entries = await refundNeeded();
          expect(entries).toMatchObject([{ entity_id: id }]);

          const blocked = async () => {
            for (const provider of [SSL_PROVIDER, COD_PROVIDER]) {
              const res = await cart.startPayment(provider);
              expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
            }
            expect((await cart.complete()).type).toBe("refused");
            // The storefront is led to the page that says so and offers a new cart: this payment
            // is not shown to be paid (again), and not given up.
            // Medusa has opened a new one for the cart by now.
            expect([await cart.ask(), await cart.cancel()]).toEqual(["settled", "paid"]);
          };
          await blocked();
          // The same when that new payment has failed at the gateway.
          const { ref, amount } = (await cart.session()).data;
          expect(ref).not.toBe(data.ref);
          gw.sslRows.set(ref!, [{ status: "FAILED", amount: amount! }]);
          expect([await cart.ask(), await cart.cancel()]).toEqual(["settled", "paid"]);
          gw.sslRows.delete(ref!);
          const [payment] = await container
            .resolve(Modules.PAYMENT)
            .listPayments({ payment_session_id: id } as never);
          // Staff can record a refund once no late notification can place the order any more.
          await container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw(`update payment set captured_at = now() - interval '1 hour' where id = ?`, [
              payment!.id,
            ]);
          const sentBack = (amount: number, refund_reference: string) =>
            api.post(
              `/admin/unsettled-payments/${payment!.id}/refund-sent`,
              { amount, refund_reference },
              { headers: owner, validateStatus: () => true },
            );
          const total = Number(data.amount);
          expect((await sentBack(100, "PART-1")).status).toBe(200);
          await blocked();
          expect((await sentBack(total - 100, "REST-1")).status).toBe(200);
          // Only the unpaid payment Medusa opened is left: pay that one, or cancel it.
          expect([await cart.ask(), await cart.cancel()]).toEqual(["open", "cancelled"]);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
          expect(await refundNeeded()).toHaveLength(1);
        });

        it("the same without an entry for staff: read from the payment itself (issue 1999)", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const { data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          jest
            .spyOn(container.resolve(Modules.ORDER), "addOrderTransactions")
            .mockRejectedValueOnce(new Error("order could not be saved"));
          const audit = container.resolve(AUDIT_LOG_MODULE) as unknown as {
            createAuditEntries: (...args: unknown[]) => Promise<unknown>;
          };
          const failing = jest
            .spyOn(audit, "createAuditEntries")
            .mockRejectedValue(new Error("the log could not be written"));
          expect((await cart.complete()).type).toBe("refused");
          failing.mockRestore();
          expect(await refundNeeded()).toEqual([]);
          expect([await cart.ask(), await cart.cancel()]).toEqual(["settled", "paid"]);

          // Also when the unpaid payment that Medusa opened instead is gone.
          await container.resolve(Modules.PAYMENT).deletePaymentSession((await cart.session()).id);
          for (const provider of [SSL_PROVIDER, COD_PROVIDER]) {
            const res = await cart.startPayment(provider);
            expect([res.status, res.data.code]).toEqual([409, "cart_paying"]);
          }
          expect((await cart.complete()).type).toBe("refused");
          expect(await container.resolve(Modules.ORDER).listOrders({})).toEqual([]);
        });

        /** The last piece, and a payment of it: the cart's own order holds the stock. */
        const lastPiece = async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await openCart();
          await trackStock(cart, 1);
          expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
          const { data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          return { ...cart, again: () => cart.startPayment(SSL_PROVIDER) };
        };
        const nothingForStaff = async () => {
          expect(await refundNeeded()).toEqual([]);
          expect(
            logged().filter((l) => /REFUND NEEDED|COULD NOT BE PLACED|too little stock/.test(l)),
          ).toEqual([]);
        };
        /** Waits until the gateway was asked `times` times about a payment. */
        const gatewayAsked = async (times: number) => {
          const asked = () => gw.requests.filter((r) => r.url.includes("merchantTransID")).length;
          for (let i = 0; asked() < times && i < 200; i++) {
            await new Promise((r) => setTimeout(r, 50));
          }
          expect(asked()).toBe(times);
        };

        it("pressed again while a slow gateway confirms the order: in progress, nothing for staff", async () => {
          const cart = await lastPiece();
          let answer!: () => void;
          gw.slow = new Promise((r) => (answer = r));
          const first = cart.complete();
          await gatewayAsked(1);
          const again = await cart.again();
          expect([again.status, again.data.code]).toEqual([409, "cart_paying"]);
          answer();
          expect((await first).type).toBe("order");
          await nothingForStaff();
        });

        it("the order is made while the gateway is asked about the payment: the same", async () => {
          const cart = await lastPiece();
          const inventory = container.resolve(Modules.INVENTORY);
          // Short for a moment, as when the order's hold is saved before the cart is marked.
          const [item] = await inventory.listInventoryItems({ sku: "TRACKED" });
          const [held] = await inventory.createReservationItems([
            { inventory_item_id: item!.id, location_id: cart.locationId, quantity: 1 },
          ]);
          let answer!: () => void;
          gw.slow = new Promise((r) => (answer = r));
          const again = cart.ask();
          await gatewayAsked(1);
          await inventory.deleteReservationItems([held!.id]);
          const first = cart.complete();
          await gatewayAsked(2);
          answer();
          expect(await again).toBe("settled");
          expect((await first).type).toBe("order");
          await nothingForStaff();
        });

        it("pressed again just after the order was placed: in progress, not sold out", async () => {
          const cart = await lastPiece();
          expect((await cart.complete()).type).toBe("order");
          const again = await cart.again();
          expect([again.status, again.data.code]).toEqual([409, "cart_paying"]);
          await nothingForStaff();
        });

        it("marked as ordered long ago, but there is no order: the next try places it", async () => {
          const cart = await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
          const { data } = await cart.session();
          gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          await container.resolve(Modules.CART).updateCarts(cart.cartId, {
            completed_at: new Date(Date.now() - 11 * 60_000),
          } as never);
          expect((await cart.again()).data.code).toBe("cart_paying");
          expect(await refundNeeded()).toEqual([]);
          expect((await cart.complete()).type).toBe("order");
        });

        it("the gateway does not answer: the payment stays, and staff find its reference", async () => {
          const cart = await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
          const { ref } = (await cart.session()).data;
          gw.down = true;
          expect(await cart.ask()).toBe("unknown");
          expect(await cart.cancel()).toBe("unknown");
          expect((await cart.again()).data.code).toBe("cart_payment_open");
          const noted = await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "payment.unanswered" });
          expect(noted).toMatchObject([{ after: { reference: ref } }]);
          expect(await refundNeeded()).toEqual([]);
        });

        it.each(["sslcommerz", "bkash", "bkash, approved but not confirmed"])(
          "%s, not paid: no money is taken, nothing for staff, and after the cancel it is sold out",
          async (what) => {
            const bkash = what !== "sslcommerz";
            const cart = bkash
              ? await soldOut("bkash", BKASH_KEYS, BKASH_PROVIDER)
              : await soldOut("sslcommerz", SSL_KEYS, SSL_PROVIDER);
            const [payment] = [...gw.bkash.values()];
            if (what.includes("approved")) payment!.approved = true;
            expect(await cart.ask()).toBe("open");
            expect(await cart.cancel()).toBe("cancelled");
            const res = await cart.again();
            expect([res.status, res.data.code]).toEqual([400, "insufficient_inventory"]);
            if (bkash) expect(payment!.executed).toBe(0);
            expect(await refundNeeded()).toEqual([]);
          },
        );
      });

      describe("the stock runs out while the shopper pays, one line (issue 1820)", () => {
        const start = async (
          slug: string,
          keys: Record<string, string>,
          provider: string,
          lines?: (number | string)[],
        ) => {
          await switchOn(slug, keys);
          await api.post(
            "/admin/settings/order_alerts",
            { value: { emails: ["staff@example.test"] } },
            { headers: owner },
          );
          const cart = await openCart(DELIVERY_DHAKA, clients[0]!, {}, undefined, lines);
          expect((await cart.startPayment(provider)).status).toBe(200);
          const setStock = await trackStock(cart, 0);
          return { ...cart, setStock, data: (await cart.session()).data };
        };
        const startSsl = (lines?: (number | string)[]) =>
          start("sslcommerz", SSL_KEYS, SSL_PROVIDER, lines);
        /** Approved on bKash's page; the next execute takes the money. */
        const startBkash = async () => {
          const cart = await start("bkash", BKASH_KEYS, BKASH_PROVIDER);
          const [payment] = [...gw.bkash.values()];
          payment!.approved = true;
          return { ...cart, payment: payment! };
        };
        const level = async () => {
          const inventory = container.resolve(Modules.INVENTORY);
          const [item] = await inventory.listInventoryItems({ sku: "TRACKED" });
          const [l] = await inventory.listInventoryLevels({ inventory_item_id: item!.id });
          return [Number(l!.stocked_quantity), Number(l!.reserved_quantity)];
        };
        const orders = () => container.resolve(Modules.ORDER).listOrders({});
        const raw = (sql: string) =>
          container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(sql);
        const note = async () => (await cartNote()).note;
        const cartNote = async () =>
          (await raw("select data->>'execute_sent_at' as note, data from payment_session")).rows[0];
        const staffEmails = () =>
          container.resolve(Modules.NOTIFICATION).listNotifications({
            template: "staff-stock-short",
          } as never);
        const settled = () => new Promise((r) => setTimeout(r, 1500));

        it("SSLCOMMERZ, paid: one order, staff told once, the piece is not sold twice", async () => {
          const cart = await startSsl();
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          const { type, order } = await cart.complete();
          expect(type).toBe("order");
          expect((await cart.complete()).order!.id).toBe(order!.id);
          const again = { event: { name: "x", data: { id: order!.id } }, container } as never;
          await Promise.all([1, 2].map(() => orderPaidWithoutStock(again)));
          await settled();

          // Below zero, so nobody else gets a piece that is not there.
          expect(await level()).toEqual([0, 1]);
          const missing = [{ title: expect.stringMatching(/^Test camera/), short: 1 }];
          const { metadata } = await container.resolve(Modules.ORDER).retrieveOrder(order!.id);
          expect(metadata).toMatchObject({ stock_short: missing });
          expect((await paidWithoutStock()).map((e) => e.after)).toEqual([
            expect.objectContaining({ products: missing }),
          ]);
          expect(await staffEmails()).toEqual([
            expect.objectContaining({ to: "staff@example.test" }),
          ]);
          // The customer only learns that something is checked, not what or how many.
          const token = (await api.post(
            `/store/carts/${cart.cartId}/complete`,
            {},
            { headers: cart.headers },
          )) as { data: { order_token: string } };
          const seen = await api.get(`/store/orders/${order!.id}`, {
            headers: { ...cart.headers, "x-order-token": token.data.order_token },
          });
          expect(seen.data.order.metadata).toEqual({ stock_short: true });
          expect(await orderPayment(order!.id)).toHaveLength(1);
        });

        it("until the piece arrives: sold out for others, and packed early it stays visible", async () => {
          const cart = await startSsl();
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          const { order } = await cart.complete();
          const other = await api.post(
            "/store/carts",
            {
              region_id: (await container.resolve(Modules.REGION).listRegions())[0]!.id,
              items: [{ variant_id: cart.variantId, quantity: 1 }],
            },
            { headers: cart.store, validateStatus: () => true },
          );
          expect([other.status, other.data.code]).toEqual([400, "insufficient_inventory"]);
          // A piece that comes in goes to the order that waits for it, not back on sale.
          await cart.setStock(1);
          expect(await level()).toEqual([1, 1]);
          await cart.setStock(0);
          const { items } = await container
            .resolve(Modules.ORDER)
            .retrieveOrder(order!.id, { relations: ["items"] });
          const packed = await api.post(
            `/admin/orders/${order!.id}/fulfillments`,
            { items: [{ id: items![0]!.id, quantity: 1 }], location_id: cart.locationId },
            { headers: owner, validateStatus: () => true },
          );
          expect([packed.status, packed.data.message]).toEqual([200, undefined]);
          expect(await level()).toEqual([-1, 0]);
          // The event comes again, now that the order is packed: nothing changes, nobody is told again.
          await settled();
          const again = { event: { name: "x", data: { id: order!.id } }, container } as never;
          for (let i = 0; i < 2; i++) {
            await Promise.all([orderPaidWithoutStock(again), orderLineLocations(again)]);
          }
          expect(await level()).toEqual([-1, 0]);
          expect(await paidWithoutStock()).toHaveLength(1);
          expect(await staffEmails()).toHaveLength(1);
        });

        /** A paid order whose piece is missing, and what staff do with it (issue 2169). */
        const shortOrder = async (lines?: (number | string)[]) => {
          const cart = await startSsl(lines);
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          const order_id = (await cart.complete()).order!.id;
          const { items } = await container
            .resolve(Modules.ORDER)
            .retrieveOrder(order_id, { relations: ["items"] });
          const post = (path: string, body: object, headers = owner) =>
            api.post(`/admin/orders/${order_id}/${path}`, body, {
              headers,
              validateStatus: () => true,
            });
          return {
            ...cart,
            order_id,
            lineOf: (variantId: string) => items!.findIndex((i) => i.variant_id === variantId),
            /** `packed`: [line, quantity], one line and one piece when left out. */
            pack: (...packed: [number, number][]) =>
              post("fulfillments", {
                items: (packed.length ? packed : [[0, 1] as const]).map(([line, quantity]) => ({
                  id: items![line]!.id,
                  quantity,
                })),
              }),
            solve: (headers = owner) => post("stock-short/solved", {}, headers),
            use: (headers = owner) => post("use-reserved-pieces", {}, headers),
            queued: async (id = order_id) =>
              (await api.get("/admin/order-queue", { headers: owner })).data.orders.find(
                (o: { id: string }) => o.id === id,
              ).stock_short,
            /** In "Paid online: needs your attention" on the order queue. */
            listed: async () =>
              (await api.get("/admin/unsettled-payments", { headers: owner })).data.notes.some(
                (n: { order: { id: string } | null }) => n.order?.id === order_id,
              ),
          };
        };
        /** Another customer's order, paid on delivery, has this many of its pieces reserved. */
        const sellTo = async (variantId: string, quantity = 1) => {
          const cart = await openCart(DELIVERY_DHAKA, clients[0]!, {}, variantId, [quantity]);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
        };
        const audited = (action: string) =>
          container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE).listAuditEntries({ action });

        it("staff: another order's piece is not packed until they allow it; that order shows it", async () => {
          const order = await shortOrder();
          const seen = async (id: string) =>
            (await api.get(`/admin/orders/${id}/packing-locations`, { headers: owner })).data;
          expect(await order.queued()).toBe(true);
          await settled();
          expect(await order.listed()).toBe(true);
          expect(await seen(order.order_id)).toMatchObject({
            takes_reserved: false,
            without_stock: [expect.stringMatching(/^Test camera/)],
          });
          expect((await order.use()).status).toBe(400);
          // Two pieces came in: one waits for this order, the other one is sold to a second order.
          await order.setStock(2);
          const second = await openCart(DELIVERY_DHAKA, clients[0]!, {}, order.variantId);
          expect((await second.startPayment(COD_PROVIDER)).status).toBe(200);
          const other = (await second.complete()).order!.id;
          expect(await level()).toEqual([2, 2]);
          expect(await seen(other)).toMatchObject({ takes_reserved: false, without_stock: [] });
          // One of them is broken.
          await order.setStock(1);
          expect(await seen(order.order_id)).toMatchObject({ takes_reserved: true });
          const refused = await order.pack();
          expect([refused.status, refused.data.code]).toEqual([409, "takes_reserved"]);
          expect(await level()).toEqual([1, 2]);

          // Solved ends the notice and the customer's message, not this check.
          const viewer = (await staffUser(container, "support_readonly")).headers;
          expect((await order.solve(viewer)).status).toBe(403);
          expect(await order.listed()).toBe(true);
          const [first, again] = [await order.solve(), await order.solve()];
          expect([first.status, again.status]).toEqual([200, 200]);
          expect(again.data).toEqual(first.data);
          expect(await order.listed()).toBe(false);
          expect(first.data.stock_short_solved).toEqual({
            at: expect.any(String),
            by: expect.any(String),
          });
          expect(await audited("order.stock_short_solved")).toEqual([
            expect.objectContaining({
              actor_user_id: first.data.stock_short_solved.by,
              after: { products: [expect.objectContaining({ short: 1 })], how: "by staff" },
            }),
          ]);
          expect((await order.pack()).status).toBe(409);
          // None at all: no button that cannot help, and the refusal does not name it.
          await order.setStock(0);
          expect(await seen(order.order_id)).toMatchObject({ takes_reserved: false });
          expect((await order.use()).status).toBe(400);
          const none = await order.pack();
          expect(none.status).toBe(409);
          expect(none.data.message).not.toContain("Use reserved pieces");
          expect(refused.data.message).toContain("Use reserved pieces");
          await order.setStock(1);

          expect((await order.use(viewer)).status).toBe(403);
          const allowed = await order.use();
          expect(allowed.status).toBe(200);
          const twice = await order.use();
          expect([twice.status, twice.data]).toEqual([200, allowed.data]);
          expect(await seen(order.order_id)).toMatchObject({
            takes_reserved: false,
            without_stock: [],
          });
          expect(await order.queued()).toBe(false);
          expect(await audited("order.use_reserved_pieces")).toEqual([
            expect.objectContaining({
              entity_id: order.order_id,
              actor_user_id: allowed.data.use_reserved_pieces.by,
              after: { products: [expect.objectContaining({ short: 1 })] },
            }),
          ]);
          expect((await order.pack()).status).toBe(200);
          expect(await level()).toEqual([0, 1]);
          expect(await seen(other)).toMatchObject({
            takes_reserved: false,
            without_stock: [expect.stringMatching(/^Test camera/)],
          });
          expect(await order.queued(other)).toBe(true);
          expect(await order.queued()).toBe(false);
        });

        it("staff: the piece is there and packed, so the notice goes by itself, once", async () => {
          const order = await shortOrder();
          await order.setStock(1);
          expect((await order.pack()).status).toBe(200);
          await settled();
          expect(await order.queued()).toBe(false);
          expect(await order.listed()).toBe(false);
          expect((await order.solve()).status).toBe(200);
          expect(await audited("order.stock_short_solved")).toEqual([
            expect.objectContaining({ after: expect.objectContaining({ how: "packed" }) }),
          ]);
        });

        it("staff: two lines of one product in the same order are not in each other's way", async () => {
          const order = await shortOrder([1, 1]);
          await order.setStock(1);
          expect(await level()).toEqual([1, 2]);
          expect((await order.pack([0, 1])).status).toBe(200);
          expect(await level()).toEqual([0, 1]);
          // The second line's piece came in, and one more that is another order's.
          await order.setStock(2);
          await sellTo(order.variantId);
          expect((await order.pack([1, 1])).status).toBe(200);
          expect(await level()).toEqual([1, 1]);
        });

        it("staff: both lines packed at once count together, one alone is fine", async () => {
          const order = await shortOrder([1, 1]);
          await order.setStock(3);
          await sellTo(order.variantId);
          await order.setStock(2);
          const both = await order.pack([0, 1], [1, 1]);
          expect([both.status, both.data.code]).toEqual([409, "takes_reserved"]);
          expect(both.data.message).toContain("Use reserved pieces");
          expect(await level()).toEqual([2, 3]);
          expect((await order.pack([0, 1])).status).toBe(200);
          expect(await level()).toEqual([1, 2]);
        });

        it("staff: a product that is there is packed while another one of the order is missing", async () => {
          const there = await openCart();
          await trackStock(there, 5, "THERE");
          const order = await shortOrder([1, there.variantId]);
          await order.setStock(2);
          await sellTo(order.variantId);
          await order.setStock(0);
          const [missing, good] = [order.lineOf(order.variantId), order.lineOf(there.variantId)];
          expect((await order.pack([missing, 1])).status).toBe(409);
          expect((await order.pack([missing, 1], [good, 1])).status).toBe(409);
          expect((await order.pack([good, 1])).status).toBe(200);
          expect(await level()).toEqual([0, 2]);
        });

        it("staff: too few pieces for the whole order: no button is named; a line sent twice is refused", async () => {
          const order = await shortOrder([2]);
          await order.setStock(3);
          await sellTo(order.variantId);
          await order.setStock(1);
          const part = await order.pack([0, 1]);
          expect([part.status, part.data.code]).toEqual([409, "takes_reserved"]);
          expect(part.data.message).not.toContain("Use reserved pieces");
          expect((await order.use()).status).toBe(400);
          await order.setStock(2);
          expect((await order.pack([0, 2])).status).toBe(409);
          const twice = await order.pack([0, 1], [0, 1]);
          expect([twice.status, twice.data.type]).toEqual([400, "invalid_data"]);
          expect(await level()).toEqual([2, 3]);
        });

        it("nothing was missing: there is nothing to solve, and packing asks nothing", async () => {
          const cart = await startSsl();
          await cart.setStock(1);
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          const { order } = await cart.complete();
          const res = await api.post(
            `/admin/orders/${order!.id}/stock-short/solved`,
            {},
            { headers: owner, validateStatus: () => true },
          );
          expect(res.status).toBe(400);
          expect(await audited("order.stock_short_solved")).toEqual([]);
        });

        it("SSLCOMMERZ, not paid or no answer: no order, nothing held; paid later it is one", async () => {
          const cart = await startSsl();
          gw.down = true;
          expect((await cart.complete()).type).toBe("refused");
          gw.down = false;
          // Not paid is said as always, not as "sold out": the shop asks again.
          expect((await cart.complete()).error?.message).toMatch(
            /was not authorized with the provider/,
          );
          expect(await orders()).toHaveLength(0);
          expect(await level()).toEqual([0, 0]);
          expect((await cart.session()).status).toBe("pending");
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          expect((await cart.complete()).type).toBe("order");
        });

        it("nothing was missing: that stays the answer, also when the stock is gone at the event", async () => {
          const cart = await startSsl();
          await cart.setStock(1);
          gw.sslRows.set(cart.data.ref!, [{ status: "VALID", amount: cart.data.amount! }]);
          const { order } = await cart.complete();
          const { metadata } = await container.resolve(Modules.ORDER).retrieveOrder(order!.id);
          expect(metadata).toMatchObject({ stock_short: [] });
          await settled();
          await cart.setStock(0);
          await orderPaidWithoutStock({
            event: { name: "x", data: { id: order!.id } },
            container,
          } as never);
          expect(await paidWithoutStock()).toHaveLength(0);
          expect(await staffEmails()).toHaveLength(0);
        });

        it("cash on delivery is refused as before", async () => {
          const cart = await startSsl();
          expect(await cart.cancel()).toBe("cancelled");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("refused");
          expect(await orders()).toHaveLength(0);
        });

        it("bKash, approved but never confirmed: refused before the money is taken", async () => {
          const cart = await startBkash();
          expect(await note()).toBeNull();
          // The shopper is told that no money was taken, without Medusa's internal ids.
          // The storefront knows this case by its text (lib/actions/checkout.ts SOLD_OUT).
          const notCharged = {
            type: "not_allowed",
            code: "sold_out_not_charged",
            message: "Sold out before the payment was confirmed. No money was taken.",
          };
          expect((await cart.complete()).error).toEqual(notCharged);
          // Also when bKash cannot say: we know that no execute was sent.
          gw.down = true;
          expect((await cart.complete()).error).toEqual(notCharged);
          expect(cart.payment.executed).toBe(0);
          expect(await note()).toBeNull();
          expect(await orders()).toHaveLength(0);
          expect(await level()).toEqual([0, 0]);
          // The way on for the shopper: cancel, and order what there is.
          gw.down = false;
          expect(await cart.ask()).toBe("open");
          expect(await cart.cancel()).toBe("cancelled");
          await cart.setStock(1);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
          expect(gw.requests.some((r) => r.url.endsWith("/payment/execute"))).toBe(false);
        });

        it("bKash, two lines of the last piece: refused before the money is taken too", async () => {
          const cart = await startBkash();
          expect(await cart.cancel()).toBe("cancelled");
          await cart.setStock(1);
          await api.post(
            `/store/carts/${cart.cartId}/line-items`,
            { variant_id: cart.variantId, quantity: 1 },
            { headers: cart.headers, validateStatus: () => true },
          );
          await cart.setStock(2);
          const line = { variant_id: cart.variantId, quantity: 1, metadata: { gift: "x" } };
          await api.post(`/store/carts/${cart.cartId}/line-items`, line, { headers: cart.headers });
          expect((await cart.startPayment(BKASH_PROVIDER)).status).toBe(200);
          const payment = [...gw.bkash.values()].at(-1)!;
          payment.approved = true;
          await cart.setStock(1);
          expect((await cart.complete()).type).toBe("refused");
          expect(payment.executed).toBe(0);
          expect(await level()).toEqual([1, 0]);
        });

        // A server that stops there leaves an order without its payment: issue 2119.
        it("bKash takes the money but its answer is lost, then the stock runs out: the order is placed", async () => {
          const cart = await startBkash();
          await cart.setStock(1);
          gw.loseExecute = true;
          expect((await cart.complete()).type).toBe("refused");
          expect([await note(), cart.payment.executed]).toEqual([expect.any(String), 1]);
          expect(await orders()).toHaveLength(0);
          await cart.setStock(0);
          gw.down = false;
          const { type, order } = await cart.complete();
          expect(type).toBe("order");
          expect((await orderPayment(order!.id))[0].data).toMatchObject({ trx_id: "TRX1" });
          await settled();
          expect(await paidWithoutStock()).toHaveLength(1);
        });

        it('bKash, an execute was sent: no second one while it says "not paid" or nothing; paid is an order', async () => {
          const cart = await startBkash();
          await noteExecute(cart.data.ref!);
          // Not "sold out", and no promise that no money was taken: the shop asks again.
          const open = { message: expect.stringMatching(/was not authorized with the provider/) };
          const refused = async () => {
            expect(await refuseShortOrder(container, cart.cartId)).toMatchObject(open);
            expect((await cart.complete()).error).toMatchObject(open);
            // Nor may the shopper take the payment off the cart: the money can still arrive.
            expect([await cart.ask(), await cart.cancel()]).toEqual(["unknown", "unknown"]);
            expect(cart.payment.executed).toBe(0);
          };
          await refused();
          gw.down = true;
          await refused();
          // bKash answers again while the checkout is still going on.
          gw.down = false;
          for (const n of [1, 2, 3]) {
            gw.unanswered = n;
            expect((await cart.complete()).type).toBe("refused");
            expect([n, cart.payment.executed]).toEqual([n, 0]);
            gw.unanswered = 0;
          }
          gw.down = true;
          // A session from before the note.
          await raw("update payment_session set data = data - 'execute_sent_at'");
          await refused();
          expect((await cart.session()).status).toBe("pending");
          expect(await level()).toEqual([0, 0]);
          // bKash took it after all.
          gw.down = false;
          cart.payment.executed = 1;
          expect((await cart.complete()).type).toBe("order");
        });

        it("the note cannot be saved: no execute is sent, the payment stays open", async () => {
          const cart = await startBkash();
          await cart.setStock(1);
          await raw(
            "create function no_note() returns trigger language plpgsql as $$ begin raise 'no'; end $$",
          );
          await raw(
            "create trigger no_note before update on payment_session for each row " +
              "when (new.data->>'execute_sent_at' is not null) execute function no_note()",
          );
          try {
            expect((await cart.complete()).type).toBe("refused");
          } finally {
            await raw("drop trigger no_note on payment_session");
            await raw("drop function no_note()");
          }
          expect((await cart.session()).status).toBe("pending");
          expect(logged().join("\n")).toContain("its note could not be saved");
          expect(cart.payment.executed).toBe(0);
          // Somebody else holds the row: it does not wait long, and nothing is sent.
          const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const trx = await pg.transaction();
          await trx.raw("select 1 from payment_session for update");
          const began = Date.now();
          await expect(noteExecute(cart.data.ref!)).rejects.toThrow(/lock timeout/);
          expect(Date.now() - began).toBeLessThan(6_000);
          await trx.rollback();
          expect(cart.payment.executed).toBe(0);
          expect((await cart.complete()).type).toBe("order");
        });

        // A Medusa upgrade must not break these unnoticed.
        it("the note is still there after a check without an answer and an updated session", async () => {
          const cart = await startBkash();
          await cart.setStock(1);
          gw.downAtExecute = true;
          expect((await cart.complete()).type).toBe("refused");
          const first = await note();
          expect(first).toBeTruthy();
          const payments = container.resolve(Modules.PAYMENT);
          const { id, data } = await cart.session();
          await payments.updatePaymentSession({
            id,
            data,
            currency_code: "bdt",
            amount: Number(cart.total),
          });
          expect(await note()).toBe(first);
          gw.down = gw.downAtExecute = false;
          // Never a second execute: bKash is only asked, until it says that the first one arrived.
          expect((await cart.complete()).type).toBe("refused");
          expect(cart.payment.executed).toBe(0);
          cart.payment.executed = 1;
          expect((await cart.complete()).type).toBe("order");
          // The time of the first one.
          expect(await note()).toBe(first);
        });

        it("a new payment does not inherit the note", async () => {
          const cart = await startBkash();
          await noteExecute(cart.data.ref!);
          await cart.setStock(1);
          // It may still be paid: no other payment, until its bKash id is past its life.
          expect((await cart.startPayment(BKASH_PROVIDER)).status).toBe(409);
          expect(await cart.cancel()).toBe("unknown");
          const dayAgo = new Date(Date.now() - 25 * 3600_000).toISOString();
          await raw(
            `update payment_session set data = data || jsonb_build_object('created_at', '${dayAgo}')`,
          );
          expect(await cart.cancel()).toBe("cancelled");
          expect((await cart.startPayment(BKASH_PROVIDER)).status).toBe(200);
          const { rows } = await raw(
            "select data->>'execute_sent_at' as note from payment_session where deleted_at is null",
          );
          expect(rows).toEqual([{ note: null }]);
        });
      });

      describe.each(["sslcommerz", "bkash"] as const)(
        "%s: two requests for one cart at the same moment (issue 1999)",
        (gateway) => {
          const provider = gateway === "bkash" ? BKASH_PROVIDER : SSL_PROVIDER;
          beforeEach(() => switchOn(gateway, gateway === "bkash" ? BKASH_KEYS : SSL_KEYS));

          /** The cart's total and its payment sessions. */
          const look = async (cartId: string) => {
            const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
              entity: "cart",
              fields: [
                "total",
                "items.id",
                "payment_collection.amount",
                "payment_collection.payment_sessions.id",
                "payment_collection.payment_sessions.amount",
                "payment_collection.payment_sessions.data",
              ],
              filters: { id: cartId },
            });
            const cart = JSON.parse(JSON.stringify(data[0])) as {
              total: number;
              items: { id: string }[];
              payment_collection: {
                amount: number;
                payment_sessions: { id: string; amount: number; data: { amount: string } }[];
              };
            };
            return { ...cart, sessions: cart.payment_collection.payment_sessions };
          };
          /** Both requests, the second one a little later, in either order. */
          const DELAYS = [0, 10, 30, 60, 120];
          type Answer = { status: number; data: unknown };
          const later = async <T>(ms: number, send: () => Promise<T>) => {
            await new Promise((resolve) => setTimeout(resolve, ms));
            return send();
          };
          const open = { status: 409, data: { code: "cart_payment_open" } };

          it("two starts: one payment, and the other request is told", async () => {
            for (const ms of DELAYS) {
              const cart = await openCart();
              const both = await Promise.all([
                cart.startPayment(provider),
                later(ms, () => cart.startPayment(provider)),
              ]);
              expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
              expect(both.find((r) => r.status === 409)).toMatchObject(open);
              expect((await look(cart.cartId)).sessions).toHaveLength(1);
            }
          });

          it("a change and a start: the payment is for the total the cart then has", async () => {
            for (const ms of [...DELAYS, ...DELAYS.map((d) => -d)]) {
              const cart = await openCart();
              const line = (await look(cart.cartId)).items[0]!.id;
              const [change, start] = await Promise.all([
                later<Answer>(Math.max(0, -ms), () =>
                  api.post(
                    `/store/carts/${cart.cartId}/line-items/${line}`,
                    { quantity: 2 },
                    { headers: cart.headers, validateStatus: () => true },
                  ),
                ),
                later<Answer>(Math.max(0, ms), () => cart.startPayment(provider)),
              ]);
              expect(start.status).toBe(200);
              if (change.status !== 200) expect(change).toMatchObject(open);
              const { total, payment_collection, sessions } = await look(cart.cartId);
              expect(sessions).toHaveLength(1);
              expect(payment_collection.amount).toBe(total);
              expect(sessions[0]!.amount).toBe(total);
              expect(Number(sessions[0]!.data.amount)).toBe(total);
              // The change that was answered with success is in the cart, a refused one is not.
              expect(total > 10_000).toBe(change.status === 200);
            }
          });

          it("a cash order and a start: the order or the payment, and the other is told", async () => {
            for (const ms of [...DELAYS, ...DELAYS.map((d) => -d)]) {
              const cart = await openCart();
              expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
              const [order, start] = await Promise.all([
                later<Answer>(Math.max(0, -ms), () =>
                  api.post(
                    `/store/carts/${cart.cartId}/complete`,
                    {},
                    { headers: cart.headers, validateStatus: () => true },
                  ),
                ),
                later<Answer>(Math.max(0, ms), () => cart.startPayment(provider)),
              ]);
              const { sessions } = await look(cart.cartId);
              expect(sessions).toHaveLength(1);
              const online = (await cart.session()).provider_id === provider;
              if (order.status === 200) {
                expect(order.data).toMatchObject({ type: "order" });
                expect(start).toMatchObject({ status: 409, data: { code: "cart_ordered" } });
                expect(online).toBe(false);
              } else {
                // Waited for its turn, or arrived after the start: then the gateway was asked.
                expect([400, 409]).toContain(order.status);
                if (order.status === 409) expect(order).toMatchObject(open);
                expect(start.status).toBe(200);
                expect(online).toBe(true);
              }
            }
          });

          it("a start and a cancel: what is cancelled is gone, what is open started after it", async () => {
            for (const ms of [...DELAYS, ...DELAYS.map((d) => -d)]) {
              const cart = await openCart();
              const ended: string[] = [];
              const [cancelled, start] = await Promise.all([
                later(Math.max(0, -ms), cart.cancel).finally(() => ended.push("cancel")),
                later<Answer>(Math.max(0, ms), () => cart.startPayment(provider)).finally(() =>
                  ended.push("start"),
                ),
              ]);
              expect(cancelled).toBe("cancelled");
              expect(start.status).toBe(200);
              const { total, payment_collection, sessions } = await look(cart.cartId);
              expect(payment_collection.amount).toBe(total);
              // Whichever had the second turn decides.
              expect(sessions).toHaveLength(ended[1] === "start" ? 1 : 0);
            }
          });
        },
      );

      describe("placing a cash order and starting a payment, one waiting for the other (issue 1999)", () => {
        beforeEach(() => switchOn("sslcommerz", SSL_KEYS));
        /** Runs `then` while the first call of a module's method is going on. */
        const during = (key: string, method: string, then: () => void) => {
          const service = container.resolve(key) as Record<string, (...a: unknown[]) => unknown>;
          const original = service[method]!.bind(service);
          let done = false;
          jest.spyOn(service, method).mockImplementation(async (...args: unknown[]) => {
            if (!done) {
              done = true;
              then();
              await new Promise((resolve) => setTimeout(resolve, 1_000));
            }
            return original(...args);
          });
        };
        const order = (cart: Awaited<ReturnType<typeof openCart>>) =>
          api.post(
            `/store/carts/${cart.cartId}/complete`,
            {},
            { headers: cart.headers, validateStatus: () => true },
          );

        it("the order came first: the payment is told that the cart is ordered", async () => {
          const cart = await openCart();
          await cart.startPayment(COD_PROVIDER);
          let start: ReturnType<typeof cart.startPayment> | undefined;
          during(Modules.ORDER, "createOrders", () => (start = cart.startPayment(SSL_PROVIDER)));
          expect((await order(cart)).data.type).toBe("order");
          expect(await start).toMatchObject({ status: 409, data: { code: "cart_ordered" } });
          expect((await cart.session()).provider_id).toBe(COD_PROVIDER);
          // Later too, from a page that is still open.
          expect((await cart.startPayment(SSL_PROVIDER)).data.code).toBe("cart_ordered");
          expect(gw.requests.filter((r) => r.url.endsWith("/gwprocess/v4/api.php"))).toEqual([]);
        });

        it("the payment came first: the order is told that a payment is open", async () => {
          const cart = await openCart();
          await cart.startPayment(COD_PROVIDER);
          let placing: ReturnType<typeof order> | undefined;
          during(Modules.PAYMENT, "createPaymentSession", () => (placing = order(cart)));
          expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
          expect(await placing).toMatchObject({ status: 409, data: { code: "cart_payment_open" } });
          const orders = await container.resolve(Modules.ORDER).listOrders({});
          expect(orders).toEqual([]);
          expect((await cart.session()).status).toBe("pending");
        });

        it("a cash order on its own gets its turn at once, and gives it back", async () => {
          const cart = await openCart();
          await cart.startPayment(COD_PROVIDER);
          const locking = container.resolve(Modules.LOCKING);
          const execute = locking.execute.bind(locking);
          const waited: number[] = [];
          jest.spyOn(locking, "execute").mockImplementation(async (keys, job, args) => {
            const at = Date.now();
            return execute(
              keys,
              async () => {
                if (keys === `cart-payment:${cart.cartId}`) waited.push(Date.now() - at);
                return job();
              },
              args,
            );
          });
          expect((await order(cart)).data.type).toBe("order");
          expect((await order(cart)).data.type).toBe("order"); // asked again: the same order
          expect(waited).toHaveLength(1);
          expect(waited[0]).toBeLessThan(100);
          // Free again: this would wait for a second at most.
          await execute(`cart-payment:${cart.cartId}`, async () => undefined, { timeout: 1 });
        });
      });

      describe("the customer's session ended while they were paying", () => {
        /** A signed-in customer's cart with a payment open at the gateway. */
        async function paying(provider: string) {
          const seeded = await seedStore(container, clients[0]!);
          const pk = { "x-publishable-api-key": seeded.publishableKey };
          const owner = await newCustomer(api, pk, "owner@example.test");
          const cart = await openCart(DELIVERY_DHAKA, clients[0]!, {
            authorization: owner.headers.authorization,
          });
          expect((await cart.startPayment(provider)).status).toBe(200);
          const as =
            (headers: Record<string, string>) =>
            (method: "get" | "post", path = "", body: object = {}) =>
              method === "get"
                ? api.get(`/store/carts/${cart.cartId}${path}`, {
                    headers,
                    validateStatus: () => true,
                  })
                : api.post(`/store/carts/${cart.cartId}${path}`, body, {
                    headers,
                    validateStatus: () => true,
                  });
          const ownOrders = async () =>
            (await api.get("/store/orders", { headers: owner.headers })).data.orders as {
              id: string;
            }[];
          return { ...cart, pk, guest: as(pk), as, ownOrders };
        }
        /** All that anybody but the customer is told once the order is there. */
        const RECEIVED = {
          type: "not_allowed",
          code: "cart_paid",
          message: "The payment for this cart was received.",
        };
        const paid = async (cart: { session: () => Promise<{ data: Record<string, string> }> }) => {
          const { ref, amount } = (await cart.session()).data;
          gw.sslRows.set(ref!, [{ status: "VALID", amount: amount! }]);
        };

        it("the cart is not swapped or changed, and the payment still becomes the customer's order", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await paying(SSL_PROVIDER);
          for (const [method, path, body] of [
            ["get", ""],
            ["post", ""],
            ["post", "/renew"],
            ["post", "/line-items", { variant_id: "variant_x", quantity: 1 }],
            ["get", "/payment-methods"],
          ] as const) {
            const res = await cart.guest(method, path, body);
            expect([path, res.status, res.data.code]).toEqual([path, 409, "cart_paying"]);
            expect(JSON.stringify(res.data)).not.toContain("example.test");
          }
          // Not paid yet: no order, and still the same cart.
          const early = await cart.guest("post", "/complete");
          expect(early.data.type).not.toBe("order");
          expect(JSON.stringify(early.data)).not.toContain("example.test");
          expect((await cart.guest("post", "/renew")).status).toBe(409);

          await paid(cart);
          const done = await cart.guest("post", "/complete");
          expect(done.data).toMatchObject({
            type: "order",
            order_token: expect.any(String),
            guest_return: true,
          });
          expect((await cart.ownOrders()).map((o) => o.id)).toEqual([done.data.order.id]);
          // Reload of the return page: the same order.
          const again = await cart.guest("post", "/complete");
          expect(again.data.order.id).toBe(done.data.order.id);
        });

        it("another customer on the browser: it completes for the one who paid, and shows nothing", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const other = await paying(SSL_PROVIDER);
          await paid(other);
          const b = await newCustomer(api, other.pk, "other@example.test");
          const refused = await other.as(b.headers)("post", "/complete");
          expect([refused.status, JSON.stringify(refused.data)]).toEqual([
            409,
            expect.not.stringMatching(/example\.test|order_|Shopper/),
          ]);
          expect(await other.ownOrders()).toHaveLength(1);
        });

        it("an old payment completes for the customer; a guest is told nothing", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await paying(SSL_PROVIDER);
          await paid(cart);
          await container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw("update payment_session set created_at = now() - interval '61 minutes'");
          const late = await cart.guest("post", "/complete");
          expect([late.status, late.data]).toEqual([409, RECEIVED]);
          expect(await cart.ownOrders()).toHaveLength(1);
          expect((await cart.guest("get")).data).toEqual(RECEIVED);
        });

        it("a payment nobody finished: after an hour a new cart; paid late, it is the customer's order", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await paying(SSL_PROVIDER);
          const startedAgo = (minutes: number) =>
            container
              .resolve(ContainerRegistrationKeys.PG_CONNECTION)
              .raw(`update payment_session set created_at = now() - interval '${minutes} minutes'`);
          await startedAgo(58);
          expect((await cart.guest("post", "/renew")).data.code).toBe("cart_paying");

          await startedAgo(61);
          expect((await cart.guest("get")).data.code).toBe("cart_not_yours");
          // The gateway knows of no payment: asking it changes nothing, and it does not hold the cart.
          expect((await cart.guest("post", "/complete")).data.type).not.toBe("order");
          expect((await cart.session()).status).toBe("pending");
          const renewed = await cart.guest("post", "/renew");
          expect(renewed.status).toBe(200);

          await paid(cart);
          const late = await cart.guest("post", "/complete");
          expect([late.status, late.data]).toEqual([409, RECEIVED]);
          expect(await cart.ownOrders()).toHaveLength(1);
          // The new cart is untouched by it, and still the guest's.
          const mine = await api.get(`/store/carts/${renewed.data.cart_id}`, {
            headers: cart.pk,
          });
          expect(mine.data.cart).toMatchObject({ email: null, completed_at: null });
          expect(mine.data.cart.items).toHaveLength(1);
        });

        describe("started 61 minutes ago and never finished: the gateway is asked before a new cart", () => {
          const old = async () => {
            await switchOn("sslcommerz", SSL_KEYS);
            const cart = await paying(SSL_PROVIDER);
            await container
              .resolve(ContainerRegistrationKeys.PG_CONNECTION)
              .raw("update payment_session set created_at = now() - interval '61 minutes'");
            return { ...cart, ref: (await cart.session()).data.ref! };
          };
          const asked = () => gw.requests.filter((r) => r.url.includes("merchantTransID")).length;

          it("paid: the order is the customer's, there is no new cart, and the shopper is told", async () => {
            const cart = await old();
            await paid(cart);
            const both = await Promise.all([
              cart.guest("post", "/renew"),
              cart.guest("post", "/renew"),
            ]);
            for (const res of both) expect([res.status, res.data]).toEqual([409, RECEIVED]);
            expect(asked()).toBe(1);
            expect(await cart.ownOrders()).toHaveLength(1);
            // Every later request says the same, so the shopper hears it whichever page asked.
            expect((await cart.guest("get")).data).toEqual(RECEIVED);
            const b = await newCustomer(api, cart.pk, "other@example.test");
            expect((await cart.as(b.headers)("post", "/renew")).data).toEqual(RECEIVED);
            expect(await cart.ownOrders()).toHaveLength(1);
          });

          it("not paid: a new cart; two calls at once ask once and get the same one", async () => {
            const cart = await old();
            const both = await Promise.all([
              cart.guest("post", "/renew"),
              cart.guest("post", "/renew"),
            ]);
            expect(both.map((r) => r.status)).toEqual([200, 200]);
            expect(both[0]!.data.cart_id).not.toBe(cart.cartId);
            expect(both[1]!.data.cart_id).toBe(both[0]!.data.cart_id);
            expect(asked()).toBe(1);
            expect(await cart.ownOrders()).toHaveLength(0);
            expect(logged().join("\n")).not.toContain("could not be checked");
          });

          /** The cart's product becomes a tracked one with nothing left: no order can be placed. */
          const soldOut = async (cart: { variantId: string; locationId: string }) => {
            const inventory = container.resolve(Modules.INVENTORY);
            const [item] = await inventory.createInventoryItems([{ sku: "GONE" }]);
            await inventory.createInventoryLevels([
              { inventory_item_id: item!.id, location_id: cart.locationId, stocked_quantity: 0 },
            ]);
            await container.resolve(ContainerRegistrationKeys.LINK).create({
              [Modules.PRODUCT]: { variant_id: cart.variantId },
              [Modules.INVENTORY]: { inventory_item_id: item!.id },
              data: { required_quantity: 1 },
            });
            await container
              .resolve(Modules.PRODUCT)
              .updateProductVariants(cart.variantId, { manage_inventory: true });
          };

          it("paid, and sold out meanwhile: the order is the customer's all the same (issue 1820)", async () => {
            const cart = await old();
            await paid(cart);
            await soldOut(cart);
            expect((await cart.guest("post", "/renew")).data).toEqual(RECEIVED);
            expect(await cart.ownOrders()).toHaveLength(1);
          });

          it("paid, but the order cannot be placed: no new cart, and staff get the reference", async () => {
            const cart = await old();
            await paid(cart);
            // No delivery option any more: a reason of another kind than the stock.
            await container
              .resolve(ContainerRegistrationKeys.PG_CONNECTION)
              .raw("update cart_shipping_method set deleted_at = now()");
            const res = await cart.guest("post", "/renew");
            expect([res.status, res.data.code]).toEqual([409, "cart_paying"]);
            expect(await cart.ownOrders()).toHaveLength(0);
            const line = logged().find((l) => l.includes("COULD NOT BE PLACED"));
            expect(line).toContain(`reference ${cart.ref}: call the customer`);
            // Why: the step and the kind of error, not its text.
            expect(logged().find((l) => l.includes("not placed as an order"))).toMatch(
              new RegExp(`reference ${cart.ref}, failed: [\\w-]+ \\(\\w+\\)$`),
            );
            expect(logged().join("\n")).not.toMatch(/example\.test|Shopper|01700000000/);
          });

          it("not paid, and the order could not be placed anyway: a new cart, nothing for staff", async () => {
            const cart = await old();
            await soldOut(cart);
            expect((await cart.guest("post", "/renew")).status).toBe(200);
            expect(logged().join("\n")).not.toMatch(/COULD NOT BE PLACED|could not be checked/);
          });

          it("bKash, approved but never confirmed: only asked, so no money is taken for no order", async () => {
            await switchOn("bkash", BKASH_KEYS);
            const cart = await paying(BKASH_PROVIDER);
            const [payment] = [...gw.bkash.values()];
            payment!.approved = true;
            await soldOut(cart);
            await container
              .resolve(ContainerRegistrationKeys.PG_CONNECTION)
              .raw("update payment_session set created_at = now() - interval '61 minutes'");
            expect((await cart.guest("post", "/renew")).status).toBe(200);
            expect(payment!.executed).toBe(0);
          });

          it("the gateway cannot be reached: a new cart, and staff get the reference", async () => {
            const cart = await old();
            gw.down = true;
            expect((await cart.guest("post", "/renew")).status).toBe(200);
            const line = logged().find((l) => l.includes("could not be checked"));
            expect(line).toContain(`reference ${cart.ref}: check the merchant panel`);
            expect(line).not.toMatch(/example\.test|Shopper|01700000000/);
          });

          it("the gateway is slow: the shopper does not wait for it, and a late yes is still the order", async () => {
            const cart = await old();
            await paid(cart);
            let answer = () => {};
            gw.slow = new Promise((r) => (answer = r));
            const start = Date.now();
            const both = await Promise.all([
              cart.guest("post", "/renew"),
              cart.guest("post", "/renew"),
            ]);
            expect(Date.now() - start).toBeLessThan(15_000);
            expect(both.map((r) => r.status)).toEqual([200, 200]);
            expect(both[1]!.data.cart_id).toBe(both[0]!.data.cart_id);
            expect(asked()).toBe(1);
            expect(logged().some((l) => l.includes(`checked, reference ${cart.ref}`))).toBe(true);

            answer();
            for (let i = 0; i < 40 && !(await cart.ownOrders()).length; i++) {
              await new Promise((r) => setTimeout(r, 500));
            }
            expect(await cart.ownOrders()).toHaveLength(1);
          });
        });

        it("the gateway said no: the products go on in a new cart", async () => {
          await switchOn("bkash", BKASH_KEYS);
          const cart = await paying(BKASH_PROVIDER);
          expect((await cart.guest("post", "/renew")).status).toBe(409);
          expect((await cart.guest("post", "/complete")).data.type).not.toBe("order");
          expect((await cart.session()).status).toBe("error");
          const renewed = await cart.guest("post", "/renew");
          expect(renewed.status).toBe(200);
          expect(renewed.data.cart_id).not.toBe(cart.cartId);
          expect(await cart.ownOrders()).toHaveLength(0);
        });
      });

      it("switching a gateway off hides it and stops new payments", async () => {
        await switchOn("sslcommerz", SSL_KEYS);
        const cart = await openCart();
        expect((await cart.methods()).payment_methods).toEqual([cod, ssl]);
        await save("sslcommerz", { enabled: "off" });
        expect((await cart.methods()).payment_methods).toEqual([cod]);
        expect((await cart.startPayment(SSL_PROVIDER)).status).toBeGreaterThanOrEqual(400);
      });

      it("the footer's payment marks follow what checkout offers (issue 945)", async () => {
        const seeded = await seedStore(container, clients[0]!);
        const marks = async () => {
          const { payment_marks, payment_gateway } = (
            await api.get("/store/settings/storefront", {
              headers: { "x-publishable-api-key": seeded.publishableKey },
            })
          ).data.storefront;
          return { payment_marks, payment_gateway };
        };
        const none = { payment_marks: [], payment_gateway: null };
        expect(await marks()).toEqual(none);

        // Keys without the switch, or the switch without keys: checkout offers nothing online.
        await save("sslcommerz", { mode: "sandbox", ...SSL_KEYS });
        await save("bkash", { enabled: "on", mode: "sandbox" });
        expect(await marks()).toEqual(none);

        await save("sslcommerz", { enabled: "on" });
        expect(await marks()).toEqual({
          payment_marks: ["visa", "mastercard", "amex"],
          payment_gateway: "SSLCOMMERZ",
        });
        await save("bkash", { enabled: "on", mode: "sandbox", ...BKASH_KEYS });
        expect(await marks()).toEqual({
          payment_marks: ["bkash", "visa", "mastercard", "amex"],
          payment_gateway: "SSLCOMMERZ",
        });
        const cart = await openCart();
        expect((await cart.methods()).payment_methods).toEqual([cod, ssl, bkash]);

        await save("sslcommerz", { enabled: "off" });
        expect(await marks()).toEqual({ payment_marks: ["bkash"], payment_gateway: null });
        expect((await cart.methods()).payment_methods).toEqual([cod, bkash]);
        await save("bkash", { enabled: "off" });
        expect(await marks()).toEqual(none);
      });

      describe("online-payment fee (issue 494)", () => {
        const NAMES: Record<string, { en: string; bn: string }> = {
          cod: { en: "Cash on Delivery", bn: "ক্যাশ অন ডেলিভারি" },
          showroom: { en: "Pay at showroom", bn: "শোরুমে পেমেন্ট" },
          sslcommerz: { en: "Card, mobile banking or net banking", bn: "" },
          bkash: { en: "bKash", bn: "bKash" },
        };
        const rules = (fees: Record<string, unknown>) => ({
          methods: Object.keys(NAMES).map((code) => ({
            code,
            name: NAMES[code],
            min_order: null,
            max_order: null,
            districts: [],
            fee_percent: fees[code] ?? 0,
          })),
        });
        const setFees = (fees: Record<string, unknown>, headers: object = owner) =>
          api.post(
            "/admin/settings/payments",
            { value: rules(fees) },
            { headers, validateStatus: () => true },
          );
        const fee = (base: number, percent: number) => Math.ceil((base * percent) / 100);
        const query = () => container.resolve(ContainerRegistrationKeys.QUERY);
        const cartRow = async (cartId: string) => {
          const { data } = await query().graph({
            entity: "cart",
            fields: [
              "total",
              "item_total",
              "shipping_total",
              "items.id",
              "items.title",
              "items.variant_id",
              "items.unit_price",
              "items.quantity",
              "items.metadata",
              "payment_collection.amount",
            ],
            filters: { id: cartId },
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const c = data[0] as any;
          const feeLines = (c.items as { metadata?: { payment_fee?: unknown } | null }[]).filter(
            (i) => i.metadata?.payment_fee,
          );
          return {
            total: Number(c.total),
            shipping: Number(c.shipping_total),
            collection: Number(c.payment_collection?.amount),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            items: c.items as any[],
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            fee: feeLines.reduce((n: number, i: any) => n + Number(i.unit_price) * i.quantity, 0),
            feeLines: feeLines.length,
          };
        };
        const storeHeaders = async () => ({
          "x-publishable-api-key": (await seedStore(container, clients[0]!)).publishableKey,
        });

        it("settings: Owner sets a percent per online method; audited; Manager refused; bad values refused", async () => {
          await seedStore(container, clients[0]!);
          const saved = await setFees({ bkash: 1.5, sslcommerz: 2 });
          expect(saved.status).toBe(200);
          expect(
            (saved.data.value.methods as { code: string; fee_percent: number }[]).map((m) => [
              m.code,
              m.fee_percent,
            ]),
          ).toEqual([
            ["cod", 0],
            ["showroom", 0],
            ["sslcommerz", 2],
            ["bkash", 1.5],
          ]);
          const [entry] = await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "settings.payments.update" });
          expect(entry?.after).toMatchObject({
            methods: expect.arrayContaining([
              expect.objectContaining({ code: "bkash", fee_percent: 1.5 }),
            ]),
          });

          const manager = (await staffUser(container, "manager")).headers;
          expect((await setFees({ bkash: 5 }, manager)).status).toBe(403);
          for (const bad of [{ bkash: 10.5 }, { bkash: -1 }, { bkash: 1.234 }, { cod: 1 }]) {
            expect([bad, (await setFees(bad)).status]).toEqual([bad, 400]);
          }
          // Nothing changed by the refused saves.
          const now = await api.get("/admin/settings/payments", { headers: owner });
          expect(
            (now.data.value.methods as { code: string; fee_percent: number }[]).find(
              (m) => m.code === "bkash",
            )?.fee_percent,
          ).toBe(1.5);
        });

        it("bKash: the session, the gateway and the order carry items + delivery + fee; COD carries none", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 2 })).status).toBe(200);
          const cart = await openCart();
          const before = await cartRow(cart.cartId);
          expect(before.feeLines).toBe(0);
          expect((await cart.methods()).payment_methods).toEqual([
            cod,
            { ...bkash, fee_percent: 2 },
          ]);

          // The shopper cannot choose the amount: data is shown on the gateway page only.
          expect((await cart.startPayment(BKASH_PROVIDER, { amount: "1.00" })).status).toBe(200);
          const withFee = await cartRow(cart.cartId);
          const expected = before.total + fee(before.total, 2);
          expect(withFee.fee).toBe(fee(before.total, 2));
          expect(withFee.feeLines).toBe(1);
          expect(withFee.total).toBe(expected);
          expect(withFee.collection).toBe(expected);
          expect(withFee.shipping).toBe(before.shipping);
          const create = gw.requests.find((r) => r.url.endsWith("/payment/create"))!;
          expect(JSON.parse(create.body).amount).toBe(expected.toFixed(2));
          expect((await cart.session()).data.amount).toBe(expected.toFixed(2));
          // The fee never counts as items for the min/max rules or the list.
          expect((await cart.methods()).payment_methods).toEqual([
            cod,
            { ...bkash, fee_percent: 2 },
          ]);

          // Cancelled and switched to cash on delivery: no fee.
          expect(await cart.cancel()).toBe("cancelled");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          const codCart = await cartRow(cart.cartId);
          expect(codCart.feeLines).toBe(0);
          expect(codCart.total).toBe(before.total);
          expect(codCart.collection).toBe(before.total);

          // Back to bKash and paid: the order total includes the fee, as one line that is no
          // product (no variant, nothing to ship).
          await cart.startPayment(BKASH_PROVIDER);
          const paymentId = [...gw.bkash.keys()].at(-1)!;
          gw.bkash.get(paymentId)!.approved = true;
          const done = await cart.complete();
          expect(done.type).toBe("order");
          const { data: orders } = await query().graph({
            entity: "order",
            fields: [
              "total",
              "shipping_total",
              "items.variant_id",
              "items.unit_price",
              "items.requires_shipping",
              "items.metadata",
            ],
            filters: { id: done.order!.id },
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const order = orders[0] as any;
          expect(Number(order.total)).toBe(expected);
          expect(Number(order.shipping_total)).toBe(before.shipping);
          const feeItem = order.items.find(
            (i: { metadata?: { payment_fee?: unknown } }) => i.metadata?.payment_fee,
          );
          expect(feeItem).toMatchObject({
            variant_id: null,
            requires_shipping: false,
            metadata: { payment_fee: { code: "bkash", percent: 2 } },
          });
          expect(Number(feeItem.unit_price)).toBe(fee(before.total, 2));
          const payments = await orderPayment(done.order!.id);
          expect(payments[0]).toMatchObject({ provider_id: BKASH_PROVIDER, amount: expected });
        });

        it("a failed payment with a fee that was paid after all: one order with its fee (issue 2101)", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          expect((await setFees({ sslcommerz: 2 })).status).toBe(200);
          const cart = await openCart();
          const before = await cartRow(cart.cartId);
          expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
          const { ref, amount } = (await cart.session()).data;
          gw.sslRows.set(ref!, [{ status: "FAILED", amount: amount! }]);
          expect((await cart.complete()).type).toBe("refused");
          gw.sslRows.set(ref!, [{ status: "VALID", amount: amount! }]);
          for (const next of [COD_PROVIDER, SSL_PROVIDER]) {
            expect((await cart.startPayment(next)).status).toBe(409);
          }
          expect((await cartRow(cart.cartId)).fee).toBe(fee(before.total, 2));
          const done = await cart.complete();
          expect(done.type).toBe("order");
          const payments = await orderPayment(done.order!.id);
          expect(payments).toHaveLength(1);
          expect(payments[0].amount).toBe(before.total + fee(before.total, 2));
        });

        it("the fee is the same however the path is written", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 2 })).status).toBe(200);
          const cart = await openCart();
          const before = await cartRow(cart.cartId);
          const id = cart.collectionId;
          for (const path of [
            `/store/Payment-Collections/${id}/payment-sessions`,
            `/store/payment-collections/${id.replace("_", "%5F")}/payment-sessions/`,
          ]) {
            expect(await cart.cancel()).toBe("cancelled");
            expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
            expect((await cartRow(cart.cartId)).feeLines).toBe(0);
            const res = await api.post(
              path,
              { provider_id: BKASH_PROVIDER },
              { headers: cart.headers },
            );
            expect(res.status).toBe(200);
            const after = await cartRow(cart.cartId);
            expect([path, after.feeLines, after.fee]).toEqual([path, 1, fee(before.total, 2)]);
            expect((await cart.session()).data.amount).toBe(after.total.toFixed(2));
          }
        });

        it("SSLCOMMERZ: the fee follows items, delivery and the method; 0 % adds nothing", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          expect((await setFees({ sslcommerz: 2.5 })).status).toBe(200);
          const cart = await openCart();
          const headers = await storeHeaders();
          const base1 = (await cartRow(cart.cartId)).total;
          await cart.startPayment(SSL_PROVIDER);
          expect((await cartRow(cart.cartId)).fee).toBe(fee(base1, 2.5));
          let init = new URLSearchParams(gw.requests.at(-1)!.body);
          expect(init.get("total_amount")).toBe((base1 + fee(base1, 2.5)).toFixed(2));

          // Items change: the fee comes back on the next session, worked out on the new total.
          expect(await cart.cancel()).toBe("cancelled");
          const line = (await cartRow(cart.cartId)).items.find((i) => i.variant_id)!;
          await api.post(
            `/store/carts/${cart.cartId}/line-items/${line.id}`,
            { quantity: 2 },
            { headers },
          );
          const changed = await cartRow(cart.cartId);
          expect(changed.feeLines).toBe(0);
          expect(changed.collection).toBe(changed.total);
          await cart.startPayment(SSL_PROVIDER);
          const base2 = changed.total;
          expect(base2).toBeGreaterThan(base1);
          expect((await cartRow(cart.cartId)).total).toBe(base2 + fee(base2, 2.5));

          // Delivery changes: the same.
          expect(await cart.cancel()).toBe("cancelled");
          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          await api.post(
            `/store/carts/${cart.cartId}/shipping-methods`,
            { option_id: options.find((o) => o.type.code === STORE_PICKUP)!.id },
            { headers },
          );
          const pickup = await cartRow(cart.cartId);
          expect(pickup.feeLines).toBe(0);
          await cart.startPayment(SSL_PROVIDER);
          expect((await cartRow(cart.cartId)).total).toBe(pickup.total + fee(pickup.total, 2.5));
          init = new URLSearchParams(gw.requests.at(-1)!.body);
          expect(init.get("total_amount")).toBe((pickup.total + fee(pickup.total, 2.5)).toFixed(2));

          // Fee set to 0: the session is opened for the cart total as before.
          expect(await cart.cancel()).toBe("cancelled");
          expect((await setFees({ sslcommerz: 0 })).status).toBe(200);
          await cart.startPayment(SSL_PROVIDER);
          const none = await cartRow(cart.cartId);
          expect(none.feeLines).toBe(0);
          expect(none.total).toBe(pickup.total);
          init = new URLSearchParams(gw.requests.at(-1)!.body);
          expect(init.get("total_amount")).toBe(pickup.total.toFixed(2));
          expect((await cart.session()).data.amount).toBe(pickup.total.toFixed(2));
        });

        it("free delivery is decided on the items before the fee", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 10 })).status).toBe(200);
          // Items ৳5,000: below a ৳5,100 threshold, while items + a 10 % fee would pass it.
          expect(
            (
              await api.post(
                "/admin/settings/delivery",
                { value: { free_over: 5100 } },
                {
                  headers: owner,
                },
              )
            ).status,
          ).toBe(200);
          const cart = await openCart();
          const before = await cartRow(cart.cartId);
          expect(before.shipping).toBeGreaterThan(0);
          await cart.startPayment(BKASH_PROVIDER);
          const after = await cartRow(cart.cartId);
          expect(after.shipping).toBe(before.shipping);
          expect(after.total).toBe(before.total + fee(before.total, 10));
          // The payment fails (its fee stays until the cart changes); choosing the delivery again
          // with the fee still on the cart: the refresh drops the
          // fee before delivery is priced again, so delivery stays charged. (Medusa's option
          // list prices the cart as it is: the storefront drops a fee a failed payment left
          // before it shows delivery again.)
          expect((await cart.complete()).type).toBe("refused");
          expect((await cartRow(cart.cartId)).feeLines).toBe(1);
          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          await api.post(
            `/store/carts/${cart.cartId}/shipping-methods`,
            { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
            { headers: await storeHeaders() },
          );
          const again = await cartRow(cart.cartId);
          expect(again.feeLines).toBe(0);
          expect(again.shipping).toBe(before.shipping);
          await cart.startPayment(BKASH_PROVIDER);
          gw.bkash.get([...gw.bkash.keys()].at(-1)!)!.approved = true;
          const done = await cart.complete();
          const { data } = await query().graph({
            entity: "order",
            fields: ["total", "shipping_total"],
            filters: { id: done.order!.id },
          });
          expect(Number((data[0] as { shipping_total: number }).shipping_total)).toBe(
            before.shipping,
          );
          expect(Number((data[0] as { total: number }).total)).toBe(
            before.total + fee(before.total, 10),
          );
        });

        it("a coupon (issue 912): the fee is a percent of the discounted total, and a coupon change drops it until the next session", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 2 })).status).toBe(200);
          const promo = await api.post(
            "/admin/promotions",
            {
              code: "SAVE10",
              type: "standard",
              status: "active",
              application_method: {
                type: "percentage",
                target_type: "order",
                allocation: "across",
                value: 10,
                currency_code: "bdt",
              },
            },
            { headers: owner, validateStatus: () => true },
          );
          expect(promo.status).toBe(200);
          const cart = await openCart();
          const headers = await storeHeaders();
          const coupon = `/store/carts/${cart.cartId}/coupon`;
          const full = await cartRow(cart.cartId);
          const items = full.total - full.shipping;
          const discounted = full.total - items / 10;

          // A session is open at full price, with its fee line on the cart.
          await cart.startPayment(BKASH_PROVIDER);
          expect((await cartRow(cart.cartId)).total).toBe(full.total + fee(full.total, 2));

          // The coupon goes on: the old fee is gone and the collection is the discounted total.
          expect(await cart.cancel()).toBe("cancelled");
          expect((await api.post(coupon, { code: "SAVE10" }, { headers })).status).toBe(200);
          const withCoupon = await cartRow(cart.cartId);
          expect(withCoupon.feeLines).toBe(0);
          expect(withCoupon.total).toBe(discounted);
          expect(withCoupon.collection).toBe(discounted);
          expect(withCoupon.shipping).toBe(full.shipping);

          // The next session: fee on items after the coupon + delivery; the fee itself is
          // never discounted.
          await cart.startPayment(BKASH_PROVIDER);
          const paying = await cartRow(cart.cartId);
          expect(paying.fee).toBe(fee(discounted, 2));
          expect(paying.total).toBe(discounted + fee(discounted, 2));
          expect(paying.collection).toBe(paying.total);
          expect((await cart.session()).data.amount).toBe(paying.total.toFixed(2));

          // The coupon comes off: again no stale fee, and the full total.
          expect(await cart.cancel()).toBe("cancelled");
          expect((await api.delete(coupon, { headers })).status).toBe(200);
          const without = await cartRow(cart.cartId);
          expect(without.feeLines).toBe(0);
          expect(without.total).toBe(full.total);
          expect(without.collection).toBe(full.total);

          // Applied again and paid: the order carries the discount and the fee on what is paid.
          expect((await api.post(coupon, { code: "SAVE10" }, { headers })).status).toBe(200);
          await cart.startPayment(BKASH_PROVIDER);
          gw.bkash.get([...gw.bkash.keys()].at(-1)!)!.approved = true;
          const done = await cart.complete();
          expect(done.type).toBe("order");
          const { data } = await query().graph({
            entity: "order",
            fields: ["total", "discount_total"],
            filters: { id: done.order!.id },
          });
          const order = data[0] as { total: number; discount_total: number };
          expect(Number(order.discount_total)).toBe(items / 10);
          expect(Number(order.total)).toBe(discounted + fee(discounted, 2));
        });

        it("a cancelled payment takes its fee off the cart (issue 1887)", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 2 })).status).toBe(200);
          const cart = await openCart();
          const { total } = await cartRow(cart.cartId);
          await cart.startPayment(BKASH_PROVIDER);
          expect((await cartRow(cart.cartId)).total).toBe(total + fee(total, 2));
          expect(await cart.cancel()).toBe("cancelled");
          expect(await cartRow(cart.cartId)).toMatchObject({ total, feeLines: 0 });
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cartRow(cart.cartId)).collection).toBe(total);
          expect((await cart.complete()).type).toBe("order");
          expect(await cart.cancel()).toBe("ordered");
        });

        it("the shopper cannot change or add a fee line", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 2 })).status).toBe(200);
          const cart = await openCart();
          const headers = await storeHeaders();
          await cart.startPayment(BKASH_PROVIDER);
          // The payment failed, so the cart can be changed; its fee line is still there.
          expect((await cart.complete()).type).toBe("refused");
          const row = await cartRow(cart.cartId);
          const feeLine = row.items.find((i) => i.metadata?.payment_fee)!;
          for (const update of [{ quantity: 5 }, { quantity: 1, metadata: {} }]) {
            const res = await api.post(
              `/store/carts/${cart.cartId}/line-items/${feeLine.id}`,
              update,
              { headers, validateStatus: () => true },
            );
            expect(res.status).toBeGreaterThanOrEqual(400);
          }
          expect((await cartRow(cart.cartId)).fee).toBe(row.fee);
          // A line without a variant (or with a price) cannot be added from the Store API.
          const add = await api.post(
            `/store/carts/${cart.cartId}/line-items`,
            {
              quantity: 1,
              unit_price: 1,
              title: "Payment fee",
              metadata: { payment_fee: { code: "bkash", percent: 0 } },
            },
            { headers, validateStatus: () => true },
          );
          expect(add.status).toBe(400);
          // Deleting it only drops the fee until the next session puts it back.
          await api.delete(`/store/carts/${cart.cartId}/line-items/${feeLine.id}`, { headers });
          expect((await cartRow(cart.cartId)).feeLines).toBe(0);
          await cart.startPayment(BKASH_PROVIDER);
          expect((await cartRow(cart.cartId)).fee).toBe(row.fee);
          // A cash-on-delivery cart can never complete with a fee on it (backstop).
          const cartModule = container.resolve(Modules.CART);
          expect(await cart.cancel()).toBe("cancelled");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          await cartModule.addLineItems([
            {
              cart_id: cart.cartId,
              title: "Payment fee",
              quantity: 1,
              unit_price: 50,
              is_custom_price: true,
              requires_shipping: false,
              metadata: { payment_fee: { code: "bkash", percent: 1 } },
            },
          ]);
          expect((await cart.complete()).type).toBe("refused");
        });
      });

      describe("removing a gateway's key", () => {
        const remove = () =>
          api.delete("/admin/integrations/sslcommerz/secrets/store_password", {
            headers: owner,
            validateStatus: () => true,
          });
        const setSession = (id: string, column: "created_at" | "status", value: Date | string) =>
          container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw("update payment_session set ?? = ? where id = ?", [column, value, id]);

        it("the store id is emptied and the mode swapped only after the gateway is switched off", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          for (const values of [
            { store_id: "" },
            { mode: "live" },
            { enabled: "off", store_id: "" },
            { enabled: "off", mode: "live" },
          ] as Record<string, string>[]) {
            const res = await save("sslcommerz", values);
            expect(res.status).toBe(400);
            expect(res.data.message).toBe("Switch this connection off and save first.");
          }
          // Replacing a value stays possible.
          expect((await save("sslcommerz", { store_id: "othershop" })).status).toBe(200);
          await save("sslcommerz", { enabled: "off" });
          // A payment refused because the gateway is off opens no session, so nothing has to wait.
          const cart = await openCart();
          const start = await cart.startPayment(SSL_PROVIDER);
          expect(start.status).toBe(400);
          expect(
            await container
              .resolve(Modules.PAYMENT)
              .listPaymentSessions({ provider_id: SSL_PROVIDER }),
          ).toEqual([]);
          expect((await save("sslcommerz", { store_id: "", mode: "live" })).status).toBe(200);
          expect((await remove()).status).toBe(200);
        });

        it("is refused while a customer may still be paying; a new key is saved over it", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const session = await cart.session();
          await save("sslcommerz", { enabled: "off" });

          const refused = await remove();
          expect(refused.status).toBe(400);
          expect(refused.data.message).toMatch(
            /^A customer may still be paying\. Try again after \d+ [A-Z][a-z]{2} \d{4}, \d\d:\d\d\.$/,
          );
          // The ways round it: the store id emptied, sandbox and live swapped.
          for (const [box, value] of [
            ["store_id", ""],
            ["mode", "live"],
          ] as const) {
            const res = await save("sslcommerz", { [box]: value });
            expect(res.status).toBe(400);
            expect(res.data.message).toBe(refused.data.message);
          }
          // A failed check does not end it: the customer can pay again on the same page.
          await setSession(session.id, "status", "error");
          expect((await remove()).status).toBe(400);
          await setSession(session.id, "status", "pending");
          // A leaked key: replaced at any time, and the customer's payment is still confirmed.
          const leaked = await save("sslcommerz", { store_password: fake("storepw2") });
          expect(leaked.status).toBe(200);
          gw.sslRows.set(session.data.ref!, [{ status: "VALID", amount: cart.total }]);
          expect((await cart.complete()).type).toBe("order");
          // Paid and placed: nothing is open any more.
          expect((await remove()).status).toBe(200);
        });

        it("is allowed 24 hours after the last unfinished payment, whatever another gateway has open", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          await switchOn("bkash", BKASH_KEYS);
          const old = await openCart();
          await old.startPayment(SSL_PROVIDER);
          await (await openCart()).startPayment(BKASH_PROVIDER);
          await save("sslcommerz", { enabled: "off" });
          const { id } = await old.session();
          const hour = 60 * 60 * 1000;
          await setSession(id, "created_at", new Date(Date.now() - 23.9 * hour));
          expect((await remove()).status).toBe(400);
          await setSession(id, "created_at", new Date(Date.now() - 24.1 * hour));
          expect((await remove()).status).toBe(200);
          expect((await save("sslcommerz", { mode: "live", store_id: "" })).status).toBe(200);
        });
      });

      it("keys that cannot be read switch the gateway off; cash on delivery keeps working", async () => {
        await switchOn("sslcommerz", SSL_KEYS);
        const cart = await openCart();
        // E.g. the server's settings encryption key was replaced without the old one.
        const store = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        const row = (await store.getRow("sslcommerz"))!;
        await store.updateIntegrationConnectors({
          id: row.id,
          credentials: { store_password: "enc:v1:not-an-envelope" },
        });

        expect((await cart.methods()).payment_methods).toEqual([cod]);
        expect((await cart.startPayment(SSL_PROVIDER)).status).toBeGreaterThanOrEqual(400);
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
        expect((await cart.complete()).type).toBe("order");
      });
    });
  },
});
