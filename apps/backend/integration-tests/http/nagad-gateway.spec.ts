import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { gatewayCart, orderPayments } from "../helpers/gateway-cart";
import {
  mockNagad,
  NAGAD_KEYS,
  NAGAD_LIVE,
  NAGAD_SANDBOX,
  PAYER_NUMBER,
} from "../helpers/nagad-mock";
import { SSL_KEYS } from "../helpers/sslcommerz-mock";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Nagad online payment (#503) against a mock gateway on this machine that follows the "Nagad
// Online Payment API Integration Guide" v3.3. No request leaves the test; the RSA keys are
// made for the test run.

const PROVIDER = "pp_nagad_default";
const [client] = loadAllClients();

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("Nagad against the mock gateway (#503)", () => {
      let nagad: Awaited<ReturnType<typeof mockNagad>>;
      let container: MedusaContainer;
      let owner: { authorization: string };
      /** Every line the backend logged in this test, at any level. */
      let logged: () => string;

      beforeEach(async () => {
        container = getContainer();
        nagad = await mockNagad();
        resetRateLimits();
        const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
        const spies = (["error", "warn", "info"] as const).map((l) => jest.spyOn(logger, l));
        logged = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).join("\n");
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
      });
      afterEach(async () => {
        await nagad.close();
        jest.restoreAllMocks();
      });

      const save = (values: Record<string, string>) =>
        api.post(
          "/admin/integrations/nagad",
          { values },
          { headers: owner, validateStatus: () => true },
        );
      /** The owner enters the keys and switches Nagad on in an installed store. */
      const switchOn = async (extra: Record<string, string> = {}) => {
        await seedStore(container, client!);
        const res = await save({ enabled: "on", mode: "sandbox", ...NAGAD_KEYS, ...extra });
        expect(res.status).toBe(200);
      };
      /** A cart sent to Nagad's page; `pay` plays the shopper there. */
      const atNagad = async () => {
        const cart = await gatewayCart(api, container);
        expect((await cart.startPayment(PROVIDER)).status).toBe(200);
        return cart;
      };
      const shopper = (status: string) => {
        nagad.only().order.status = status;
      };

      it("is off until switched on with every key: hidden, and no payment can start", async () => {
        await seedStore(container, client!);
        const cart = await gatewayCart(api, container);
        expect(await cart.methods()).toEqual(["cod"]);
        expect((await cart.startPayment(PROVIDER)).status).toBeGreaterThanOrEqual(400);

        // Keys without the switch change nothing.
        expect((await save({ mode: "sandbox", ...NAGAD_KEYS })).status).toBe(200);
        expect(await cart.methods()).toEqual(["cod"]);
        expect((await cart.startPayment(PROVIDER)).status).toBeGreaterThanOrEqual(400);
        expect(nagad.requests).toHaveLength(0);

        await save({ enabled: "on" });
        expect(await cart.methods()).toEqual(["cod", "nagad"]);
      });

      it("paid: verified with Nagad for the cart's own total; a second return changes nothing", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        // Nothing the browser sends decides the amount, the order id or the payment reference.
        const started = await cart.startPayment(PROVIDER, {
          amount: "1.00",
          order_id: "SOMEONEELSESORDER",
          payment_ref_id: "SOMEONE-ELSES-PAYMENT",
        });
        expect(started.status).toBe(200);
        const { ref, order } = nagad.only();
        const session = await cart.session();
        expect(order.amount).toBe(cart.total);
        expect(order.orderId).toBe(session.id.slice(-20));
        expect(session.data).toMatchObject({
          payment_ref_id: ref,
          order_id: order.orderId,
          amount: cart.total,
          redirect_url: `http://sandbox.mynagad.com:10060/check-out/${ref}`,
        });

        // Coming back (or opening the return address by hand) before paying places no order.
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).toBe("pending");

        shopper("Success");
        const done = await cart.complete();
        expect(done.type).toBe("order");
        const again = await cart.complete();
        expect(again).toMatchObject({ type: "order", order: { id: done.order!.id } });

        const payments = await orderPayments(container, done.order!.id);
        expect(payments).toHaveLength(1);
        expect(payments[0].captures).toHaveLength(1);
        expect(Number(payments[0].amount)).toBe(Number(cart.total));
        expect(payments[0].data.issuer_payment_ref).toBe("70IZV6G7");
        expect(JSON.stringify(payments)).not.toContain(PAYER_NUMBER);
        expect(new Set(nagad.hosts)).toEqual(new Set([NAGAD_SANDBOX]));
      });

      it("live mode calls the live host", async () => {
        await switchOn({ mode: "live" });
        const cart = await atNagad();
        expect((await cart.session()).data.redirect_url).toMatch(/^https:\/\//);
        expect(new Set(nagad.hosts)).toEqual(new Set([NAGAD_LIVE]));
      });

      it.each(["Cancelled", "Aborted"])(
        "%s on Nagad's page: no order, and the cart can pay another way",
        async (status) => {
          await switchOn();
          const cart = await atNagad();
          shopper(status);
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
        },
      );

      it.each([PROVIDER, "pp_sslcommerz_default", COD_PROVIDER])(
        "failed, then paid: %s does not start, and the cart becomes one order (issue 2101)",
        async (next) => {
          await switchOn();
          const other = { enabled: "on", mode: "sandbox", ...SSL_KEYS };
          const on = await api.post(
            "/admin/integrations/sslcommerz",
            { values: other },
            { headers: owner },
          );
          expect(on.status).toBe(200);
          const cart = await atNagad();
          shopper("Cancelled");
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");
          shopper("Success");
          const starts = () => nagad.sent("/check-out/complete/").length;
          const before = starts();
          const res = await cart.startPayment(next);
          expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
          expect(starts()).toBe(before);
          const done = await cart.complete();
          expect(done.type).toBe("order");
          const payments = await orderPayments(container, done.order!.id);
          expect(payments).toHaveLength(1);
          expect(payments[0].captures).toHaveLength(1);
        },
      );

      it("failed, then no answer: nothing else starts; still failed: it can be paid again (issue 2101)", async () => {
        await switchOn();
        const cart = await atNagad();
        shopper("Aborted");
        expect((await cart.complete()).type).toBe("refused");
        nagad.state.down = true;
        expect((await cart.startPayment(PROVIDER)).status).toBe(409);
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(409);
        nagad.state.down = false;
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).toBe("error");
        expect((await cart.startPayment(PROVIDER)).status).toBe(200);
      });

      it("a payment for another amount is not accepted, and staff are told", async () => {
        await switchOn();
        const cart = await atNagad();
        shopper("Success");
        nagad.state.reportAmount = "1.00";
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).toBe("error");
        expect(logged()).toContain("PAID WITH A DIFFERENT AMOUNT OR CURRENCY");
        // Nothing else starts for this cart until staff settled it (issue 2267).
        expect(await cart.ask()).toBe("held");
        for (const next of [PROVIDER, COD_PROVIDER]) {
          const res = await cart.startPayment(next);
          expect([res.status, res.data.code]).toEqual([409, "cart_paying"]);
        }
        const told = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "payment.refund_needed" });
        expect(told).toHaveLength(1);
        expect(told[0]).toMatchObject({
          entity_id: (await cart.session()).id,
          after: { gateway: "nagad", amount: "?", cart_id: cart.cartId },
        });
      });

      it("checking a payment only asks Nagad for its state: it never takes money", async () => {
        await switchOn();
        const cart = await atNagad();
        const { ref, order } = nagad.only();
        const asked = nagad.requests.length;
        for (const status of ["Ready", "InProgress"]) {
          shopper(status);
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("pending");
        }
        shopper("Success");
        expect((await cart.complete()).type).toBe("order");
        // One kind of request, before and after the shopper paid: the state of this payment.
        const checks = nagad.requests.slice(asked).map((r) => `${r.method} ${r.path}`);
        expect(checks.length).toBeGreaterThanOrEqual(3);
        for (const check of checks) {
          expect(check).toMatch(new RegExp(`^GET .*/verify/payment/${ref}$`));
        }
        expect(order.status).toBe("Success"); // set by the shopper above, by nothing else
      });

      it("Nagad's answer is lost, then Nagad is down: the payment stays open and is confirmed later", async () => {
        await switchOn();
        const cart = await atNagad();
        shopper("Success");
        nagad.state.failNext.set("/verify/payment/", "lost");
        expect((await cart.complete()).type).toBe("refused");
        nagad.state.down = true;
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).toBe("pending");
        nagad.state.down = false;
        const done = await cart.complete();
        expect(done.type).toBe("order");
        expect(await orderPayments(container, done.order!.id)).toHaveLength(1);
      });

      it("an answer Nagad did not sign starts no payment", async () => {
        await switchOn();
        nagad.state.forgeSignature = true;
        const cart = await gatewayCart(api, container);
        expect((await cart.startPayment(PROVIDER)).status).toBeGreaterThanOrEqual(400);
        expect(nagad.sent("/check-out/complete/")).toHaveLength(0);
        expect(logged()).toContain(
          "[payments] nagad: could not start a payment: Nagad's answer is not signed with Nagad's key",
        );
        expect((await cart.complete()).type).toBe("refused");
      });

      it("the private key is never logged and never returned by the API; a bad key is refused", async () => {
        await switchOn();
        const cart = await atNagad();
        shopper("Success");
        await cart.complete();
        nagad.state.down = true;
        await (await gatewayCart(api, container)).startPayment(PROVIDER);
        const view = await api.get("/admin/integrations/nagad", { headers: owner });
        const secret = NAGAD_KEYS.merchant_private_key;
        for (const part of [secret, secret.slice(0, 60), secret.slice(200, 260)]) {
          expect(logged()).not.toContain(part);
          expect(JSON.stringify(view.data)).not.toContain(part);
        }
        expect(logged()).toContain("[payments] nagad: could not start a payment");

        expect((await save({ server_ip: "not-an-ip" })).status).toBe(400);
        // A key that cannot be read is refused when it is saved, not at the first payment.
        const half = secret.slice(0, secret.length / 2);
        expect((await save({ merchant_private_key: half })).status).toBe(400);
        expect((await save({ merchant_private_key: NAGAD_KEYS.nagad_public_key })).status).toBe(
          400,
        );
        expect((await save({ nagad_public_key: "A".repeat(392) })).status).toBe(400);
        expect(logged()).not.toContain(half);
        expect((await save({ signature: "md5" })).status).toBe(400);
        expect((await save({ merchant_id: "../../x" })).status).toBe(400);
      });

      it("cancelled while Nagad's page is open: the cart is free, and staff are told to look later", async () => {
        await switchOn();
        const cart = await atNagad();
        const { orderId } = nagad.only().order;
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(409);
        expect(await cart.cancel()).toBe("cancelled");
        expect(logged()).toContain(`PAYMENT PAGE LEFT OPEN for reference ${orderId}`);
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
        expect((await cart.complete()).type).toBe("order");
      });

      it("paid or silent when the shopper cancels: nothing is changed, and paid becomes the order", async () => {
        await switchOn();
        const cart = await atNagad();
        shopper("Success");
        nagad.state.down = true;
        expect(await cart.cancel()).toBe("unknown");
        nagad.state.down = false;
        expect(await cart.cancel()).toBe("paid");
        expect((await cart.session()).status).toBe("pending");
        const done = await cart.complete();
        expect(done.type).toBe("order");
        expect(await orderPayments(container, done.order!.id)).toHaveLength(1);
      });

      it("refunds are by hand: recorded, staff are told, Nagad is not called; one nobody approved is not recorded", async () => {
        await switchOn();
        const cart = await atNagad();
        shopper("Success");
        const done = await cart.complete();
        const [payment] = await orderPayments(container, done.order!.id);
        const calls = nagad.requests.length;
        const { orderId } = nagad.only().order;
        // The order page tells staff to send the money, with the id Nagad's panel knows.
        const page = await api.get(`/admin/orders/${done.order!.id}/refunds-by-hand`, {
          headers: owner,
        });
        expect(page.data).toEqual({
          payments: [{ gateway: "Nagad", reference: orderId }],
          unsettled: 0,
        });
        const refund = () =>
          api.post(
            `/admin/payments/${payment.id}/refund`,
            { amount: 500 },
            { headers: owner, validateStatus: () => true },
          );
        const both = await Promise.all([refund(), refund()]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(logged()).toContain(
          `REFUND NEEDED BY HAND: send 500.00 BDT from the merchant panel for reference ${orderId}`,
        );
        const audited = async () => {
          const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
            raw: (sql: string, bindings: unknown[]) => Promise<{ rows: { action: string }[] }>;
          };
          const { rows } = await pg.raw(
            `select action from audit_entry where entity_type = 'payment' and entity_id = ? order by chain_seq`,
            [payment.payment_session_id],
          );
          return rows.map((r) => r.action);
        };
        // Staff's own refunds are in the log as their requests (#294).
        expect(await audited()).toEqual([]);

        // What Medusa does when a paid cart cannot become an order: nobody approved it.
        await expect(
          container.resolve(Modules.PAYMENT).refundPayment({ payment_id: payment.id, amount: 50 }),
        ).rejects.toThrow("need a staff member's approval");
        expect(await audited()).toEqual(["payment.refund_needed"]);
        expect((await orderPayments(container, done.order!.id))[0].refunds).toHaveLength(1);
        expect(nagad.requests).toHaveLength(calls);
      });
    });
  },
});
