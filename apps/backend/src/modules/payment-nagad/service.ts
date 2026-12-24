import { PaymentActions } from "@medusajs/framework/utils";
import type { WebhookActionResult } from "@medusajs/framework/types";
import type { GatewayConfig } from "../../lib/payments/gateway-config";
import {
  GatewayPaymentProvider,
  type SessionData,
  type StartInput,
  type Verdict,
} from "../../lib/payments/gateway-provider";
import { storefrontUrl } from "../../lib/payments/gateways";
import { checkPayment, createPayment, type NagadConfig } from "../../lib/payments/nagad";

const nagadConfig = (cfg: GatewayConfig): NagadConfig => ({
  mode: cfg.mode,
  merchant_id: cfg.values.merchant_id!,
  merchant_private_key: cfg.values.merchant_private_key!,
  nagad_public_key: cfg.values.nagad_public_key!,
  server_ip: cfg.values.server_ip!,
  signature: cfg.values.signature === "sha1" ? "sha1" : "sha256",
});

/**
 * Nagad online payment (#503), registered as `pp_nagad_default`. Nagad's payment reference and
 * our order id are stored with the session when the payment is created; what the callback URL
 * carries is ignored, so a shopper cannot point their cart at somebody else's payment.
 */
class NagadPaymentProvider extends GatewayPaymentProvider {
  static identifier = "nagad";
  protected readonly slug = "nagad";
  protected override readonly paidUnheard = true;

  protected async start(cfg: GatewayConfig, input: StartInput): Promise<SessionData> {
    // Nagad allows 5 to 20 letters and digits: the last 20 of the session's 26 (4 of its
    // time, all 16 of its random part).
    const order_id = input.ref.slice(-20);
    const created = await createPayment(nagadConfig(cfg), {
      order_id,
      amount: input.amount,
      callback_url: storefrontUrl(input.locale, "return"),
      locale: input.locale === "bn" ? "BN" : "EN",
    });
    return { ...created, order_id };
  }

  /** Nagad takes the money on its own page: checking only ever asks. */
  protected async check(cfg: GatewayConfig, data: SessionData): Promise<Verdict> {
    return checkPayment(nagadConfig(cfg), {
      payment_ref_id: String(data.payment_ref_id),
      order_id: String(data.order_id),
      amount: String(data.amount),
    });
  }

  /** Nagad's checkout has no server notification: the shopper's return starts the check. */
  async getWebhookActionAndData(): Promise<WebhookActionResult> {
    return { action: PaymentActions.NOT_SUPPORTED };
  }
}

export default NagadPaymentProvider;
