import { PaymentActions } from "@medusajs/framework/utils";
import type { WebhookActionResult } from "@medusajs/framework/types";
import {
  createPayment,
  refundPayment,
  settlePayment,
  type BkashConfig,
} from "../../lib/payments/bkash";
import type { GatewayConfig } from "../../lib/payments/gateway-config";
import {
  GatewayPaymentProvider,
  type RefundAttempt,
  type SessionData,
  type StartInput,
  type Verdict,
} from "../../lib/payments/gateway-provider";
import { GatewayError, storefrontUrl, text } from "../../lib/payments/gateways";

const bkashConfig = (cfg: GatewayConfig): BkashConfig => ({
  mode: cfg.mode,
  username: cfg.values.username!,
  password: cfg.values.password!,
  app_key: cfg.values.app_key!,
  app_secret: cfg.values.app_secret!,
});

/**
 * bKash tokenised checkout (#500), registered as `pp_bkash_default`. bKash's payment id is
 * stored with the session when the payment is created; the id in the callback URL is ignored,
 * so a shopper cannot point their cart at somebody else's payment.
 */
class BkashPaymentProvider extends GatewayPaymentProvider {
  static identifier = "bkash";
  protected readonly slug = "bkash";
  protected override readonly refundAgain = {
    en: "the shop asks bKash what happened before it sends anything.",
    bn: "কিছু পাঠানোর আগে শপ বিকাশের কাছে জেনে নেবে কী হয়েছিল।",
  };

  protected async start(cfg: GatewayConfig, input: StartInput): Promise<SessionData> {
    return createPayment(bkashConfig(cfg), {
      ref: input.ref,
      amount: input.amount,
      callback_url: storefrontUrl(input.locale, "return"),
      // bKash allows anything but < > & here.
      payer: text(input.shopper.phone, 20, input.ref).replace(/[<>&]/g, ""),
    });
  }

  /** Settling executes the payment (takes the money); looking only queries it. */
  protected async check(cfg: GatewayConfig, data: SessionData, settle: boolean): Promise<Verdict> {
    return settlePayment(bkashConfig(cfg), String(data.payment_id), String(data.amount), settle);
  }

  /** bKash's Refund API; the payment and transaction ids are the ones kept when it was paid. */
  protected async refund(
    cfg: GatewayConfig,
    data: SessionData,
    attempt: RefundAttempt,
  ): Promise<SessionData> {
    if (typeof data.payment_id !== "string" || typeof data.trx_id !== "string") {
      throw new GatewayError("this payment has no bKash transaction id");
    }
    return refundPayment(bkashConfig(cfg), {
      payment_id: data.payment_id,
      trx_id: data.trx_id,
      amount: attempt.amount,
      sku: String(data.ref),
      reason: "Order refund",
      known: attempt.known.map((r) => String(r.refund_trx_id)),
      by_hand: attempt.by_hand,
      retry: attempt.retry,
    });
  }

  /** bKash's checkout has no server notification: the shopper's return starts the check. */
  async getWebhookActionAndData(): Promise<WebhookActionResult> {
    return { action: PaymentActions.NOT_SUPPORTED };
  }
}

export default BkashPaymentProvider;
