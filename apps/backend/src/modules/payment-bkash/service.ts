import { PaymentActions } from "@medusajs/framework/utils";
import type { WebhookActionResult } from "@medusajs/framework/types";
import { createPayment, settlePayment, type BkashConfig } from "../../lib/payments/bkash";
import type { GatewayConfig } from "../../lib/payments/gateway-config";
import {
  GatewayPaymentProvider,
  type SessionData,
  type StartInput,
  type Verdict,
} from "../../lib/payments/gateway-provider";
import { storefrontUrl, whole } from "../../lib/payments/gateways";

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

  protected async start(cfg: GatewayConfig, input: StartInput): Promise<SessionData> {
    const { phone } = input.shopper;
    return createPayment(bkashConfig(cfg), {
      ref: input.ref,
      amount: input.amount,
      callback_url: storefrontUrl(input.locale, "return"),
      // bKash allows anything but < > & here.
      payer: whole(
        typeof phone === "string" ? phone.replace(/[<>&]/g, "") : "",
        20,
        input.ref.slice(0, 20),
      ),
    });
  }

  /** Settling executes the payment (takes the money); looking only queries it. */
  protected async check(cfg: GatewayConfig, data: SessionData, settle: boolean): Promise<Verdict> {
    return settlePayment(bkashConfig(cfg), String(data.payment_id), String(data.amount), settle);
  }

  /** bKash's checkout has no server notification: the shopper's return starts the check. */
  async getWebhookActionAndData(): Promise<WebhookActionResult> {
    return { action: PaymentActions.NOT_SUPPORTED };
  }
}

export default BkashPaymentProvider;
