import { PaymentActions } from "@medusajs/framework/utils";
import type { ProviderWebhookPayload, WebhookActionResult } from "@medusajs/framework/types";
import type { GatewayConfig } from "../../lib/payments/gateway-config";
import {
  GatewayPaymentProvider,
  sessionIdOf,
  type SessionData,
  type StartInput,
  type Verdict,
} from "../../lib/payments/gateway-provider";
import { GatewayError, storefrontUrl, text, webhookUrl } from "../../lib/payments/gateways";
import { gatewayConfig } from "../../lib/payments/gateway-config";
import { keepGatewayEvent, sessionStatus } from "../../lib/payments/gateway-events";
import {
  checkPayment,
  createSession,
  initiateRefund,
  ipnIsGenuine,
  type SslConfig,
} from "../../lib/payments/sslcommerz";

const sslConfig = (cfg: GatewayConfig): SslConfig => ({
  mode: cfg.mode,
  store_id: cfg.values.store_id!,
  store_password: cfg.values.store_password!,
});

/** Never kept from an IPN: the (masked) card or wallet number and the signature. */
const IPN_NOT_KEPT = ["card_no", "verify_sign"];
/** Session states in which a payment notification has nothing left to do. */
const SETTLED = new Set(["authorized", "captured"]);

/**
 * SSLCOMMERZ hosted checkout (#506), registered as `pp_sslcommerz_default`. The transaction id
 * we give SSLCOMMERZ is the payment session's own id, so every later question is asked about
 * exactly that session and nothing the browser brings back is needed.
 */
class SslcommerzPaymentProvider extends GatewayPaymentProvider {
  static identifier = "sslcommerz";
  protected readonly slug = "sslcommerz";

  protected async start(cfg: GatewayConfig, input: StartInput): Promise<SessionData> {
    const host = new URL(storefrontUrl(input.locale, "return")).hostname;
    const redirect_url = await createSession(sslConfig(cfg), {
      tran_id: input.ref,
      amount: input.amount,
      // SSLCOMMERZ returns the shopper with a form POST; the storefront forwards it to the page.
      return_url: storefrontUrl(input.locale, "callback"),
      ipn_url: webhookUrl("pp_sslcommerz_default"),
      customer: {
        name: text(input.shopper.name, 50, "Customer"),
        // Required by SSLCOMMERZ; a shopper may check out with a mobile number only.
        email: text(input.shopper.email, 50, `customer@${host}`),
        phone: text(input.shopper.phone, 20, "00000000000"),
        address: text(input.shopper.address, 50, "Bangladesh"),
        city: text(input.shopper.city, 50, "Dhaka"),
      },
    });
    return { redirect_url };
  }

  protected async check(cfg: GatewayConfig, data: SessionData): Promise<Verdict> {
    return checkPayment(sslConfig(cfg), String(data.ref), String(data.amount));
  }

  /**
   * SSLCOMMERZ's refund API. It sends the money later (cards take days); what is kept is its
   * reference for the request. Our id for the refund is the payment's reference and the
   * refund's number on this payment, so sending the same refund again cannot pay twice.
   */
  protected async refund(
    cfg: GatewayConfig,
    data: SessionData,
    refund: { amount: string },
  ): Promise<SessionData> {
    if (typeof data.bank_tran_id !== "string" || !data.bank_tran_id) {
      throw new GatewayError("this payment has no bank transaction id");
    }
    const earlier = Array.isArray(data.refunds) ? data.refunds.length : 0;
    return initiateRefund(sslConfig(cfg), {
      bank_tran_id: data.bank_tran_id,
      refund_trans_id: `${String(data.ref)}R${earlier + 1}`,
      amount: refund.amount,
      remarks: "Order refund",
      refe_id: String(data.ref),
    });
  }

  /**
   * IPN (`POST /hooks/payment/sslcommerz_default`, form encoded). Anyone can post here, so an
   * IPN is dropped unless it carries SSLCOMMERZ's signature for our store, and even then the
   * body is used for one thing only: which session to look at. Medusa then completes that
   * session's cart, which calls `authorizePayment`, which asks SSLCOMMERZ. A forged or replayed
   * IPN therefore cannot mark anything paid.
   *
   * A signed IPN is kept (once, however often it is sent; issue 438). One for a session that is
   * already paid, or that we do not have, ends there: nothing is asked and nothing changes.
   */
  async getWebhookActionAndData(
    payload: ProviderWebhookPayload["payload"],
  ): Promise<WebhookActionResult> {
    const fields = (payload.data ?? {}) as Record<string, unknown>;
    const { status, tran_id: ref } = fields;
    if (status !== "VALID" || typeof ref !== "string" || !/^[0-9A-Z]{26}$/.test(ref)) {
      return { action: PaymentActions.NOT_SUPPORTED };
    }
    const cfg = await gatewayConfig(this.slug);
    if (!cfg || !ipnIsGenuine(sslConfig(cfg), fields)) {
      this.logger.warn(
        `[payments] sslcommerz: a payment notification without a valid signature was dropped, ` +
          `reference ${ref}`,
      );
      return { action: PaymentActions.NOT_SUPPORTED };
    }
    try {
      await keepGatewayEvent(this.slug, ref, fields, IPN_NOT_KEPT);
    } catch (err) {
      // Keeping the notification is a record only: a payment never waits for it.
      this.logger.error(
        `[payments] sslcommerz: a payment notification could not be kept, reference ${ref}: ` +
          (err as Error).message,
      );
    }
    const session = await sessionStatus(ref);
    if (!session) {
      // Signed by SSLCOMMERZ, but the shopper's cart no longer has this payment (they started
      // another one): if money was taken, only staff can match it.
      this.logger.warn(
        `[payments] sslcommerz: a signed payment notification for a payment the shop no longer ` +
          `has, reference ${ref}: check the merchant panel`,
      );
      return { action: PaymentActions.NOT_SUPPORTED };
    }
    if (SETTLED.has(session)) return { action: PaymentActions.NOT_SUPPORTED };
    return { action: PaymentActions.AUTHORIZED, data: { session_id: sessionIdOf(ref), amount: 0 } };
  }
}

export default SslcommerzPaymentProvider;
