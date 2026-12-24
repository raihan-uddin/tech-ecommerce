import { PaymentActions } from "@medusajs/framework/utils";
import type { ProviderWebhookPayload, WebhookActionResult } from "@medusajs/framework/types";
import type { GatewayConfig } from "../../lib/payments/gateway-config";
import {
  GatewayPaymentProvider,
  sessionIdOf,
  type RefundAttempt,
  type SessionData,
  type StartInput,
  type Verdict,
} from "../../lib/payments/gateway-provider";
import { GatewayError, storefrontUrl, text, webhookUrl } from "../../lib/payments/gateways";
import { gatewayConfig } from "../../lib/payments/gateway-config";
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

/** Unsigned notifications dropped since the last warning line (see `warnUnsigned`). */
let unsigned = { warnedAt: 0, dropped: 0 };
/** For tests: the next unsigned notification is logged again. */
export const resetUnsignedIpnWarning = () => {
  unsigned = { warnedAt: 0, dropped: 0 };
};

/**
 * SSLCOMMERZ hosted checkout (#506), registered as `pp_sslcommerz_default`. The transaction id
 * we give SSLCOMMERZ is the payment session's own id, so every later question is asked about
 * exactly that session and nothing the browser brings back is needed.
 */
class SslcommerzPaymentProvider extends GatewayPaymentProvider {
  static identifier = "sslcommerz";
  protected readonly slug = "sslcommerz";
  // SSLCOMMERZ cannot be asked about a refund by our own id, so the request itself is repeated.
  protected override readonly refundAgain = {
    en: 'the shop sends the same request again. If the merchant panel already shows this refund, first switch "Send approved refunds through SSLCOMMERZ" off, so that it is only recorded.',
    bn: 'শপ একই অনুরোধ আবার পাঠাবে। মার্চেন্ট প্যানেলে রিফান্ডটি আগে থেকেই থাকলে প্রথমে "অনুমোদিত রিফান্ড SSLCOMMERZ দিয়ে পাঠান" বন্ধ করুন, তাহলে এটি শুধু রেকর্ড হবে।',
  };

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
   * reference for the request. Each refund has its own id, made from Medusa's id for it; an
   * unknown one is retried with the same id, so SSLCOMMERZ can tell it is the same request.
   */
  protected async refund(
    cfg: GatewayConfig,
    data: SessionData,
    attempt: RefundAttempt,
  ): Promise<SessionData> {
    if (typeof data.bank_tran_id !== "string" || !data.bank_tran_id) {
      throw new GatewayError("this payment has no bank transaction id");
    }
    return initiateRefund(sslConfig(cfg), {
      bank_tran_id: data.bank_tran_id,
      tran_id: String(data.ref),
      refund_trans_id: attempt.request_id,
      amount: attempt.amount,
      remarks: "Order refund",
      retry: attempt.retry,
      known: attempt.known.map((r) => String(r.refund_ref_id)),
    });
  }

  /**
   * Anyone can post unsigned notifications, so they must not flood the log: at most one line a
   * minute, with how many were dropped since the last line.
   */
  private warnUnsigned(ref: string) {
    unsigned.dropped += 1;
    if (Date.now() - unsigned.warnedAt < 60_000) return;
    this.logger.warn(
      `[payments] sslcommerz: a payment notification without a valid signature was dropped, ` +
        `reference ${ref} (${unsigned.dropped} dropped since the last such line)`,
    );
    unsigned = { warnedAt: Date.now(), dropped: 0 };
  }

  /**
   * IPN (`POST /hooks/payment/sslcommerz_default`, form encoded). Anyone can post here, so an
   * IPN is dropped unless it carries SSLCOMMERZ's signature for our store, and even then the
   * body is used for one thing only: which session to look at. Medusa then completes that
   * session's cart, which calls `authorizePayment`, which asks SSLCOMMERZ. A forged or replayed
   * IPN therefore cannot mark anything paid, and one for an unknown session is dropped.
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
      this.warnUnsigned(ref);
      return { action: PaymentActions.NOT_SUPPORTED };
    }
    return { action: PaymentActions.AUTHORIZED, data: { session_id: sessionIdOf(ref), amount: 0 } };
  }
}

export default SslcommerzPaymentProvider;
